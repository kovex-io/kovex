#!/usr/bin/env bash
# Runs on the VM. One server image at a time on the kovex-load network, pinned to CPU 0: every route is requested,
# any reply that is not 2xx fails the run, one POST must insert exactly one row, then the container stops and reset.sh restores the seed.
# Usage: smoke.sh [server ...]   (default: raw kovex fastify express)
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/db/common.sh"
load_env
host_port=8080
ready_attempts=30
small_asset_bytes=931
big_asset_bytes=102400
servers=("$@")
[ ${#servers[@]} -gt 0 ] || servers=(raw kovex fastify express)

failures=0
base="http://127.0.0.1:$host_port"

fail() { echo "FAIL: $*"; failures=$((failures + 1)); }

user_count() { sql -e 'SELECT COUNT(*) FROM users'; }

request() {
  local label="$1" expected_bytes="$2"
  shift 2
  local result code bytes
  result="$(curl -s -o /dev/null -w '%{http_code} %{size_download}' "$@")"
  code="${result% *}"
  bytes="${result#* }"
  case "$code" in
    2??) ;;
    *) fail "$label answered $code"; return ;;
  esac
  if [ -n "$expected_bytes" ] && [ "$bytes" != "$expected_bytes" ]; then
    fail "$label sent $bytes bytes, expected $expected_bytes"
    return
  fi
  echo "ok   $label $code ${bytes}B"
}

body_of() { curl -s "$@"; }

wait_ready() {
  local attempt
  for attempt in $(seq "$ready_attempts"); do
    curl -s -o /dev/null "$base/users/42" && return 0
    sleep 1
  done
  return 1
}

smoke_server() {
  local server="$1" name="kovex-load-$1" before after running
  echo "== $server"
  "${DOCKER[@]}" rm -f "$name" > /dev/null 2>&1
  "${DOCKER[@]}" run -d --name "$name" --network "$NETWORK" --cpuset-cpus=0 --memory=512m \
    -e "MYSQL_USER=$MYSQL_USER" -e "MYSQL_PASSWORD=$MYSQL_PASSWORD" -e "MYSQL_DATABASE=$MYSQL_DATABASE" -e MYSQL_HOST=mysql \
    -p "127.0.0.1:$host_port:3000" "kovex-load-$server" > /dev/null || { fail "$server did not start"; return; }
  if ! wait_ready; then
    fail "$server did not answer within ${ready_attempts}s"
    "${DOCKER[@]}" logs "$name" 2>&1 | tail -20
    "${DOCKER[@]}" rm -f "$name" > /dev/null
    return
  fi
  running="$("${DOCKER[@]}" ps -q | wc -l | tr -d ' ')"
  [ "$running" -le 2 ] || fail "$running containers running, at most 2 allowed"
  echo "containers running: $running"
  echo "S1 body: $(body_of "$base/users/42")"
  echo "S2 body: $(body_of "$base/db/users/42")"
  request "S1 GET /users/42" "" "$base/users/42"
  request "S2 GET /db/users/42" "" "$base/db/users/42"
  before="$(user_count)"
  request "S3 POST /db/users" "" -X POST -H 'content-type: application/json' -d '{"name":"smoke","email":"smoke@example.test"}' "$base/db/users"
  after="$(user_count)"
  [ $((after - before)) -eq 1 ] || fail "POST inserted $((after - before)) rows, expected 1"
  echo "rows before=$before after=$after"
  request "S4 GET /assets/app.js" "$small_asset_bytes" "$base/assets/app.js"
  request "S4 GET /assets/big.bin" "$big_asset_bytes" "$base/assets/big.bin"
  "${DOCKER[@]}" stats --no-stream --format 'container memory: {{.MemUsage}}' "$name"
  "${DOCKER[@]}" rm -f "$name" > /dev/null
  "$here/db/reset.sh" > /dev/null || fail "reset.sh failed after $server"
  echo "rows after reset: $(user_count)"
}

for server in "${servers[@]}"; do smoke_server "$server"; done

free -m
[ "$failures" -eq 0 ] && echo "SMOKE PASSED" || echo "SMOKE FAILED: $failures"
exit "$failures"
