#!/usr/bin/env bash
# Packs @kovex/core and @kovex/build from the checked-out commit into this directory and writes the lockfile the Dockerfile installs from.
# Run from anywhere inside the repository after `pnpm install`. The tarballs, the lockfile and PACKED_FROM are not committed.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"

pnpm --dir "$root" build
pnpm --dir "$root/packages/core" pack --pack-destination "$here"
pnpm --dir "$root/packages/build" pack --pack-destination "$here"
git -C "$root" rev-parse HEAD > "$here/PACKED_FROM"
(cd "$here" && pnpm install --lockfile-only --ignore-workspace)
