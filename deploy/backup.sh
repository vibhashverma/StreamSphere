#!/bin/sh
# Container deployment backup: database dump plus media volume. Run from the repository root.
# STATUS: not executed (no Docker host). The restore procedure was verified locally with scripts/backup.mjs.
set -eu
dir="backups/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$dir"
docker compose exec -T postgres pg_dump -U streamsphere -Fc --no-owner streamsphere > "$dir/database.dump"
docker compose exec -T api tar -C /app/.local/storage -czf - . > "$dir/storage.tar.gz"
( cd "$dir" && sha256sum database.dump storage.tar.gz > SHA256SUMS )
echo "backup written to $dir"
