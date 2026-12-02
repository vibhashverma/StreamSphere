# Database

PostgreSQL, 37 application tables, 46 foreign keys. Migrations are plain SQL in
`database/migrations`, applied in order, each in a transaction, checksummed; editing an applied
migration is an error.

## ER diagrams

Compact views (keys and status columns) are generated from the live catalogue by
`node scripts/docs-generate.mjs`; [er-full.png](diagrams/er-full.png) shows every column.

![Identity and billing](diagrams/er-identity-billing.png)

![Content and media](diagrams/er-content-media.png)

![Playback](diagrams/er-playback.png)

## Query layer: why no ORM

Correctness here depends on `SELECT ... FOR UPDATE`, `SKIP LOCKED`, partial unique indexes,
conditional upserts and triggers. Writing SQL with parameterised `pg` queries keeps those visible
and reviewable. The cost is more hand-written SQL and no generated types for rows.

## Constraints that protect invariants

| Invariant | Mechanism |
|---|---|
| One processing job per asset and profile version | unique index `one_job_per_profile` |
| A running job has a lease, others do not | check constraint |
| One active asset per title | partial unique index `one_active_asset` |
| One live subscription per user | partial unique index `one_live_subscription` |
| One entitlement per subscription | unique `entitlements.subscription_id` |
| A webhook event is applied once | primary key `payment_webhook_events.event_id` |
| Notifications and e-mails are not duplicated | unique `dedupe_key` |
| Audit log cannot be rewritten | trigger `audit_append_only` |
| Subscription events cannot be edited | trigger `subscription_events_append_only` |
| No publication without renditions and a window | trigger `titles_publish_guard` |
| Money has no rounding error | integer minor units |

## Transactions and concurrency

| Operation | Control | Test |
|---|---|---|
| Authorise playback | lock user row, count devices and live sessions, insert | 3 rounds of 6 parallel starts never exceed 2 streams |
| Claim a job | `FOR UPDATE SKIP LOCKED` plus lease token | 5 parallel workers, one wins |
| Complete a job | re-check lease token inside the transaction | stale lease rejected, repeated call has no effect |
| Complete an upload | row lock and unique job index | 3 parallel completions create one job |
| Apply a payment event | lock subscription row, event id, sequence number | concurrent duplicates apply once |
| Save progress | conditional upsert (newer session, then higher sequence) | parallel out-of-order writes |
| Edit metadata | optimistic `baseVersion` | stale edit gets a conflict |
| Retry-safe POSTs | `Idempotency-Key` with request fingerprint | replay returns the first result |

## Migrations and seed

```powershell
npm run db:migrate
npm run db:seed      # needs the running stack; skips if demo data exists
```

## Backup and restore

`node scripts/backup.mjs backup <dir>` then `node scripts/backup.mjs verify <dir>` restores into a
scratch database and compares row counts, media checksums and asset completeness. Captured run:
[backup-restore-verification.txt](../evidence/assessment-14-deployment/backup-restore-verification.txt).
