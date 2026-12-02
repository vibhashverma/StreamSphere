# API

- Specification: [api/openapi.json](api/openapi.json), generated from the same route definitions
  that serve requests (`npm run openapi`). A test fails if a route is undocumented or the file is
  stale.
- Swagger UI: `/api/v1/docs` on the running API.
- Postman: [api/postman_collection.json](api/postman_collection.json). Set the `baseUrl` and token
  variables; the collection contains no credentials.

## Conventions

| Topic | Rule |
|---|---|
| Versioning | prefix `/api/v1` |
| Auth | `Authorization: Bearer <access token>` |
| Idempotency | `Idempotency-Key` (8–100 characters) on retry-sensitive writes; a reused key with a different body is 422 |
| Pagination | `limit`, `offset`; response `{ data, page }` |
| Request id | `x-request-id` accepted or generated, echoed in errors and logs |
| Errors | `{ error: { code, message, details?, requestId } }` |

## Common error codes

| Status | Codes |
|---|---|
| 400 | `validation_failed` |
| 401 | `unauthenticated`, `invalid_signature` |
| 403 | `forbidden`, `step_up_required`, `subscription_required`, `subscription_expired`, `plan_upgrade_required`, `outside_availability_window`, `session_revoked`, `session_ended`, `wrong_device` |
| 404 | `not_found`, `title_unavailable` |
| 409 | `stream_limit`, `device_limit`, `processing_not_ready`, `publish_blocked`, `lease_lost`, `invalid_state_transition`, `upload_incomplete`, `subscription_exists`, `request_in_progress` |
| 422 | `idempotency_key_reused`, `checksum_mismatch`, `outputs_missing` |
| 429 | `rate_limited` (with `Retry-After`) |
| 502/503 | `payment_provider_error`, `storage_unavailable`, `dependency_unavailable` |

Edge refusals use `token_invalid`, `token_expired`, `token_scope`, `device_mismatch`,
`session_inactive`, `authorization_unavailable` and `storage_unavailable`.

## State transitions

See the diagrams in [architecture.md](architecture.md#state-machines). Invalid transitions return
`invalid_state_transition`.

## Examples (captured from the local stack, tokens replaced by dummies)

| Example | File |
|---|---|
| Authorise playback | [playback-authorize-api-example.json](examples/playback-authorize-api-example.json) |
| Save progress | [progress-update-example.json](examples/progress-update-example.json) |
| Lapsed subscription | [error-subscription-expired-example.json](examples/error-subscription-expired-example.json) |
| Ended session | [error-session-ended-example.json](examples/error-session-ended-example.json) |
| Validation error | [error-validation-example.json](examples/error-validation-example.json) |
| Missing permission | [error-forbidden-example.json](examples/error-forbidden-example.json) |
| Recommendations | [recommendations-example.json](examples/recommendations-example.json) |

## Playback walk-through

1. `POST /auth/login` → access token and, once, a device key.
2. `GET /catalog/titles/{slug}` → title and `access` decision.
3. `POST /playback/authorize` `{ "titleId": … }` with `Idempotency-Key` → session, `manifestUrl`.
4. `GET {manifestUrl}` with `X-Device-Key`.
5. `POST /playback/sessions/{id}/heartbeat` → new token, or refusal.
6. `PUT /playback/sessions/{id}/progress` `{ "positionMs": 12000, "seq": 1 }`.
7. `DELETE /playback/sessions/{id}`.
