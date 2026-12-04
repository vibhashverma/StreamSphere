# StreamSphere

An educational OTT platform: publish test media, process it into HLS, sell access through a
**sandbox** subscription, and play it only while the viewer is still entitled.

> Synthetic data and generated test media only. Payments, e-mail and the CDN are **mocks**.
> Signed URLs are access control, **not DRM**.

## Live demo

**https://streamsphere-demo.onrender.com**

- Register a new account on the site to try it. Use made-up details; payment is a mock.
- The passwords of the seeded demo accounts on the live site are private.
- It is a free single-container demo ([how it is deployed](docs/deploy-render.md)): it may respond
  slowly, and all data resets whenever it restarts or is redeployed.
- Checks run against it: [live-check-render.txt](evidence/assessment-14-deployment/live-check-render.txt).

## Prerequisites

| Tool | Version used | Notes |
|---|---|---|
| Node.js / npm | 22.23 / 10.9 | |
| Python | 3.13 | |
| PostgreSQL binaries | 18 | set `PG_BIN` if not in `C:\Program Files\PostgreSQL\18\bin` |
| Google Chrome | current | browser tests; the open-source Chromium build cannot play H.264 |

FFmpeg comes with the `imageio-ffmpeg` Python package. Redis and Docker are optional (see
[docs/limitations.md](docs/limitations.md)).

## First run (Windows PowerShell)

```powershell
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
node scripts/init-env.mjs                      # writes .env with random local secrets
npm run db:start                               # private PostgreSQL on 127.0.0.1:5470
npm run db:migrate
.\.venv\Scripts\python.exe media/generate.py   # synthetic test clips
npm run build                                  # web production build
npm run stack                                  # API, edge, recommendations, worker, web (keeps running)
```

In a second terminal:

```powershell
npm run db:seed                                # demo accounts and processed media (about 2 minutes)
```

Open http://127.0.0.1:3600. Stop with Ctrl+C (or `node scripts/stack-stop.mjs`), then `npm run db:stop`.
The stack refuses to start if one of its ports is busy.

## Demo accounts

All end in `@streamsphere.test`; the password is `SEED_PASSWORD`, default `StreamSphere!Demo1`.
They are fictitious and exist only in the seeded local database.

| Account | Shows |
|---|---|
| `viewer@` | Premium plan, history, playlist |
| `basic@` | Basic plan (one stream) |
| `expired@` | Lapsed subscription |
| `grace@` | Grace period |
| `new@` | Cold-start recommendations |
| `editor@` | Content studio |
| `ops@` | Uploads and processing jobs |
| `support@` | Subscription support |
| `admin@` | Administration and audit log |

## URLs (local)

| What | URL |
|---|---|
| Web | http://127.0.0.1:3600 |
| API | http://127.0.0.1:4600/api/v1 |
| Swagger UI | http://127.0.0.1:4600/api/v1/docs |
| Health / readiness / metrics | http://127.0.0.1:4600/health, `/ready`, `/metrics` |
| Edge (CDN mock) | http://127.0.0.1:4610 |
| Recommendations | http://127.0.0.1:8600 |

## Test

```powershell
npm run lint; npm run format:check; npm run typecheck; npm run lint:py
npm test                          # API (needs PostgreSQL), edge, web components
npm run test:py                   # media pipeline with real FFmpeg, recommendations
npm run e2e -w apps/web           # browser tests; needs the running, seeded stack
node scripts/mutation-check.mjs   # disable each key guard and require a test to fail
node scripts/smoke.mjs            # smoke test of a running environment
.\.venv\Scripts\python.exe scripts/benchmark.py
```

Captured results are in [evidence/test-runs/](evidence/test-runs/).

## Deploy

Not performed: there is no host. The procedure, configuration and backup/restore steps are in
[docs/deployment.md](docs/deployment.md); containers in [docs/docker.md](docs/docker.md).

## Documentation

| Topic | File |
|---|---|
| Architecture, service ownership, diagrams | [docs/architecture.md](docs/architecture.md) |
| Database and ER diagrams | [docs/database.md](docs/database.md) |
| Security and the capstone | [docs/security.md](docs/security.md) |
| API conventions and examples | [docs/api.md](docs/api.md), [openapi.json](docs/api/openapi.json), [Postman](docs/api/postman_collection.json) |
| Media processing | [docs/media-processing.md](docs/media-processing.md) |
| Recommendations and analytics | [docs/recommendations.md](docs/recommendations.md) |
| Integrations | [docs/integrations.md](docs/integrations.md) |
| Testing | [docs/testing.md](docs/testing.md) |
| Local development | [docs/development.md](docs/development.md) |
| Git workflow and CI/CD | [docs/governance.md](docs/governance.md) |
| Incident reports | [docs/incidents.md](docs/incidents.md) |
| Limitations and mocks | [docs/limitations.md](docs/limitations.md) |
| Evidence per assessment | [evidence/](evidence/) |
| Full explanation (PDF) | [reports/project-explanation/](reports/project-explanation/) |
| Final report | [reports/final-assessment/FINAL_PROJECT_REPORT.md](reports/final-assessment/FINAL_PROJECT_REPORT.md) |
