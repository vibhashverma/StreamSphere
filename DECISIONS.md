# Decisions

| # | Decision | Reason | Consequence |
|---|---|---|---|
| 1 | npm workspaces monorepo; Node services in TypeScript, media and ranking in Python | One shared token and storage library; Python where the handbook requires it | Two toolchains |
| 2 | Raw SQL with `pg`, no ORM | Row locks, `SKIP LOCKED`, partial unique indexes and triggers are central to correctness | More hand-written SQL |
| 3 | Forward-only checksummed migrations | An applied migration that changes is an error, not a surprise | Rollback is a new migration |
| 4 | Playback token in the URL path, HMAC-signed, 120 s, key ids | Relative playlist URLs keep the token; keys can be rotated | URLs must never be logged |
| 5 | Token bound to a device key sent as a header | A copied URL alone is not enough | Native HLS cannot send the header, so hls.js is required |
| 6 | Edge asks the API about each session, 1 s positive cache, fail closed | Revocation takes effect quickly | Up to about 1 s revocation lag; API outage stops delivery |
| 7 | `SELECT ... FOR UPDATE` on the user row during authorisation | Parallel starts cannot exceed device or stream limits | Authorisations of one user are serialised |
| 8 | Materialised entitlements, time bounds re-checked on read | Simple queries and correct expiry without a scheduler | Transitions must keep entitlements in step (support can resync) |
| 9 | Job queue in PostgreSQL with leases and fencing tokens | No extra broker; transactional with the data | Polling |
| 10 | Rule-based recommendations with published weights | Explainable; no training data exists | **No machine learning is claimed** |
| 11 | Money as integer minor units | No floating-point rounding | Formatting happens in the UI |
| 12 | Short-lived access token in memory, rotating refresh cookie with a 10 s reuse grace | Limits theft; tolerates parallel tabs | Reuse after the grace revokes the whole login |

## Fallbacks for missing components

| Required or expected | Used here | Status of the original requirement |
|---|---|---|
| Redis | In-process cache and rate limiter when `REDIS_URL` is empty | Adapter written, **not verified against Redis**; fallback is single-instance only |
| S3 / MinIO | Private filesystem directory | S3 adapters written, **not verified against a real server** |
| CDN | `apps/edge` | **Mocked** |
| Payment provider | Signed-webhook sandbox | **Mocked** |
| E-mail provider | Outbox writing `.eml` files | **Mocked** |
| FFmpeg / ffprobe | Bundled FFmpeg; metadata parsed from it; `TRANSCODER=mock` for CI | Real transcoding verified; ffprobe path not verified |
| Docker | Local multi-process script | Containers built and run in GitHub Actions only |
| GitHub Actions | Same commands run locally | CI passes on GitHub; deployment workflow never ran |
| Cloud deployment | Written procedure and configuration | Single-container demo on Render; **no staging** |
