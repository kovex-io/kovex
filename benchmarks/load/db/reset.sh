#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

load_env
sql -e 'TRUNCATE TABLE users'
sql < "${DB_DIR}/seed.sql"
echo "mysql reset: $(sql -e 'SELECT COUNT(*) FROM users') rows"
