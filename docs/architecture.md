# Architecture

![Service architecture](diagrams/architecture.png)

## Service boundaries and data ownership

PostgreSQL is the system of record and **only the Express API writes to it**. Other services
receive what they need per request, so no authoritative business data is duplicated.

| Service | Owns | Reads or writes through |
|---|---|---|
| Express API | users, roles, devices, catalog, metadata, windows, assets, uploads, jobs, renditions, thumbnails, subscriptions, entitlements, payments, sessions, progress, history, playlists, notifications, audit | PostgreSQL directly |
| Media worker (Python) | the files under `media/{asset}/pv{n}/` while producing them | internal job API (lease token); private storage |
| Edge verifier (CDN mock) | nothing durable | token verification, API introspection, read-only storage |
| Recommendations (FastAPI) | nothing durable (stateless) | candidates and history sent by the API |
| Web (Next.js) | nothing authoritative | public API only |

## Data flow

![Data flow](diagrams/data-flow.png)

## Playback sequence

![Playback sequence](diagrams/playback-sequence.png)

## Entitlement derivation

1. A **plan** has a tier. A **title** has a minimum tier (0 means free).
2. Every subscription change goes through one function, `transition`
   (`apps/api/src/modules/subscriptions/state.ts`), which in the same transaction updates the
   subscription, writes its one **entitlement** row with a validity interval (or revokes it),
   appends an event, revokes sessions that lost access and queues a notification.
3. `evaluateAccess` (`apps/api/src/modules/entitlements/access.ts`) is the only access decision.
   It requires: account active; title (and parent series) published; now inside an availability
   window; an active, ready asset; and for paid titles an unrevoked entitlement covering now with
   a high enough tier.
4. Authorize, heartbeat and edge introspection all call it, so access ends on time even if no
   webhook arrived and no background job ran.

## State machines

Subscriptions:

![Subscription states](diagrams/subscription-states.png)

Processing jobs:

![Job states](diagrams/job-states.png)

Playback sessions: `authorized → active → ended | expired | revoked`.
Titles: `draft → published ⇄ unpublished`; publication is refused by a database trigger without
ready renditions and an availability window.

## Cross-cutting behaviour

- **Errors:** `{ "error": { "code", "message", "details?", "requestId" } }`; no stack traces.
- **Observability:** JSON logs with request ids (propagated to edge and recommendations), token
  redaction, `/health`, `/ready` (database, storage, cache) and text `/metrics`.
- **Shutdown:** API and edge stop accepting connections, finish requests and close pools; the
  worker cancels the current transcode, and its lease expires so another attempt can run.

## Performance notes

Large lists are paginated. List endpoints fetch related data with subqueries or one batched query
instead of one query per row. Secondary indexes are listed in
[examples/indexes.sql](examples/indexes.sql) and the hot-path plans in
[query-plans.txt](../evidence/assessment-03-media-database/query-plans.txt). No load test was run
and no throughput claim is made.
