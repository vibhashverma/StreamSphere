# Assessment 04: Streaming security

**Status: Completed and verified**

## Objective (handbook)

Subscription entitlement checks, short-lived signed playback URLs/tokens, device/session policies and protected admin operations.

## What was built

- HMAC playback tokens bound to session, asset and device, 120 s lifetime, key rotation: [packages/shared/src/playbackToken.ts](../../packages/shared/src/playbackToken.ts)
- Edge verifier that asks the API whether the session is still entitled and fails closed: [apps/edge/src](../../apps/edge/src)
- Device and stream limits, rate limits, step-up for destructive admin operations, append-only audit

## Setup and usage

Keys are generated into `.env` by `node scripts/init-env.mjs`; never committed.

Design decisions: [docs/security.md](../../docs/security.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Authorised device plays |
| Invalid input | Changed signature, expiry, asset, path |
| Authorization / boundary | Other device or user, roles, step-up |
| Failure path | Key rotation, replayed webhooks, edge fail-closed |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [x] Runs and can be demonstrated from the documented setup
- [x] Behaviour enforced by the backend/service
- [x] Automated tests and captured run: [test-run.txt](test-run.txt)
- [x] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- Signed URLs are access control, not DRM; segments are not encrypted.
- Revocation reaches the edge within about 1 second.
- HTTPS was exercised only on the free demo; the staging proxy configuration never ran.
- No external penetration test.

## Evidence inventory

- [api-examples/error-subscription-expired-example.json](api-examples/error-subscription-expired-example.json)
- [api-examples/playback-authorize-api-example.json](api-examples/playback-authorize-api-example.json)
- [mutation-check-results.txt](mutation-check-results.txt)
- [npm-audit.txt](npm-audit.txt)
- [pip-audit.txt](pip-audit.txt)
- [screenshots/admin-audit-log.png](screenshots/admin-audit-log.png)
- [screenshots/admin-protected-change.png](screenshots/admin-protected-change.png)
- [screenshots/device-limit.png](screenshots/device-limit.png)
- [screenshots/expired-mid-playback.png](screenshots/expired-mid-playback.png)
- [screenshots/stream-limit.png](screenshots/stream-limit.png)
- [screenshots/viewer-blocked-from-admin.png](screenshots/viewer-blocked-from-admin.png)
- [test-run.txt](test-run.txt)
- [token-replay-tests.txt](token-replay-tests.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
