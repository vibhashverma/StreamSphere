# Deployment

A free **demo** is live at https://streamsphere-demo.onrender.com ([deploy-render.md](deploy-render.md)). The **staging**
deployment described here has **not been performed**. This is the prepared procedure and what was
verified locally.

| Item | Prepared | Verified |
|---|---|---|
| HTTPS and reverse proxy | `deploy/Caddyfile` (automatic certificates, HSTS, internal paths blocked) | no |
| Private database and storage | no published ports in Compose | no |
| Object storage | filesystem volume; S3 variables for a private bucket | S3 no |
| CDN cache rules | edge sends `no-store` for playlists, `private, max-age=60` for segments | headers tested; no CDN |
| Secrets | untracked env files; startup refuses weak or placeholder values | startup check yes |
| Monitoring | `/health`, `/ready`, `/metrics`, JSON logs | locally |
| Backups | `deploy/backup.sh`; `scripts/backup.mjs` | local backup **and restore verified** |
| Worker limits | CPU, memory, pids in Compose | no |
| Pipeline | `.github/workflows/deploy.yml`, approval for production | never run |

## Procedure

For a MilesWeb VPS, follow the step-by-step [deploy-milesweb.md](deploy-milesweb.md).

1. A Linux VM with Docker; open only ports 80 and 443; point a DNS `A` record at it.
2. Clone the repository; create `.env.staging` with new random secrets, `POSTGRES_PASSWORD`,
   `DOMAIN`, `WEB_ORIGIN=https://<domain>`.
3. `docker compose --env-file .env.staging -f docker-compose.yml -f docker-compose.staging.yml up -d --build --wait`
4. Seed staging only, then `SMOKE_BASE_URL=https://<domain> node scripts/smoke.mjs`.
5. Check from outside: certificate valid; database port closed; `/api/v1/internal/…` returns 404.
6. Schedule `deploy/backup.sh` daily, copy backups off the host, and rehearse a restore.

## CDN rules (when a real CDN replaces the mock)

The CDN must run the same token, device and session checks at the edge (or forward every request).
It must not publicly cache media by URL alone, and must keep tokens out of its logs.

## Monitoring suggestions

Alert on readiness failure, `edge_denied_total` and `authorization_denied_total` spikes,
`job_lease_expired_total`, dead jobs, e-mail marked dead, and disk space on the media volume.

## Rollback

Deploy the previous commit. Migrations are forward-only, so a schema change must stay compatible
with the previous release or ship with a corrective migration.

## Before any real use

Replace the payment, e-mail and CDN mocks, run Redis and object storage for real, add edge
redundancy, and obtain security, privacy and legal review.
