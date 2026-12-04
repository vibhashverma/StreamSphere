# Assessment 03: Media database

**Status: Completed and verified**

## Objective (handbook)

Model content, assets, renditions, processing jobs, subscriptions, entitlements, devices, playback sessions and viewing progress.

## What was built

- Plain SQL migrations with checksums: [database/migrations](../../database/migrations) (37 application tables)
- Constraints, partial unique indexes and triggers; `SELECT ... FOR UPDATE` and leases for concurrency
- Entitlement derivation and transaction boundaries documented in [docs/database.md](../../docs/database.md)

## Setup and usage

`npm run db:start && npm run db:migrate && npm run db:seed`

Design decisions: [docs/database.md](../../docs/database.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Upload to published rows; progress sync |
| Invalid input | Corrupt chunk, checksum mismatch, invalid progress |
| Authorization / boundary | Parallel starts, stale lease holder |
| Failure path | Missing outputs refuse publication |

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

- Query plans are from a small synthetic data set.
- Query layer is node-postgres with raw SQL instead of an ORM (justified in DECISIONS.md).

## Evidence inventory

- [diagrams/er-content-media.png](diagrams/er-content-media.png)
- [diagrams/er-full.mmd](diagrams/er-full.mmd)
- [diagrams/er-full.png](diagrams/er-full.png)
- [diagrams/er-identity-billing.png](diagrams/er-identity-billing.png)
- [diagrams/er-playback.png](diagrams/er-playback.png)
- [diagrams/job-states.png](diagrams/job-states.png)
- [diagrams/subscription-states.png](diagrams/subscription-states.png)
- [full-api-run-with-coverage.txt](full-api-run-with-coverage.txt)
- [indexes.sql](indexes.sql)
- [query-plans.txt](query-plans.txt)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
