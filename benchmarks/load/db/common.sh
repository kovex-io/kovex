LOAD_DIR="${HOME}/kovex-load"
ENV_FILE="${LOAD_DIR}/.env"
DB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NETWORK=kovex-load
CONTAINER=mysql
IMAGE=mysql:8.4
DATABASE=kovex

if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

sql() {
  "${DOCKER[@]}" exec -i -e "MYSQL_PWD=${MYSQL_PASSWORD}" "${CONTAINER}" \
    mysql --user="${MYSQL_USER}" --database="${DATABASE}" --batch --skip-column-names "$@"
}

load_env() {
  set -a
  . "${ENV_FILE}"
  set +a
}

seed_if_empty() {
  sql < "${DB_DIR}/schema.sql"
  if [ "$(sql -e 'SELECT COUNT(*) FROM users')" = 0 ]; then
    sql < "${DB_DIR}/seed.sql"
  fi
}
