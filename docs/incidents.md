# Incident reports (root cause analyses)

Simulated incidents reproduced against the real API, database and edge by
`apps/api/tests/incidents.test.ts`; timelines in
[logs/](../evidence/assessment-15-incident-simulation/logs/). Reproduce:

```powershell
$env:INCIDENT_EVIDENCE="evidence/assessment-15-incident-simulation/logs"; npm run test -w apps/api -- tests/incidents.test.ts
```

## 1. Failed transcoding

- **Impact:** a title cannot be published; no viewer impact.
- **Reproduce:** a worker takes a job and dies; a second worker finds the source truncated.
- **Evidence:** attempt history shows `lease_expired` then `failed` ("moov atom not found"); the
  dead worker's late completion gets `409 lease_lost`.
- **Root cause:** corrupt source object (injected).
- **Fix:** replace the source and retry from the operations dashboard (audited).
- **Regression test:** incident 1; media "fences a crashed worker"; pytest truncated-file cases.
- **Prevention:** full decode before transcoding, permanent errors not retried, database guard
  against publishing without renditions; alert on `failed` and `dead` jobs.

## 2. Playback interruption

Two parts.

**a. Network loss longer than the session timeout.** Segments return `session_inactive`, the
heartbeat `session_ended`. This is intended: a silent session must free its stream slot. A new
authorisation resumes at the saved position (42 s in the run).

**b. A real defect found by the browser test.** When every segment request failed, the player kept
retrying and the viewer saw nothing useful.

| | Until the viewer is told | Failed segment requests |
|---|---|---|
| Before | **115.1 s** | 28 |
| After | **1.1 s** | 9 |

Measured in Chrome with requests aborted by the test; slow or timing-out requests take longer
(bounded by 8 s to first byte and two retries).

- **Root cause:** hls.js default fragment retry policy combined with the player's own recovery loop.
- **Fix:** explicit `fragLoadPolicy` and a lower recovery limit in `Player.tsx`.
- **Regression test:** e2e "shows a recoverable error when segments fail mid-stream".
- **Prevention:** keep retry budgets explicit; test the failure path in a real browser.
- **Evidence:** [before/after](../evidence/assessment-15-incident-simulation/logs/incident-2-player-defect-before-after.log),
  ![Player error](../evidence/screenshots/segment-failure.png)

## 3. Entitlement mismatch

- **Reproduce:** (a) an active, paid subscription whose entitlement row is revoked; (b) a refunded
  subscription whose entitlement and stream are still live.
- **Evidence:** the support view shows subscription `active` but entitled tier 0, or the reverse.
- **Root cause:** the materialised entitlement was changed outside the state machine (injected
  directly in SQL).
- **Fix:** support action `resync_entitlements` with a mandatory reason; it rebuilds from the
  subscription rows and revokes sessions that lost access.
- **Regression tests:** both incident 3 tests.
- **Prevention:** only `transition` changes subscriptions; audit append-only; consider a periodic
  consistency query with an alert (not implemented).
- **Related real defect:** device and stream limits followed the subscription status but not its
  period end until a sweep ran. Fixed; test "drops to the free policy as soon as the period ends".

## 4. High CDN / API latency

- **Reproduce:** add 150 ms to every session check made by the edge.

| Edge session cache | Introspections for 30 segments | p50 | p95 | Total |
|---|---|---|---|---|
| Disabled (before) | 30 | 175 ms | 187 ms | 5274 ms |
| 1 s positive cache + coalescing (after) | 1 | 7 ms | 14 ms | 391 ms |

- **Root cause:** one synchronous authorisation round trip per media request.
- **Fix:** short positive cache with request coalescing. The comparison is between the two
  configurations of the edge; 1000 ms is the shipped default.
- **Trade-off:** up to about 1 s before a revocation reaches the edge; verified refused afterwards.
- **Hung API:** with an API that never answers, the edge returns 503 after its timeout (535 ms with
  a 500 ms test timeout; default 2 s) instead of serving unchecked.
- **Prevention:** alert on edge latency metrics; keep the introspection timeout short; scale the API.
- Timings are from this laptop and are illustrative.

## 5. Media storage outage

- **Reproduce:** the storage root disappears while a viewer plays and a job is finishing.
- **Evidence:** segments `503 storage_unavailable` with `Retry-After: 5`; API and edge `/ready`
  fail with `storage: false`; job completion `503`; asset stays `processing`.
- **Root cause:** storage unavailable (injected).
- **Fix:** restore storage; no data repair needed.
- **Verified:** playback, readiness and the interrupted job recover.
- **Prevention:** readiness-based alerting, a missing root is treated as an outage and never
  recreated silently, verified backups, redundant object storage in a real deployment.

## Live-review checklist for a new fault

Reproduce → find the request id in the logs → inspect the session, job or subscription rows and the
audit log → state the root cause → write a failing test → fix → show the test passing → say what
prevents recurrence.
