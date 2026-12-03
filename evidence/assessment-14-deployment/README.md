# Assessment 14: Streaming deployment

**Status: Partially completed**

## Objective (handbook)

Deploy with HTTPS, object storage, CDN configuration, secret management, monitoring, backups and resource limits for processing workers.

## What was built

- Preparation only: production Compose, [Caddyfile](../../deploy/Caddyfile), cache rules, private database, worker limits
- Health, readiness and metrics endpoints
- Backup and restore verification: [scripts/backup.mjs](../../scripts/backup.mjs), smoke test: [scripts/smoke.mjs](../../scripts/smoke.mjs)

## Setup and usage

docs/deployment.md lists the steps once a host, domain and secrets exist.

Design decisions: [docs/deployment.md](../../docs/deployment.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Local backup/restore PASSED; local smoke test 9/9 |
| Invalid input | Not executed |
| Authorization / boundary | Not executed |
| Failure path | Not executed |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [ ] Runs and can be demonstrated from the documented setup
- [ ] Behaviour enforced by the backend/service
- [ ] No automated test of the assessed capability could be executed (see limitations)
- [ ] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [ ] Committed to a GitHub repository (local Git only; no remote)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- **Nothing is deployed.** No host, domain, HTTPS certificate, live URL, object storage, CDN or monitoring system.
- Blocked on resources that need the learner's accounts and possibly payment.

## Evidence inventory

- [backup-restore-verification.txt](backup-restore-verification.txt)
- [smoke-test-local.txt](smoke-test-local.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
