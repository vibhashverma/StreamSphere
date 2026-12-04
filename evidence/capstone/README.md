# Capstone: expired subscribers cannot replay old links

**Status: Completed and verified (locally and on the live demo).** Playback authorization is checked server-side and media
jobs are retry-safe.

## How it is enforced

1. The API authorises only an entitled user, on a registered device, within the stream limit.
2. The media URL carries a 120 s HMAC token bound to session, asset and device key.
3. The edge (CDN mock) verifies the token and asks the API whether the session is still entitled
   (cached for at most about 1 s). It fails closed.
4. Subscription changes revoke sessions in the same transaction; heartbeats are refused.
5. Jobs: one per asset and profile, leased with a fencing token, idempotent completion, atomic promotion.

## Verification

- [x] Old link refused after lapse, even while the token is unexpired: [token-replay-tests.txt](token-replay-tests.txt)
- [x] Tampered, shared and expired tokens refused (same file)
- [x] Stream and device limits under concurrency: [device-limit-concurrency-tests.txt](device-limit-concurrency-tests.txt)
- [x] Duplicate job and crashed worker are safe: [duplicate-job-tests.txt](duplicate-job-tests.txt)
- [x] Disabling a guard makes tests fail (12 of 12): [mutation-check-results.txt](mutation-check-results.txt)
- [x] Verified on the live HTTPS demo: [live-check-render.txt](../assessment-14-deployment/live-check-render.txt)

## Known limits

Signed URLs are not DRM. A segment already downloaded stays with the viewer. Revocation reaches the
edge within about 1 second.

## Evidence inventory

- [api-examples/error-subscription-expired-example.json](api-examples/error-subscription-expired-example.json)
- [api-examples/playback-authorize-api-example.json](api-examples/playback-authorize-api-example.json)
- [capstone-test-run.txt](capstone-test-run.txt)
- [device-limit-concurrency-tests.txt](device-limit-concurrency-tests.txt)
- [duplicate-job-tests.txt](duplicate-job-tests.txt)
- [mutation-check-results.txt](mutation-check-results.txt)
- [screenshots/expired-mid-playback.png](screenshots/expired-mid-playback.png)
- [screenshots/not-entitled-detail.png](screenshots/not-entitled-detail.png)
- [screenshots/stream-limit.png](screenshots/stream-limit.png)
- [token-replay-tests.txt](token-replay-tests.txt)
