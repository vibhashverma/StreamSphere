# Project status

Last updated: 2026-12-04

## Environment check (Windows 11, 8 logical CPUs, 5.9 GB RAM)

| Component | Found | Effect |
|---|---|---|
| Node.js 22.23.3, npm 10.9.3 | yes | API, edge, web |
| Python 3.13.5, uv | yes | media worker, recommendations (project `.venv`) |
| PostgreSQL 18.4 binaries | yes | private cluster in `.local/pgdata` on 127.0.0.1:5470 |
| Git 2.51 | yes | local repository |
| Google Chrome, Playwright | yes | end-to-end tests (Chrome is needed for H.264) |
| FFmpeg | no system install | the binary shipped with `imageio-ffmpeg` is used |
| ffprobe | no | metadata is parsed from `ffmpeg -i`; `FFPROBE_PATH` is honoured if set |
| Redis | no | in-process fallback; **the Redis adapter has not run against a real server** |
| Docker, WSL | no | containers are built and run in GitHub Actions only |
| MinIO | download unavailable (HTTP 410) | filesystem storage adapter; **the S3 adapter has not run against MinIO or AWS** |
| GitHub | [repository](https://github.com/vibhashverma/StreamSphere) | CI passes there |
| Public host | [Render demo](https://streamsphere-demo.onrender.com) | HTTPS demo; **no staging host or custom domain** |

Ports used: web 3600, API 4600, edge 4610, recommendations 8600, PostgreSQL 5470.
Ports already used by other projects on this machine were left alone.

One setup command (downloading and running a third-party Redis build) was refused by the
coding assistant's permission classifier. No other route was taken to obtain that binary.

## Phase progress

| Phase | State |
|---|---|
| 0 Analysis, environment, planning | done |
| 1–8 Foundation, database, auth, backend, frontend, playback, Python services, integrations, capstone | done and tested locally |
| 9 Testing, incidents, mutation check, coverage | done |
| 10 Docker and local setup | local workflow verified; containers verified in CI |
| 11 Git and CI | on GitHub, CI passes; no branch protection |
| 12 Deployment | free demo live; staging **not deployed** |
| 13–16 Evidence, incidents, demo video, PDF | done |
| 17 Final verification | done; see the final report |

Status per assessment: [reports/final-assessment/FINAL_PROJECT_REPORT.md](reports/final-assessment/FINAL_PROJECT_REPORT.md).

## Verified results

| Suite | Result |
|---|---|
| API integration, capstone, incidents, staff (Vitest, real PostgreSQL) | 67 passed |
| Edge verifier | 8 passed |
| Python media worker (real FFmpeg) and recommendations | 25 passed |
| Web component tests | 11 passed |
| End to end in Google Chrome against the running stack | 5 passed |
| Type check, ESLint, Prettier, Ruff | clean |
| `next build` | succeeds |
| npm audit, pip-audit | no known vulnerabilities on 2026-12-03 |
| Mutation check | 12 of 12 detected |
| Backup and restore; local smoke test | passed; 9 of 9 |

## Defects found by testing and fixed

- Sandbox "lapse" returned HTTP 500 (untyped SQL parameter); the API test now asserts success.
- The player took more than 60 s to report a dead stream; segment retry limits tightened.
- Device and stream policy ignored the paid period until the sweeper ran; regression test added.
- Retrying a failed job erased its attempt history.
- Refresh cookie was rejected when the site was opened via `127.0.0.1` instead of `localhost`.
- The studio Publish and Unpublish buttons sent a GET and failed; found while rehearsing the demo video.
