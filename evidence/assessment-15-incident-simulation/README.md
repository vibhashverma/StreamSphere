# Assessment 15: Streaming incident simulation

**Status: Completed and verified**

## Objective (handbook)

Investigate failed transcoding, playback interruption, entitlement mismatch, high CDN/API latency and media storage outage.

## What was built

- Five reproducible incidents in [incidents.test.ts](../../apps/api/tests/incidents.test.ts)
- Root cause reports: [docs/incidents.md](../../docs/incidents.md)
- One real player defect found and fixed: 115.1 s to 1.1 s before the viewer is told

## Setup and usage

`$env:INCIDENT_EVIDENCE="evidence/assessment-15-incident-simulation/logs"; npm run test -w apps/api -- tests/incidents.test.ts`

Design decisions: [docs/incidents.md](../../docs/incidents.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Recovery in every incident |
| Invalid input | Invalid source file |
| Authorization / boundary | Entitlement removal |
| Failure path | Storage outage and hung API |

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

- Faults are injected locally; latency numbers are illustrative laptop measurements.

## Evidence inventory

- [logs/incident-1-failed-transcoding.log](logs/incident-1-failed-transcoding.log)
- [logs/incident-2-playback-interruption.log](logs/incident-2-playback-interruption.log)
- [logs/incident-2-player-defect-before-after.log](logs/incident-2-player-defect-before-after.log)
- [logs/incident-3-entitlement-mismatch.log](logs/incident-3-entitlement-mismatch.log)
- [logs/incident-4-hung-api.log](logs/incident-4-hung-api.log)
- [logs/incident-4-latency.log](logs/incident-4-latency.log)
- [logs/incident-5-storage-outage.log](logs/incident-5-storage-outage.log)
- [rca-report.md](rca-report.md)
- [screenshots/job-dead-letter-attempts.png](screenshots/job-dead-letter-attempts.png)
- [screenshots/segment-failure.png](screenshots/segment-failure.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
