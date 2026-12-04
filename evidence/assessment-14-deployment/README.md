# Assessment 14: Streaming deployment

**Status: Partially completed**

## Objective (handbook)

Deploy with HTTPS, object storage, CDN configuration, secret management, monitoring, backups and resource limits for processing workers.

## What was built

- **Live demo over HTTPS: https://streamsphere-demo.onrender.com** (free single-container service, [render.yaml](../../render.yaml), [guide](../../docs/deploy-render.md))
- Staging preparation: Compose, [Caddyfile](../../deploy/Caddyfile), cache rules, private database, worker limits
- Backup and restore verification: [scripts/backup.mjs](../../scripts/backup.mjs); checks: [smoke.mjs](../../scripts/smoke.mjs), [live-check.mjs](../../scripts/live-check.mjs)

## Setup and usage

docs/deploy-render.md (demo), docs/deployment.md (staging).

Design decisions: [docs/deploy-render.md](../../docs/deploy-render.md), [docs/deployment.md](../../docs/deployment.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Register, mock payment, playback over HTTPS |
| Invalid input | Not tested on the live site |
| Authorization / boundary | No subscription, no device key, ended subscription: all refused |
| Failure path | Exposed internal endpoints found, fixed and rechecked |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [ ] Runs and can be demonstrated from the documented setup
- [ ] Behaviour enforced by the backend/service
- [x] Verified outside the build machine: live checks in [live-check-render.txt](live-check-render.txt), 14 of 14 on the redeployed demo
- [ ] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- **This is a demo, not a staging environment**: one free container; database and media reset on restart or deploy.
- No object storage, CDN, monitoring system, off-host backups or custom domain on the deployment.
- Backup and restore were verified locally only.
- Demo subscriptions lapse about 30 days after an image build.

## Evidence inventory

- [backup-restore-verification.txt](backup-restore-verification.txt)
- [live-check-render.txt](live-check-render.txt)
- [smoke-test-local.txt](smoke-test-local.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
