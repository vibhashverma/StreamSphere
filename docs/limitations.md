# Limitations, mocks and unmet requirements

## Not verified or not done

| Item | State |
|---|---|
| Redis (required stack) | adapter written; ran as a container in CI, but no test asserts the API used it; in-process fallback elsewhere |
| Background jobs with BullMQ | not used; a PostgreSQL lease queue is the job mechanism |
| S3 / MinIO | adapters written; never run |
| Docker images and Compose | built and run in GitHub Actions only |
| Branch protection, pull requests | not exercised |
| Deployment workflow | never run |
| Deployment | free single-container demo over HTTPS only; no staging, custom domain, object storage or CDN |
| Monitoring system and alerts | endpoints and metrics only |
| ffprobe | optional path not exercised |
| Load testing, cross-browser, assistive technology | not done |

## Mocks

CDN (edge verifier) · payment provider (sandbox) · e-mail (file sink). An optional mock transcoder
exists; the demonstrated processing uses real FFmpeg.

## Design limits

- Signed URLs are **not DRM**; segments are unencrypted.
- Playback requires hls.js; native HLS players cannot send the device key header.
- Up to about 1 s revocation lag at the edge.
- The in-process cache and rate limiter are correct only for a single API instance.
- Upload completion assembles the file in memory (500 MB limit).
- One edge and one database; no high availability.
- Test media has no captions or subtitle tracks.
- Recommendations are rules, not machine learning, on synthetic data.
- Series have no artwork of their own.

## Process note

Built with an AI coding assistant. The learner remains responsible for understanding and
explaining it. The assistant's permission system refused one command that would have downloaded and
run a third-party Redis build; Redis was never run locally. To close that gap, install Redis
(or Docker) yourself, set `REDIS_URL`, and run the tests and stack.
