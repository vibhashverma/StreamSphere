# Integrations

| Integration | Implementation | Status | Timeout and retry | Duplicate / order safety | Outage behaviour |
|---|---|---|---|---|---|
| Object storage | filesystem adapter (default); S3 adapters in Node and Python | filesystem **verified**; S3 **not run against any server** | per operation | content checksums, atomic promote | 503 with `Retry-After`; jobs retried; readiness fails |
| CDN | `apps/edge` | **mock** | 2 s introspection timeout | — | fails closed |
| Transcoding | local FFmpeg; `TRANSCODER=mock` | real FFmpeg verified | per process timeout, job backoff | leases and fencing | job retried or dead-lettered |
| Payments | sandbox that calls the API's signed webhook over HTTP | **mock; no money, no card data** | 4 s, 3 attempts | event id de-duplication, sequence numbers; access-removing events apply even if late | 502, safe to retry |
| E-mail | database outbox → `.eml` files | **mock; nothing is sent** | backoff, dead after 5 | unique dedupe key | stays in outbox |
| Recommendations | HTTP service | verified | 1.5 s, 2 attempts | read-only | cache, then popularity fallback |
| Cache / rate limits | Redis adapter or in-process | in-process **verified**; Redis **not run against a server** | 2 s connect | PostgreSQL stays authoritative | falls back to process memory |

## Webhook format

Header `x-sandbox-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`, accepted within
300 seconds, compared in constant time.

## Configuration

All settings come from environment variables; see `.env.example`. Mock status is also reported by
`GET /api/v1/admin/overview`.
