# Security

## Authentication

- Passwords: scrypt with a random salt; constant-time comparison.
- Access token: HS256 JWT, 10 minutes, held in browser memory. Every request re-checks the user,
  device and login family in the database, so sign-out, device removal and account disabling take
  effect immediately.
- Refresh token: rotating, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`; origin checked.
  Re-use after a 10 second grace revokes the whole login.
- Step-up: destructive administration needs the password again (5 minute token).
- Services: separate random tokens for worker, edge and recommendations.

## Roles and permissions (enforced by the API)

| Permission | Viewer | Content editor | Media ops | Support | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| self:manage | ✓ | ✓ | ✓ | ✓ | ✓ |
| catalog:write | | ✓ | | | ✓ |
| analytics:read | | ✓ | | | ✓ |
| media:operate | | | ✓ | | ✓ |
| support:act | | | | ✓ | ✓ |
| subscriptions:read_any | | | | ✓ | ✓ |
| admin:manage | | | | | ✓ |
| audit:read | | | | | ✓ |

Support actions require a written reason, are audited, and cannot target oneself.

## Signed playback

Token: `v1.<key id>.<claims>.<HMAC-SHA256>` placed in the media path. Claims: kind, storage
prefix, issue and expiry times, session, user, device, asset and a hash of the device key.
Lifetime 120 seconds; clock skew 5 seconds, stated explicitly.

The edge serves an object only if **all** hold: signature (constant time, canonical encoding),
expiry, path inside the token's prefix, allowed file type, device key header matching the hash,
and the API confirming the session is live **and still entitled**. If the API cannot be asked, it
refuses (503). Positive answers are reused for at most 1 second, which is the worst-case
revocation lag.

**Key rotation:** add a new `kid:secret` to `PLAYBACK_SIGNING_KEYS`, switch
`PLAYBACK_ACTIVE_KID`, wait longer than the token lifetime, remove the old key.

## Device and stream policy

Per plan (and for no plan): maximum playback devices, concurrent streams, heartbeat interval and
session timeout. Enforced under a row lock. Removing a device signs it out and ends its streams.

## Other controls

Server-side validation (zod, Pydantic, strict schemas) · parameterised SQL · escaped search
patterns · upload type, size and checksum checks plus content sniffing and full decode · storage
keys validated against traversal · FFmpeg run without a shell · rate limits on login and playback
authorisation · security headers · logs redact tokens and never record media URLs.

## Capstone: expired subscribers cannot replay old links

| Attack | Result | Test (`apps/api/tests/capstone.test.ts`) |
|---|---|---|
| Replay a link after the subscription lapses by time alone | 403 although the token is unexpired | "refuses a copied URL once the subscription has lapsed…" |
| Keep playing by heartbeating after lapse | refused, session revoked | "refuses heartbeat renewal…" |
| Use an expired token | 403 after expiry plus skew | "refuses an expired token…" |
| Replay after cancel, refund or sign-out | 403 | "ends access immediately…" |
| Link to an unpublished or out-of-window title | 403 | "refuses links for a title…" |
| Change signature, expiry, asset or path | 403 | "rejects a changed signature…" |
| Share a link with another device or user | 403 | "rejects a link used on another device…" |
| Reach storage without a token | 404 | "never exposes storage without a token" |
| Send plan or entitlement fields from the client | ignored | "ignores client-supplied…" |
| Forge or replay a payment webhook | 401, or applied once | "payment webhooks" |

Media jobs are retry-safe: see [media-processing.md](media-processing.md).

## Mutation check

Each key guard was disabled in turn and the related tests had to fail: **12 of 12 detected**.
[Full output](../evidence/capstone/mutation-check-results.txt). Re-run:
`node scripts/mutation-check.mjs`.

## Dependency and secret checks

`npm audit` and `pip-audit` reported no known vulnerabilities on the capture date
([npm](../evidence/test-runs/npm-audit.txt), [pip](../evidence/test-runs/pip-audit.txt)). Tracked
files and Git history were searched for the real local secret values with no match. Gitleaks and
Trivy (filesystem, configuration and images) run in CI and passed.

## What this does not protect against

This is **not DRM**. Segments are not encrypted: an entitled viewer, or software on their device,
can copy what they may watch, and a stolen token together with its device key works until expiry
or revocation. No penetration test or external review has been performed.
