# Containers

**Status: built and run in GitHub Actions** (job `containers`: build, start, health wait, seed, smoke
test; [run](https://github.com/vibhashverma/StreamSphere/actions/runs/47292661679)). Docker was never run on the build machine, which does not have it. The
production override was not run. [render.Dockerfile](../docker/render.Dockerfile) is a separate
single-container demo ([deploy-render.md](deploy-render.md)).

| Service | Image | Notes |
|---|---|---|
| web | `docker/web.Dockerfile` | Next.js; only published port (loopback) |
| api, edge | `docker/node.Dockerfile` (`APP=api\|edge`) | edge mounts media read-only |
| worker | `docker/worker.Dockerfile` | includes FFmpeg and ffprobe; CPU, memory and process limits |
| recommendations | `docker/recommendations.Dockerfile` | |
| postgres, redis | official images | not published |

All application images run as non-root; capabilities are dropped; health checks use `127.0.0.1`.
Volumes: `pgdata`, `media` (shared private storage), `mail`, `testmedia`.

## Environments

| Environment | Files | Difference |
|---|---|---|
| local | `docker-compose.yml` | loopback web port, sandbox controls available |
| staging | + `docker-compose.staging.yml` | TLS proxy for `DOMAIN` |
| production-like | + `docker-compose.prod.yml` | `NODE_ENV=production`: no seeding or simulation |

Secrets come from an untracked env file (`.env.docker`, `.env.staging`, `.env.production`).

```powershell
Copy-Item .env.example .env.docker      # replace every secret; add POSTGRES_PASSWORD=...
docker compose --env-file .env.docker up -d --build
docker compose --env-file .env.docker --profile seed run --rm seed
docker compose --env-file .env.docker ps
```

## To verify on a machine with Docker

1. All images build; all health checks turn healthy.
2. Seed completes; `node scripts/smoke.mjs` passes.
3. `docker compose exec api id` shows a non-root user.
4. Redis is reported as the cache in `/api/v1/admin/overview`.
5. Save the `docker compose ps` output as the missing health-check evidence.
