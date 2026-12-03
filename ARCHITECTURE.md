# Architecture

## Services

```mermaid
flowchart LR
  B[Browser<br/>Next.js UI + hls.js] -->|/api/*| W[Web :3600]
  B -->|/media/t/token/...| W
  W --> A[API :4600<br/>Express]
  W --> E[Edge :4610<br/>CDN mock + token verifier]
  E -->|introspect session| A
  A --> P[(PostgreSQL)]
  A --> C[(Redis or in-process cache)]
  A -->|service token| R[Recommendations :8600<br/>FastAPI]
  A --> M[E-mail outbox -> file sink MOCK]
  A <-->|signed webhooks| S[Payment sandbox MOCK]
  K[Media worker<br/>Python + FFmpeg] -->|worker token: lease, heartbeat, complete| A
  K --> O[(Private object storage<br/>filesystem or S3)]
  E --> O
  A --> O
```

| Part | Path | Responsibility |
|---|---|---|
| Web | `apps/web` | Viewer and staff interfaces, HLS player |
| API | `apps/api` | Identity, catalog, entitlements, subscriptions, playback sessions, job queue, support, admin |
| Edge | `apps/edge` | Verifies playback tokens and serves private media; stands in for a CDN |
| Media worker | `apps/media-worker` | Validate, probe, thumbnail, HLS ladder, verify, promote |
| Recommendations | `apps/recommendations` | Transparent weighted ranking and viewing analytics |
| Shared | `packages/shared` | Token format, storage adapters, logging, shared types |
| Database | `database/migrations` | Forward-only, checksummed SQL migrations |

## Playback sequence

```mermaid
sequenceDiagram
  participant B as Player
  participant A as API
  participant DB as PostgreSQL
  participant E as Edge
  B->>A: POST /playback/authorize (Idempotency-Key)
  A->>DB: lock user row; check entitlement, window, asset, devices, streams
  DB-->>A: session
  A-->>B: signed token (120 s), bound to session and device key
  B->>E: GET /media/t/{token}/master.m3u8 + X-Device-Key
  E->>E: signature, expiry, path prefix, device key
  E->>A: introspect session (cached at most 1 s)
  A->>DB: session live and still entitled?
  E-->>B: playlist / segment, or 403
  loop every heartbeat interval
    B->>A: heartbeat
    A->>DB: re-check entitlement
    A-->>B: fresh token, or refusal that stops the player
  end
```

## Entitlement derivation

Plan tier → subscription state → one materialised entitlement row per subscription with a
validity interval. Playback is allowed only if **all** hold at the moment of the request:
the title is published and inside its availability window; its active media asset is ready;
the title is free, or an unrevoked entitlement covering `now` has a tier at least the title's
minimum. The time bounds are evaluated on every read, so access ends on time even if no
background job has run.

## Subscription states

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> active: payment succeeded
  pending --> failed: payment failed
  pending --> cancelled: checkout abandoned
  active --> grace: renewal failed
  grace --> active: payment recovered
  active --> expired: period lapsed
  grace --> expired: grace ended
  active --> cancelled
  grace --> cancelled
  active --> refunded
  grace --> refunded
  pending --> refunded
  expired --> grace: audited support action
  expired --> refunded
  cancelled --> refunded
```

The authoritative transition table is in `apps/api/src/modules/subscriptions/state.ts`.

## Processing jobs

Queued jobs are leased with `FOR UPDATE SKIP LOCKED`. Every worker call carries the lease
token, so a worker that lost its lease cannot complete the job. Output is written to a staging
prefix, verified against a manifest, then promoted atomically. Transient failures back off
exponentially; permanent failures and exhausted retries are dead-lettered and can be retried
by media operations.

## Trust boundaries

- The browser is untrusted. Hiding a button is never the control; the API checks permissions.
- Media is reachable only through the edge with a valid token. Storage has no public URL.
- Worker, edge and recommendation calls use separate service tokens.
- Signed URLs and device binding limit sharing and replay. **They are not DRM**: an entitled
  viewer can still record or copy what they are allowed to watch.
