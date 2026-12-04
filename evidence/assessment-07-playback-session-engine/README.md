# Assessment 07: Playback session engine

**Status: Completed and verified**

## Objective (handbook)

Playback authorization, progress synchronisation, concurrent device limits, session expiry and subscription-state validation.

## What was built

- [apps/api/src/modules/playback](../../apps/api/src/modules/playback) with a per-user row lock for limits
- Idempotent authorization, 10 s heartbeats, 45 s session timeout
- Ordered progress writes: stale and out-of-order updates are ignored

## Setup and usage

`npm run stack`; sign in as viewer@streamsphere.test

Design decisions: [docs/architecture.md](../../docs/architecture.md), [docs/api.md](../../docs/api.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Resume across devices |
| Invalid input | Invalid progress input |
| Authorization / boundary | Stream and device limits under parallel requests |
| Failure path | Grace and expiry transitions |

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

- Two devices are simulated with separate browser device identities on one machine.

## Evidence inventory

- [api-examples/error-session-ended-example.json](api-examples/error-session-ended-example.json)
- [api-examples/playback-authorize-api-example.json](api-examples/playback-authorize-api-example.json)
- [api-examples/progress-update-example.json](api-examples/progress-update-example.json)
- [device-limit-concurrency-tests.txt](device-limit-concurrency-tests.txt)
- [diagrams/playback-sequence.png](diagrams/playback-sequence.png)
- [screenshots/device-limit.png](screenshots/device-limit.png)
- [screenshots/player-playback.png](screenshots/player-playback.png)
- [screenshots/progress-sync-resume.png](screenshots/progress-sync-resume.png)
- [screenshots/second-device-continue-watching.png](screenshots/second-device-continue-watching.png)
- [screenshots/stream-limit.png](screenshots/stream-limit.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
