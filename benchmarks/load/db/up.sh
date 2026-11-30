#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

install_docker() {
  command -v docker >/dev/null && return
  sudo apt-get update -y
  sudo apt-get install -y docker.io
  sudo systemctl enable --now docker
}

write_env() {
  [ -f "${ENV_FILE}" ] && return
  mkdir -p "${LOAD_DIR}"
  umask 077
  {
    echo "MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)"
    echo "MYSQL_USER=kovex"
    echo "MYSQL_PASSWORD=$(openssl rand -hex 24)"
    echo "MYSQL_DATABASE=${DATABASE}"
  } > "${ENV_FILE}"
}

start_container() {
  "${DOCKER[@]}" network inspect "${NETWORK}" >/dev/null 2>&1 || "${DOCKER[@]}" network create "${NETWORK}" >/dev/null
  if "${DOCKER[@]}" container inspect "${CONTAINER}" >/dev/null 2>&1; then
    "${DOCKER[@]}" start "${CONTAINER}" >/dev/null
    return
  fi
  "${DOCKER[@]}" run -d --name "${CONTAINER}" --network "${NETWORK}" --restart unless-stopped \
    --cpuset-cpus=1 --memory=384m --env-file "${ENV_FILE}" \
    --health-cmd 'mysqladmin ping --silent' --health-interval 5s --health-timeout 3s --health-retries 30 \
    -v kovex-mysql-data:/var/lib/mysql \
    "${IMAGE}" --innodb-buffer-pool-size=256M --performance-schema=OFF >/dev/null
}

wait_healthy() {
  until [ "$("${DOCKER[@]}" inspect -f '{{.State.Health.Status}}' "${CONTAINER}")" = healthy ]; do sleep 2; done
}

install_docker
write_env
load_env
start_container
wait_healthy
seed_if_empty
echo "mysql ready: $(sql -e 'SELECT COUNT(*) FROM users') rows"
