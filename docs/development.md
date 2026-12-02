# Local development without Docker (Windows PowerShell)

Follow "First run" in the [README](../README.md). Day to day:

```powershell
npm run db:start
node scripts/stack.mjs --dev-web      # Next.js in development mode
node scripts/stack.mjs --no-web       # back-end services only
node scripts/stack-stop.mjs
npm run db:stop
```

Logs: `.local/logs/*.log`. Storage: `.local/storage`. Mail sink: `.local/mail`.

| Task | Command |
|---|---|
| New migration | add `database/migrations/NNN_name.sql`, then `npm run db:migrate` |
| Regenerate OpenAPI and Postman | `npm run openapi` |
| Regenerate diagrams and examples | `node scripts/docs-generate.mjs`, `node scripts/render-diagrams.mjs` |
| Format | `npm run format` |
| Backup and verify | `node scripts/backup.mjs backup .local/backups/x` ; `node scripts/backup.mjs verify .local/backups/x` |

## Linux or macOS

Same commands; use `.venv/bin/python` and set `PG_BIN` to the PostgreSQL binary directory. Not
run on those systems here.

## Troubleshooting

| Symptom | Cause |
|---|---|
| "Port … is already in use" | another process; change the port in `.env` |
| "Device limit reached" | each new browser profile is a new device; remove one under Account |
| Seed waits then fails | the media worker is not running |
| Video does not start in Chromium | use Chrome, Edge or Firefox with H.264 |
