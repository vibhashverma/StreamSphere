---
title: StreamSphere
subtitle: Video content, playback entitlements and subscription platform
meta: Project 14 · Media and Entertainment / OTT Streaming · 15 mandatory assessments
date: Updated 4 December 2026 (live demo; no staging deployment)
summary: An educational OTT platform in which staff publish test media, a Python worker turns it into adaptive streams, viewers subscribe through a payment sandbox, and protected content plays only while the server still considers the viewer entitled.
tech: Next.js · React · TypeScript · Express · PostgreSQL · Python · FastAPI · FFmpeg · Vitest · pytest · Playwright
---

## 2. Executive Summary

StreamSphere is a working local application made of five services and a PostgreSQL database. Its central promise, the capstone challenge, is that **an expired subscriber cannot replay an old playback link**, that playback is authorised on the server, and that media processing is safe to retry.

Every claim in this document carries one of three labels:

| Label | Meaning |
|---|---|
| **Verified** | Run on the build machine, in GitHub Actions or on the live demo; output is recorded in the repository |
| **Sandbox-Mock** | Works, but stands in for a real external service |
| **Not executed** | Written or planned, never run; treat as untested |

| Area | State |
|---|---|
| Application, database, media processing, recommendations | Verified |
| API, edge, component, Python and browser tests | Verified |
| CDN, payment provider, e-mail | Sandbox-Mock |
| Docker images and Compose, GitHub Actions CI | Verified on GitHub |
| HTTPS demo on Render | Verified |
| Redis adapter, S3 adapters, deployment workflow | Not executed or not proven |
| Staging deployment, custom domain, monitoring | Not executed |

All data is synthetic and all video is generated test media. No real payment is possible. Signed URLs are access control and **are not DRM**. Recommendations are published rules and **are not machine learning**.

## 3. Requirements

### 3.1 Functional requirements

| Module | What the system does |
|---|---|
| Catalog and metadata | Versioned metadata, categories, genres, availability windows, plan requirements, search and pagination |
| Media assets and upload | Chunked resumable upload with checksums; content validation |
| Transcoding jobs and thumbnails | Leased jobs, HLS ladder, thumbnails, retry, dead-letter, cancel |
| Playback sessions | Server authorisation, short-lived signed URLs, heartbeats, expiry |
| Watch progress and playlists | Ordered progress sync, history, continue watching, private playlists |
| Subscriptions and entitlements | State machine, grace period, refunds, signed webhooks, materialised entitlements |
| Analytics and recommendations | Explainable ranking, cold start, viewing analytics |
| Staff tools | Content studio, media operations, support console, administration, audit log |

### 3.2 Non-functional requirements

| Requirement | How it is met | Label |
|---|---|---|
| Security | Server-side authorisation, validation, rate limits, audit, secrets outside Git | Verified |
| Reliability | Timeouts, retries, idempotency, leases, outage handling | Verified |
| Performance | Pagination, indexes, measured benchmarks | Verified on small synthetic data |
| Accessibility | Semantic controls, labelled fields, visible errors, loading and empty states | Verified by component and browser tests only |
| Observability | JSON logs with request ids, `/health`, `/ready`, `/metrics` | Verified; no monitoring system |
| Data integrity | Constraints, transactions, state machines, append-only audit, backup and restore | Verified locally |
| HTTPS in deployed environments | Render demo; Caddy configuration for staging | Verified on the demo only |

### 3.3 The fifteen assessments

| No | Assessment | Status |
|---|---|---|
| 01 | Streaming frontend | Completed and verified |
| 02 | Streaming backend APIs | Completed and verified |
| 03 | Media database | Completed and verified |
| 04 | Streaming security | Completed and verified (local) |
| 05 | Python media processing | Completed and verified |
| 06 | FastAPI recommendations | Completed and verified |
| 07 | Playback session engine | Completed and verified |
| 08 | Media integrations | Mocked (CDN, payments, e-mail) |
| 09 | Docker media infrastructure | Implemented but not fully verified |
| 10 | Git media workflow | Partially completed |
| 11 | Streaming CI/CD | Implemented but not fully verified |
| 12 | Streaming testing | Completed and verified |
| 13 | Streaming API documentation | Completed and verified |
| 14 | Streaming deployment | Partially completed (preparation only) |
| 15 | Streaming incident simulation | Completed and verified (simulated locally) |

### 3.4 Roles and permission matrix

| Permission | Viewer | Content editor | Media operations | Subscription support | Administrator |
|---|---|---|---|---|---|
| self:manage | yes | yes | yes | yes | yes |
| catalog:write | | yes | | | yes |
| analytics:read | | yes | | | yes |
| media:operate | | | yes | | yes |
| support:act | | | | yes | yes |
| subscriptions:read_any | | | | yes | yes |
| admin:manage | | | | | yes |
| audit:read | | | | | yes |

The API enforces these on every request. Hiding a button is never the control. Support actions need a written reason, are audited and cannot target oneself. Destructive administration also needs the password again (step-up).

## 4. Architecture

![Services and trust boundaries](../../docs/diagrams/architecture.png)

| Service | Port | Owns | Must not |
|---|---|---|---|
| Web (Next.js) | 3600 | Interface only | Decide permissions |
| API (Express) | 4600 | All business data in PostgreSQL | Serve media files |
| Edge (CDN mock) | 4610 | Token verification and media delivery | Hold business data |
| Media worker (Python) | none | Processing steps | Write business tables directly |
| Recommendations (FastAPI) | 8600 | Ranking and analytics calculations | Store authoritative data |
| PostgreSQL | 5470 | System of record | Be publicly reachable |

![Data flow](../../docs/diagrams/data-flow.png)

**Trust boundaries.** The browser is untrusted. Media is reachable only through the edge with a valid token; storage has no public address. Worker, edge and recommendation calls use three separate service tokens.

## 5. Technology Stack

| Layer | Required by the handbook | Used | Note |
|---|---|---|---|
| Frontend | React, Next.js App Router, TypeScript, Tailwind or MUI | Next.js 15, React 19, TypeScript, Tailwind 4, hls.js | Verified |
| State and validation | TanStack Query / Redux; schema library | TanStack Query, zod | Verified |
| Core backend | Node.js, Express, REST | Node 22, Express 5 | Verified |
| Python service | Python 3, FastAPI, Pydantic, pytest | Python 3.13 | Verified |
| Database | PostgreSQL, justified query layer | PostgreSQL 18, parameterised SQL with `pg` | Verified |
| Cache and jobs | Redis; BullMQ or Python jobs | PostgreSQL lease queue and Python worker; Redis adapter with in-process fallback | **Redis use not proven; BullMQ not used** |
| Authentication | JWT/session, refresh, revocation, RBAC | Access JWT, rotating refresh cookie, RBAC and ownership checks | Verified |
| Testing | Vitest/Jest, RTL, Supertest, pytest, HTTPX, Playwright | All used | Verified |
| DevOps | Git, GitHub, Docker, Compose, Actions | All used; CI passes | Verified on GitHub; no branch protection |
| API documentation | OpenAPI and Postman | Generated from route definitions | Verified |
| Hosting | VM or managed host, DNS, HTTPS, proxy, backups, monitoring | Free single-container demo; staging configuration prepared | **Demo only** |

The handbook requires evaluator approval for substitute technology. The PostgreSQL job queue in place of BullMQ, and the in-process fallback in place of Redis, need that approval; the reasons are in `DECISIONS.md`.

## 6. Project Structure

```
StreamSphere/
  apps/web             Next.js interface and HLS player
  apps/api             Express business API (modules by domain)
  apps/edge            playback token verifier, CDN mock
  apps/media-worker    Python processing pipeline
  apps/recommendations FastAPI ranking and analytics
  packages/shared      token format, storage adapters, logging, types
  database/migrations  forward-only checksummed SQL
  scripts              setup, stack, backup, smoke, benchmark, mutation check
  media                synthetic clip generator and licences
  docker, deploy       container and deployment preparation
  .github              workflows, CODEOWNERS, pull request template
  docs                 documentation and diagrams
  evidence             per-assessment evidence
  reports, videos      this document, final report, demonstration video
```

## 7. Database

PostgreSQL is the system of record: 37 application tables, 46 foreign keys.

![Identity and billing](../../docs/diagrams/er-identity-billing.png)

![Content and media](../../docs/diagrams/er-content-media.png)

![Playback](../../docs/diagrams/er-playback.png)

### 7.1 State machines

![Subscription states](../../docs/diagrams/subscription-states.png)

![Processing job states](../../docs/diagrams/job-states.png)

### 7.2 Entitlement derivation

Plan tier leads to a subscription state, which materialises one entitlement row per subscription with a validity interval. Playback is allowed only if **all** hold at the moment of the request: the title is published and inside its availability window; its active asset is ready; and the title is free, or an unrevoked entitlement covering the current time has a tier at least the title's minimum. Time bounds are evaluated on every read, so access ends on time even when no background job has run.

### 7.3 Constraints that protect invariants

| Invariant | Mechanism |
|---|---|
| One processing job per asset and profile version | unique index `one_job_per_profile` |
| A running job has a lease, others do not | check constraint |
| One active asset per title | partial unique index `one_active_asset` |
| One live subscription per user | partial unique index `one_live_subscription` |
| A webhook event is applied once | primary key on the event id |
| Notifications and e-mails are not duplicated | unique `dedupe_key` |
| Audit log cannot be rewritten | trigger `audit_append_only` |
| No publication without renditions and a window | trigger `titles_publish_guard` |
| Money has no rounding error | integer minor units |

Indexes (38 secondary) and measured query plans are listed in `docs/examples/indexes.sql` and the Assessment 03 evidence.

### 7.4 Transactions and concurrency

| Operation | Control |
|---|---|
| Authorise playback | lock the user row, count devices and live sessions, insert |
| Claim a job | `FOR UPDATE SKIP LOCKED` plus a lease token |
| Complete a job | re-check the lease token inside the transaction |
| Complete an upload | row lock and unique job index |
| Apply a payment event | lock the subscription, de-duplicate by event id, order by sequence number |
| Save progress | conditional upsert: newer session first, then higher sequence number |
| Edit metadata | optimistic `baseVersion` |
| Retry-sensitive POST | `Idempotency-Key` with a request fingerprint |

### 7.5 Migrations

Plain SQL files applied in order inside a transaction and checksummed. Editing an applied migration is an error. Rollback is a new migration.

## 8. Authentication and Authorisation

| Item | Design |
|---|---|
| Passwords | scrypt with random salt, constant-time comparison |
| Access token | HS256 JWT, 10 minutes, held in browser memory; user, device and login re-checked in the database on every request |
| Refresh token | rotating, HttpOnly, SameSite=Strict, `Path=/api/v1/auth`, origin checked; re-use after 10 seconds revokes the whole login |
| Revocation | sign-out, device removal and account disabling take effect immediately |
| Step-up | password again for destructive administration, 5 minute token |
| Services | separate random tokens for worker, edge and recommendations |
| Enumeration | registration and login do not reveal whether an account exists |
| Rate limits | login and playback authorisation |

## 9. Frontend

The Next.js App Router interface covers discovery, category and search pages, title detail, player, continue watching, history, playlists, account (subscription and devices), plans and payment sandbox, content studio, media operations, support console, analytics and administration.

![Home with recommendations](../../evidence/screenshots/home-recommendations.png)

![Title detail](../../evidence/screenshots/title-detail-entitled.png)

![Player](../../evidence/screenshots/player-playback.png)

![Content studio](../../evidence/screenshots/content-studio.png)

The player uses hls.js because it must send the device key header with every media request. It sends heartbeats, saves ordered progress, shows a specific message for each refusal (subscription needed, too many screens, device limit) and a recoverable error when segments fail.

![Not entitled](../../evidence/screenshots/not-entitled-detail.png)

## 10. Backend

The Express API is organised by domain under `apps/api/src/modules`: auth, catalog, entitlements, subscriptions, payments, playback, media, playlists, insights and staff. Each route is declared once with its zod schemas, permission and documentation; the same declaration validates requests and generates OpenAPI.

| Convention | Rule |
|---|---|
| Versioning | `/api/v1` |
| Errors | `{ error: { code, message, details?, requestId } }`; no stack traces or internals |
| Pagination | `limit`, `offset`, response `{ data, page }` |
| Request id | accepted or generated, echoed in errors and logs |
| Idempotency | `Idempotency-Key` on retry-sensitive writes |

## 11. Python Media Processing

Pipeline: lease a job, short-circuit if a verified output already exists, validate by content (size, checksum, magic bytes, codec and duration limits, full decode), transcode the HLS ladder, make thumbnails, write a checksummed manifest to a staging prefix, verify, promote, and complete with the lease token.

![Processing dashboard](../../evidence/screenshots/processing-job-dashboard.png)

![Job attempts after a successful retry](../../evidence/screenshots/job-retry-succeeded.png)

| Event | Handling |
|---|---|
| Duplicate enqueue | unique index per asset and profile |
| Worker crash | lease expires; the old lease token is rejected |
| Transient error | exponential backoff, at most 4 attempts, then dead-letter |
| Invalid media | fails immediately |
| Lost completion response | repeating it returns `duplicate: true` |
| Operator cancel | heartbeat reports the lost lease and FFmpeg is stopped |
| New ladder | new profile version; the old version keeps playing if the new job fails |

**Benchmark (Verified, this laptop, synthetic 720p clips):**

| Clip | Media seconds | Wall seconds | Times real time |
|---|---|---|---|
| aurora-test-pattern | 44 | 21.1 | 2.08 |
| colour-bars | 24 | 7.2 | 3.35 |
| fractal-voyage | 24 | 14.4 | 1.67 |
| grid-study | 20 | 6.8 | 2.96 |

FFmpeg comes from the `imageio-ffmpeg` package. A system `ffprobe` was not available, so metadata is parsed from FFmpeg; the ffprobe path is **Not executed**. Sample input and output are in the Assessment 05 evidence.

## 12. FastAPI Recommendations

This is a transparent weighted heuristic. **No AI or machine learning is used or claimed.**

| Signal (0 to 1) | Personalised weight | New-user weight |
|---|---|---|
| Genre affinity (30 day half-life) | 0.45 | none |
| In progress | 0.15 | none |
| Popularity (distinct viewers) | 0.20 | 0.60 |
| Recency of publication (90 day half-life) | 0.12 | 0.15 |
| Editor's pick | 0.08 | 0.25 |

Finished titles are excluded and ties break by id. Each item returns its signals and reasons. The service needs a bearer service token, validates strict Pydantic schemas and exposes `/health` and `/ready`. The API sends only titles the viewer may play, uses a 1.5 s timeout with one retry, discards unknown ids and falls back to cache or popularity. Analytics receive pseudonymised viewer ids.

![Cold start for a new user](../../evidence/screenshots/home-new-user.png)

![Viewing analytics](../../evidence/screenshots/analytics.png)

**Benchmark (Verified):** ranking 1,000 candidates with 200 history items in process: median 21 ms, p95 28 ms.

## 13. Playback Session Engine

| Step | Rule |
|---|---|
| Authorise | entitlement, window, ready asset, device registration and limit, stream limit, all under a user row lock |
| One stream per device | starting again on a device replaces its stream |
| Heartbeat | every 10 s; re-checks entitlement and returns a fresh token |
| Expiry | a session without heartbeats ends after 45 s and frees its slot |
| Progress | ordered by session age and sequence number; stale writes are ignored |
| Completion | 90 percent marks a title finished; it then starts from the beginning |

| Policy (seed data) | Devices | Streams |
|---|---|---|
| No plan (free titles) | 3 | 1 |
| Basic | 3 | 1 |
| Premium | 5 | 2 |

![Stream limit](../../evidence/screenshots/stream-limit.png)

![Device limit](../../evidence/screenshots/device-limit.png)

![Progress sync on a second device](../../evidence/screenshots/progress-sync-resume.png)

## 14. Integrations

| Integration | Implementation | Label | Timeouts, retries and safety |
|---|---|---|---|
| Object storage | private filesystem adapter; S3 adapters | filesystem Verified; S3 Not executed | checksums, atomic promote, 503 on outage |
| CDN | `apps/edge` | Sandbox-Mock | 2 s introspection timeout, fails closed |
| Transcoding | local FFmpeg; optional mock transcoder | Verified | process timeout, job backoff, fencing |
| Payments | sandbox calling a signed webhook | Sandbox-Mock; no money, no card data | 3 attempts; event de-duplication; ordering |
| E-mail | outbox writing `.eml` files | Sandbox-Mock; nothing is sent | backoff, dead after 5, unique key |
| Recommendations | HTTP service | Verified | 1.5 s, 2 attempts, fallback |
| Cache and rate limits | Redis adapter or in-process | in-process Verified; Redis use not proven | database stays authoritative |

Webhook header: `x-sandbox-signature: t=<unix seconds>,v1=<HMAC-SHA256 of "t.body">`, accepted within 300 seconds and compared in constant time.

![Payment sandbox](../../evidence/screenshots/payment-sandbox.png)

## 15. Core Workflows

### 15.1 Publishing a title

1. A content editor creates a draft and saves versioned metadata.
2. Media operations uploads a file in checksummed chunks; completion creates exactly one job.
3. The worker validates, transcodes, makes thumbnails, verifies and promotes.
4. The editor sets an availability window and a minimum plan, then publishes. The API and a database trigger refuse publication without ready renditions and a window.

![Processing job states](../../docs/diagrams/job-states.png)

### 15.2 Subscribing

1. The viewer chooses a plan; the API creates a pending subscription.
2. The mock provider calls the signed webhook.
3. One transaction updates the subscription, writes the entitlement, appends an event, revokes sessions that lost access and queues a notification.

![Subscription states](../../docs/diagrams/subscription-states.png)

### 15.3 Playing

![Playback sequence](../../docs/diagrams/playback-sequence.png)

## 16. Security and the Capstone

**Challenge:** expired subscribers must not access protected content by replaying old playback links; authorisation must be server-side; processing jobs must be retry-safe.

### 16.1 Signed playback

Token format `v1.<key id>.<claims>.<HMAC-SHA256>` in the media path. Claims bind session, user, device, asset, storage prefix and a hash of the device key. Lifetime 120 s, clock skew 5 s. The edge serves only if signature, expiry, path scope, file type and device key all pass **and** the API confirms the session is live and still entitled. Positive answers are reused for at most 1 s; if the API cannot be asked the edge returns 503. Keys rotate by key id.

### 16.2 Attack tests (Verified)

| Attack | Result |
|---|---|
| Replay a link after the subscription lapses by time alone | 403 although the token is unexpired |
| Heartbeat after lapse | refused, session revoked |
| Use an expired token | 403 after expiry plus skew |
| Replay after cancel, refund or sign-out | 403 |
| Link to an unpublished or out-of-window title | 403 |
| Change signature, expiry, asset or path | 403 |
| Share a link with another device or user | 403 |
| Request storage without a token | 404 |
| Send plan or entitlement fields from the client | ignored |
| Forge or replay a payment webhook | 401, or applied once |

![Expiry during playback](../../evidence/screenshots/expired-mid-playback.png)

### 16.3 Mutation check (Verified)

Each guard was disabled in turn; a related test had to fail. **12 of 12 mutations were detected.**

| Disabled guard | Detected |
|---|---|
| Token signature verification | yes |
| Token expiry | yes |
| Edge device-key binding | yes |
| Edge honours the session check | yes |
| Entitlement re-check during introspection | yes |
| Entitlement expiry time bound | yes |
| Per-user row lock for limits | yes |
| Progress ordering rule | yes |
| Webhook signature verification | yes |
| Webhook event de-duplication | yes |
| Job lease fencing | yes |
| Server-side permission check | yes |

### 16.4 What this does not protect against

**This is not DRM.** Segments are not encrypted: an entitled viewer, or software on their device, can copy what they may watch. A stolen token together with its device key works until expiry or revocation. Revocation lags by up to about 1 s. HTTPS was never exercised. No external penetration test was performed.

## 17. API Documentation

OpenAPI is generated from the route definitions: 74 paths and 77 operations. A test fails if a route is undocumented or the committed file is stale. Swagger UI is at `/api/v1/docs`; a Postman collection is in `docs/api`.

![Swagger UI](../../evidence/screenshots/swagger-ui.png)

| Status | Example error codes |
|---|---|
| 400 | `validation_failed` |
| 401 | `unauthenticated`, `invalid_signature` |
| 403 | `forbidden`, `step_up_required`, `subscription_required`, `subscription_expired`, `plan_upgrade_required`, `session_ended`, `wrong_device` |
| 409 | `stream_limit`, `device_limit`, `publish_blocked`, `lease_lost`, `invalid_state_transition` |
| 422 | `idempotency_key_reused`, `checksum_mismatch`, `outputs_missing` |
| 429 | `rate_limited` |
| 502, 503 | `payment_provider_error`, `storage_unavailable`, `dependency_unavailable` |

Playback walk-through: sign in; read the title and its access decision; `POST /playback/authorize` with an `Idempotency-Key`; fetch the manifest with `X-Device-Key`; heartbeat; save progress with a sequence number; end the session. Examples with dummy tokens are in `docs/examples`.

## 18. Testing

| Suite | Result | Label |
|---|---|---|
| API integration, capstone, incidents, staff (real PostgreSQL) | 67 passed | Verified |
| Edge verifier | 8 passed | Verified |
| Web component tests | 11 passed | Verified |
| Python media pipeline (real FFmpeg) and recommendations | 25 passed | Verified |
| End to end in Google Chrome | 5 passed | Verified |
| ESLint, Prettier, TypeScript, Ruff | clean | Verified |
| Next.js production build | succeeded | Verified |
| npm audit, pip-audit | no known vulnerabilities on the capture date | Verified |
| Mutation check | 12 of 12 detected | Verified |
| Backup and restore verification | passed | Verified |
| Local smoke test | 9 of 9 passed | Verified |
| GitHub Actions, Gitleaks, Trivy | all CI jobs passed | Verified |
| Live demo checks | 14 of 14 passed | Verified |

Coverage: API about 70 percent of statements and 74 percent of lines, counting never-imported entry points; Python 81 percent of statements. Edge and web coverage were not measured. Load, soak, cross-browser and screen-reader testing were not done.

## 19. Docker and Local Setup

### 19.1 Local without Docker (Verified, Windows PowerShell)

These steps were followed from a fresh clone on the build machine, then the tests, smoke test and browser tests passed. They were not tried on a second machine.

```
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
node scripts/init-env.mjs
npm run db:start
npm run db:migrate
.\.venv\Scripts\python.exe media/generate.py
npm run build
npm run stack
npm run db:seed        (in a second terminal)
```

Open http://127.0.0.1:3600. The stack refuses to start if one of its ports is busy. Demo accounts end in `@streamsphere.test` (viewer, basic, expired, grace, new, editor, ops, support, admin) with the local seed password documented in the README. They exist only in the seeded local database.

### 19.2 Containers (Verified in GitHub Actions)

Dockerfiles for web, API/edge, worker and recommendations run as non-root; Compose defines health checks, volumes, resource limits and unpublished database and cache, with local, staging and production-like variants. Docker is not installed on the build machine. In GitHub Actions the images are built and scanned, and the Compose stack is started, seeded and smoke tested. The production override has not been run.

## 20. Git and CI/CD

| Item | State |
|---|---|
| Local Git history with conventional commits | Verified |
| Versioned migrations, metadata and processing profiles; changelog | Verified |
| CODEOWNERS and pull request template with security checklist | Written; placeholder team names |
| [GitHub repository](https://github.com/vibhashverma/StreamSphere) | Verified |
| Branch protection and pull requests | Not executed |
| CI workflow: static, test, end to end, security, images, containers, demo | Verified |
| Deploy workflow: staging smoke test, approval-gated production | Not executed |

The commit history was created during a short AI-assisted build, so timestamps do not show a long development period.

## 21. Deployment

A **demo** is live at https://streamsphere-demo.onrender.com. It runs the whole project in one free container: database, API, edge,
recommendations, worker and web. It resets to the seeded data on every restart or deploy. It is not
the staging environment the handbook describes.

On the live address, a throwaway account was refused playback without a subscription, played video
after a mock payment, was refused without its device key, and was refused its old link after the
subscription ended: 14 of 14 checks passed. The first run found the internal service endpoints
reachable (they still required secret tokens); they were blocked, redeployed and rechecked.

| Item | Staging preparation | Live demo |
|---|---|---|
| HTTPS | Caddy configuration | provided by Render, Verified |
| Private database | no published ports | listens only inside the container |
| Object storage and CDN | S3 settings; edge cache headers | none; edge mock |
| Secrets | untracked env files | random per start; demo password generated by Render |
| Monitoring | health, readiness, metrics, JSON logs | host health check only |
| Backups | script and restore verification, local | none |
| Worker resource limits | Compose limits | the single free instance |

To deploy staging: provision a Linux VM with Docker, point DNS at it, create the environment file
with new secrets, start the staging Compose files, run the smoke test against the HTTPS address,
confirm the database port is closed, and schedule backups.

## 22. Assessment Completion

| No | Assessment | Evidence folder | Main gap |
|---|---|---|---|
| 01 | Frontend | assessment-01-streaming-frontend | Chrome only |
| 02 | Backend APIs | assessment-02-streaming-backend-apis | single instance |
| 03 | Database | assessment-03-media-database | small data set |
| 04 | Security | assessment-04-streaming-security | no external test |
| 05 | Media processing | assessment-05-python-media-processing | ffprobe not exercised |
| 06 | Recommendations | assessment-06-fastapi-recommendations | synthetic data |
| 07 | Session engine | assessment-07-playback-session-engine | devices simulated on one machine |
| 08 | Integrations | assessment-08-media-integrations | mocks; S3 not run |
| 09 | Docker | assessment-09-docker | run in CI only |
| 10 | Git workflow | assessment-10-git-workflow | no branch protection or pull requests |
| 11 | CI/CD | assessment-11-ci-cd | deployment workflow never ran |
| 12 | Testing | assessment-12-streaming-testing | no load testing |
| 13 | API documentation | assessment-13-api-documentation | Postman not run |
| 14 | Deployment | assessment-14-deployment | demo only, no staging |
| 15 | Incidents | assessment-15-incident-simulation | simulated locally |

The work is in the public repository https://github.com/vibhashverma/StreamSphere.

## 23. Demonstration Guide

Video: `videos/final-demo/StreamSphere_Project_Demo.mp4`, 12 minutes 37 seconds, recorded from the running application with captions (no audio). One real frame is held for 6 extra seconds because the recorder lagged; chapter times and that note are in `CHAPTERS.md`.

| Step | Account | Show |
|---|---|---|
| 1 | none | sign-in validation and safe errors |
| 2 | viewer | home, browse, search, detail |
| 3 | editor | create a draft; publish refused without media |
| 4 | ops | rejected uploads, processing, failure and retry |
| 5 | editor | metadata, window, plan, publish |
| 6 | new account | cold start, not entitled, sandbox payment, playback |
| 7 | same | second device resumes |
| 8 | basic | stream and device limits |
| 9 | new account | lapse, heartbeat refused, old link rejected |
| 10 | support, admin | timeline, audited action, analytics, audit log |
| 11 | viewer | role boundary; Swagger; test output |

## 24. Incident Reports

| Incident | Root cause | Fix | Prevention |
|---|---|---|---|
| Failed transcoding | corrupt source (injected) after a worker crash | replace source, audited retry | full decode, fencing, publish guard, alert on dead jobs |
| Playback interruption (network) | heartbeats stopped | new session resumes at saved position | intended behaviour, documented |
| Playback interruption (**real defect**) | hls.js default retries plus the player's own recovery loop | explicit retry budget | browser test of the failure path |
| Entitlement mismatch | entitlement changed outside the state machine (injected) | audited resync with reason | single transition path, append-only audit |
| High latency | one session check per media request | 1 s positive cache with coalescing | edge latency alerts, short timeout |
| Storage outage | storage unavailable (injected) | restore storage; no data repair | readiness alerting, never recreate a missing root silently |

**Before and after (Verified, laptop timings):**

| Measure | Before | After |
|---|---|---|
| Time until the viewer is told of a dead stream | 115.1 s, 28 failed requests | 1.1 s, 9 failed requests |
| Segment latency with 150 ms injected delay, p50 / p95 | 175 / 187 ms | 7 / 14 ms |
| Session checks for 30 segments | 30 | 1 |

With an API that never answers, the edge returned 503 after its timeout (535 ms with a 500 ms test timeout). Full reports: `docs/incidents.md`; logs in the Assessment 15 evidence.

![Player error after the fix](../../evidence/screenshots/segment-failure.png)

## 25. Challenges and Solutions

| Challenge | Solution |
|---|---|
| A copied link must die when access ends, before its expiry | the edge introspects the session and entitlement |
| Parallel starts could exceed limits | per-user row lock |
| A crashed worker could publish late | lease tokens as fencing |
| Late or duplicated payment events | event ids, sequence numbers, state machine |
| Out-of-order progress from two devices | ordering by session and sequence |
| Defect: a new job briefly unclaimable | application clock made the single authority |
| Defect: limits ignored the end of the paid period | time bound added to the policy query |
| Defect: slow error reporting in the player | explicit retry budget |
| Defect: Publish and Unpublish in the studio sent the wrong HTTP method (found while rehearsing the demo) | fixed in the request helper; browser test added |
| Defect: sandbox lapse returned HTTP 500 | typed SQL parameter and a test assertion |
| Defect: retry erased attempt history | history preserved |
| Defect: refresh failed through 127.0.0.1 | origin handling fixed |
| Missing Redis, Docker, ffprobe, MinIO | documented fallbacks, marked unverified |

## 26. Limitations

- Signed URLs are **not DRM**; media segments are not encrypted.
- CDN, payment provider and e-mail are mocks.
- Required stack items unmet or unverified: Redis use is not proven, BullMQ is not used, S3 never ran, there is no staging deployment and no protected branch.
- `docker-health-check.png` and `ci-pipeline-result.png` do not exist because those systems never ran.
- The in-process cache and rate limiter are correct only for one API instance.
- Upload assembly happens in memory (500 MB limit). One edge and one database.
- Playback needs hls.js. Test media has no captions.
- Recommendations are rules on synthetic data.
- Only Google Chrome was tested; no load or assistive-technology testing.
- Built with an AI coding assistant. The assistant's permission system refused a command that would have downloaded and run a third-party Redis build, so Redis was never run locally.

## 27. Future Improvements

1. Run Redis and object storage for real and run the same tests against them.
2. Protect `main`, work through pull requests, and deploy a staging environment.
3. Deploy with HTTPS, monitoring, alerting and off-host backups.
4. Replace the edge mock with a real CDN that performs the same checks.
5. Add DRM through a licensed service if content protection is required.
6. Stream uploads directly to object storage instead of assembling in memory.
7. Add captions, accessibility tooling and cross-browser tests.
8. Add load tests and a periodic entitlement consistency check.

## 28. Interview Preparation

### 28.1 Thirty seconds

StreamSphere is a small streaming platform. Staff upload test video, a Python worker converts it to adaptive streams, and viewers watch after a sandbox subscription. The hard part is that access ends when entitlement ends: links are short-lived, bound to a device, and re-checked against the database at the delivery edge.

### 28.2 Two minutes

Next.js is only the interface. Express owns the business rules and all data in PostgreSQL. Media lives in private storage that only the edge can serve. To play, the browser asks the API, which locks the user row, checks entitlement, window, asset, device and stream limits, creates a session and signs a 120 second token. The edge verifies the token and asks the API whether the session is still entitled, caching the answer for at most a second and refusing if it cannot ask. Heartbeats renew the token. Processing jobs are leased with a fencing token and are unique per asset and profile, so duplicates and crashes are harmless. FastAPI ranks content with published weights. I can show tests that attack the links and a mutation check proving the tests notice when a guard is removed. The CDN, payments and e-mail are mocks, and what is online is a single-container demo, not a staging environment.

### 28.3 Five minutes: trace one playback request

1. **Browser.** The user presses Play. `apps/web/features/player/Player.tsx` calls the API client with a new `Idempotency-Key`.
2. **Proxy.** Next.js rewrites `/api/*` to the Express API.
3. **Router.** `apps/api/src/http/router.ts` assigns a request id, authenticates the access token against the database, checks the permission and validates the body with zod.
4. **Transaction.** `authorizePlayback` in `modules/playback/service.ts` locks the user row so two requests cannot both pass the limits.
5. **Entitlement.** Due subscriptions are expired, then `modules/entitlements/access.ts` checks publication, window, ready asset and an entitlement covering now.
6. **Idempotency.** A repeated key returns the same session, after re-checking entitlement.
7. **Policy.** Device registration and limit, stale session cleanup, one stream per device, stream limit.
8. **Write.** A `playback_sessions` row and a `watch_history` row are inserted.
9. **Token.** `packages/shared/src/playbackToken.ts` signs the claims; the response carries the manifest URL and the saved position.
10. **Media.** hls.js requests `/media/t/{token}/master.m3u8` with `X-Device-Key`; Next.js forwards it to the edge.
11. **Edge.** `apps/edge/src/app.ts` verifies signature, expiry, scope, file type and device key, then introspects the session.
12. **Back to the database.** The API answers whether the session is live and entitled.
13. **Delivery.** Segments stream; heartbeats renew the token; progress is saved with sequence numbers.
14. **End.** If the subscription lapses, the next heartbeat is refused and old links return 403.

### 28.4 Questions and answers

| Question | Answer |
|---|---|
| Is this DRM? | No. It controls access to URLs; it does not encrypt or protect the video after delivery. |
| Why not just expire the URL? | Expiry alone leaves a window after cancellation; the session check closes it to about a second. |
| What if the API is down? | The edge refuses new requests after its cache expires. Safety is preferred over availability. |
| Why a row lock? | Counting then inserting is a race; locking the user serialises one user's authorisations. |
| What makes jobs retry-safe? | A unique job per asset and profile, lease tokens, verified staging output, atomic promotion, idempotent completion. |
| Why no ORM? | Locks, `SKIP LOCKED`, partial indexes and triggers carry correctness and are clearer in SQL. |
| Why not Redis or BullMQ? | Redis was unavailable on the build machine; the queue lives in PostgreSQL so it is transactional with the data. This deviates from the stack and needs evaluator approval. |
| Are recommendations AI? | No, weighted rules with visible reasons. |
| How do you rotate keys? | Add a new key id, switch the active id, wait past the token lifetime, remove the old key. |
| Where could it fail at scale? | In-process cache and limiter, in-memory upload assembly, one edge and one database. |

### 28.5 Small changes to practise

- Change the token lifetime or a device limit, and find the test that notices.
- Add a field to a title: migration, zod schema, query, OpenAPI regeneration, UI.
- Add a new refusal code from the entitlement check through to the player message.

## 29. Conclusion

The application runs locally from documented commands, and its critical behaviour is tested against a real database, real media processing and a real browser. The capstone requirement is met in that environment. GitHub Actions also runs the tests and containers, and a demo is live over HTTPS. What is missing is stated plainly: proof of Redis use, object storage, a protected branch and a staging deployment. Closing those gaps needs accounts, hosting and decisions, and the learner should finish them and rehearse the live review before submitting.
