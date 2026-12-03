# StreamSphere — Final Project Report

Project 14 · Media and Entertainment / OTT Streaming · 3 December 2026

**In one line:** the application works and is tested locally; it is **not deployed**, has **no
GitHub repository**, and its container, pipeline, Redis and S3 parts were **never executed**. It is
therefore not a complete submission yet.

## 1. Overview

Staff publish synthetic test media, a Python worker turns it into HLS renditions and thumbnails,
viewers subscribe through a payment sandbox, and protected content plays only while the server
still considers the viewer entitled.

## 2. Architecture

![Architecture](../../docs/diagrams/architecture.png)

Next.js web (3600) · Express API (4600) · edge verifier / CDN mock (4610) · FastAPI
recommendations (8600) · Python media worker · PostgreSQL (5470). Details:
[docs/architecture.md](../../docs/architecture.md), [ARCHITECTURE.md](../../ARCHITECTURE.md),
[DECISIONS.md](../../DECISIONS.md).

## 3. Technologies

Next.js 15, React 19, TypeScript, Tailwind 4, TanStack Query, zod, hls.js · Express 5, Node 22,
`pg` with SQL · PostgreSQL 18 · Python 3.13, FastAPI, Pydantic, FFmpeg · Vitest, React Testing
Library, Supertest, pytest, HTTPX, Playwright.

Deviations from the required stack, which the handbook says need evaluator approval: a PostgreSQL
lease queue instead of BullMQ; an in-process cache and limiter because Redis could not be run; raw
SQL as the query layer (justified).

## 4. Status of the 15 assessments

| No | Assessment | Status | Evidence |
|---|---|---|---|
| 01 | Streaming frontend | Completed and verified | [folder](../../evidence/assessment-01-streaming-frontend/) |
| 02 | Streaming backend APIs | Completed and verified | [folder](../../evidence/assessment-02-streaming-backend-apis/) |
| 03 | Media database | Completed and verified | [folder](../../evidence/assessment-03-media-database/) |
| 04 | Streaming security | Completed and verified (local, no HTTPS) | [folder](../../evidence/assessment-04-streaming-security/) |
| 05 | Python media processing | Completed and verified | [folder](../../evidence/assessment-05-python-media-processing/) |
| 06 | FastAPI recommendations | Completed and verified | [folder](../../evidence/assessment-06-fastapi-recommendations/) |
| 07 | Playback session engine | Completed and verified | [folder](../../evidence/assessment-07-playback-session-engine/) |
| 08 | Media integrations | Mocked (CDN, payments, e-mail); S3 not run | [folder](../../evidence/assessment-08-media-integrations/) |
| 09 | Docker media infrastructure | Implemented but not fully verified (never built) | [folder](../../evidence/assessment-09-docker/) |
| 10 | Git media workflow | Partially completed (no remote or protected branch) | [folder](../../evidence/assessment-10-git-workflow/) |
| 11 | Streaming CI/CD | Implemented but not fully verified (never run) | [folder](../../evidence/assessment-11-ci-cd/) |
| 12 | Streaming testing | Completed and verified | [folder](../../evidence/assessment-12-streaming-testing/) |
| 13 | Streaming API documentation | Completed and verified | [folder](../../evidence/assessment-13-api-documentation/) |
| 14 | Streaming deployment | Partially completed: preparation only; deployment blocked | [folder](../../evidence/assessment-14-deployment/) |
| 15 | Streaming incident simulation | Completed and verified (simulated locally) | [folder](../../evidence/assessment-15-incident-simulation/) |

## 5. Self-assessment

An estimate by the builder against the handbook's rubric, to show where marks are at risk. It is
not a grade; evaluators may well score lower, in particular because nothing is on GitHub.

| No | Functional /30 | Architecture /25 | Code /15 | Testing /15 | Docs and demo /15 | Total /100 |
|---|---|---|---|---|---|---|
| 01 | 26 | 22 | 12 | 11 | 13 | 84 |
| 02 | 27 | 22 | 12 | 13 | 13 | 87 |
| 03 | 27 | 23 | 12 | 13 | 13 | 88 |
| 04 | 27 | 22 | 13 | 14 | 13 | 89 |
| 05 | 26 | 21 | 12 | 13 | 13 | 85 |
| 06 | 25 | 20 | 12 | 12 | 13 | 82 |
| 07 | 27 | 22 | 12 | 13 | 13 | 87 |
| 08 | 20 | 19 | 12 | 12 | 12 | 75 |
| 09 | 10 | 16 | 10 | 3 | 10 | 49 |
| 10 | 15 | 15 | 11 | 6 | 11 | 58 |
| 11 | 10 | 17 | 11 | 4 | 10 | 52 |
| 12 | 26 | 21 | 12 | 13 | 13 | 85 |
| 13 | 27 | 22 | 13 | 13 | 13 | 88 |
| 14 | 8 | 13 | 10 | 5 | 11 | 47 |
| 15 | 26 | 20 | 12 | 13 | 14 | 85 |
| **Total** | | | | | | **1141 / 1500 (about 76%)** |

## 6. Test and build results

| Check | Result | Captured output |
|---|---|---|
| API integration, capstone, incidents, staff | 67 passed | [api-tests-coverage.txt](../../evidence/test-runs/api-tests-coverage.txt) |
| Edge verifier | 8 passed | [edge-tests.txt](../../evidence/test-runs/edge-tests.txt) |
| Web components | 11 passed | [web-component-tests.txt](../../evidence/test-runs/web-component-tests.txt) |
| Python media pipeline and recommendations | 25 passed | [python-tests-coverage.txt](../../evidence/test-runs/python-tests-coverage.txt) |
| End to end, Google Chrome | 5 passed | [e2e-tests.txt](../../evidence/test-runs/e2e-tests.txt) |
| Lint, format, type check | clean | [lint-typecheck.txt](../../evidence/test-runs/lint-typecheck.txt) |
| Dependency audits | no known vulnerabilities on the capture date | [npm](../../evidence/test-runs/npm-audit.txt), [pip](../../evidence/test-runs/pip-audit.txt) |
| Mutation check of security guards | 12 of 12 detected | [mutation-check-results.txt](../../evidence/capstone/mutation-check-results.txt) |
| Backup and restore verification | passed | [output](../../evidence/assessment-14-deployment/backup-restore-verification.txt) |
| Local smoke test | 9 of 9 | [output](../../evidence/assessment-14-deployment/smoke-test-local.txt) |
| Benchmarks | transcoding 1.7–3.4× real time; ranking 1,000 items p95 28 ms | [benchmarks.txt](../../evidence/test-runs/benchmarks.txt) |

All suites, lint and the browser tests were rerun from the fresh clone.

Coverage: API about 70% statements / 74% lines (never-imported entry points count as uncovered);
Python 81%. Edge and web were not measured.

## 7. Security and capstone verification

Expired subscribers cannot replay old links: the edge checks signature, expiry, path scope and
device key, then asks the API whether the session is still entitled, and fails closed. Verified by
attack tests (lapse by time, cancellation, refund, sign-out, expiry, tampering, sharing, webhook
forgery and replay), by a browser test, and in the demonstration video. Processing jobs are
retry-safe: unique per asset and profile, leased with fencing, idempotent completion.

No critical entitlement-bypass, replay or retry-safety failure is known. Limits: not DRM; up to
about 1 s revocation lag; HTTPS never exercised; no external penetration test.
Evidence: [capstone](../../evidence/capstone/).

## 8. Defects found and fixed

Studio Publish and Unpublish buttons sent the wrong HTTP method (found while rehearsing the video;
no earlier test clicked them) · a new job could be briefly unclaimable · plan limits ignored the
end of the paid period · the player took 115 s to report a dead stream · sandbox lapse returned
HTTP 500 · retry erased attempt history · refresh failed through `127.0.0.1`.

## 9. Run it locally (Windows PowerShell)

```powershell
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
node scripts/init-env.mjs
npm run db:start
npm run db:migrate
.\.venv\Scripts\python.exe media/generate.py
npm run build
npm run stack          # keep running
npm run db:seed        # second terminal
```

Stop with `node scripts/stack-stop.mjs` and `npm run db:stop`. On 3 December 2026 these steps were
followed from a fresh clone on the build machine (commit `95a45f0`): setup, build, stack, seed, smoke
test (9 of 9), all test suites, lint, type check and the browser tests passed. They were **not tried
on a second machine**.

## 10. Docker

**Not executed** (Docker is not installed). On a machine with Docker, follow
[docs/docker.md](../../docs/docker.md) and treat the first build as untested.

## 11. Demo accounts and URLs

Accounts `viewer`, `basic`, `expired`, `grace`, `new`, `editor`, `ops`, `support`, `admin`
(all `@streamsphere.test`); default local password `StreamSphere!Demo1`. They exist only in the
seeded local database.

| What | Local URL |
|---|---|
| Web | http://127.0.0.1:3600 |
| API | http://127.0.0.1:4600/api/v1 |
| Swagger UI | http://127.0.0.1:4600/api/v1/docs |
| Edge (CDN mock) | http://127.0.0.1:4610 |
| Recommendations | http://127.0.0.1:8600 |

**GitHub URL: none. Live URL: none.**

## 12. Deliverables

| Item | Path |
|---|---|
| Explanation (PDF and Markdown) | [reports/project-explanation/](../project-explanation/) |
| Demonstration video (12 min 37 s, captions, no audio; one frame held for 6 s, see chapters) | [videos/final-demo/StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4), [chapters](../../videos/final-demo/CHAPTERS.md) |
| Evidence | [evidence/](../../evidence/) |
| OpenAPI and Postman | [docs/api/](../../docs/api/) |
| Diagrams | [docs/diagrams/](../../docs/diagrams/) |
| Incident reports | [docs/incidents.md](../../docs/incidents.md) |

## 13. Mocks and limitations

Mocks: CDN (edge verifier), payment provider, e-mail. Optional mock transcoder (the demonstration
uses real FFmpeg). Full list: [docs/limitations.md](../../docs/limitations.md).

Evidence that does not exist because the system never ran: `docker-health-check.png`,
`ci-pipeline-result.png`, domain/HTTPS evidence, live URL.

## 14. Deployment status and blockers

**Not deployed.**

| Blocker | What you need to do |
|---|---|
| No GitHub repository | create it, push, enable branch protection, replace the CODEOWNERS placeholders |
| Pipeline never run | let the workflows run after pushing; fix what fails; save the run page |
| No Docker | install it, build, start, save `docker compose ps` output |
| Redis never run | install Redis or use Compose, set `REDIS_URL`, rerun tests. A command that would have downloaded and run a third-party Redis build was refused by the coding assistant's permission system and was not worked around |
| S3 never run | point the S3 settings at MinIO or a private bucket and rerun the pipeline |
| No host or domain (may cost money) | provision, deploy per [docs/deployment.md](../../docs/deployment.md), capture HTTPS and backup evidence |
| Stack substitutions | get evaluator approval or replace them |

## 15. Learner completion checklist (handbook section 12)

| Item | State |
|---|---|
| All 15 assessments completed and demonstrable | **No**: 09, 10, 11 and 14 are incomplete, 08 relies on mocks |
| Meaningful commits and no secrets | Local commits; secret search of files and history found none. History reflects a short AI-assisted build |
| Installs and runs from documented steps | Yes, from a fresh clone on the build machine; not tried on a second machine |
| Automated tests pass and cover success and failure | Yes, locally |
| API documentation and diagrams match | Yes (documentation drift is tested; diagrams reviewed) |
| Deployed with HTTPS and private database | **No** |
| Limitations, assumptions and mocks documented | Yes |
| Prepared to explain and modify in a live review | **Yours to confirm.** Start with section 28 of the explanation PDF |
