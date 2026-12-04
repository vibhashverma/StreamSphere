# Assessment 12: Streaming testing

**Status: Completed and verified**

## Objective (handbook)

Test expired subscription, token replay, concurrent devices, failed upload, duplicate processing job, progress sync and content permissions.

## What was built

- Vitest + Supertest against real PostgreSQL, React Testing Library, pytest, Playwright in Chrome
- Mutation check: [scripts/mutation-check.mjs](../../scripts/mutation-check.mjs)

## Setup and usage

`npm test`, `npm run test:py`, `npm run e2e -w apps/web` (stack running and seeded)

Design decisions: [docs/testing.md](../../docs/testing.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | See required-scenario map below |
| Invalid input | Invalid input across suites |
| Authorization / boundary | Permission tests |
| Failure path | Failed upload, crashed worker, outages |

## Required scenarios

| Scenario | Test |
|---|---|
| Expired subscription | capstone "refuses a copied URL once the subscription has lapsed" |
| Token replay | capstone "replaying old links", "tampering and sharing" |
| Concurrent devices | playback "never lets parallel starts exceed the plan limit" |
| Failed upload | media "fails an upload whose content does not match the declared checksum" |
| Duplicate processing job | media "does not create a second job for the same asset and profile" |
| Progress sync | playback "ignores stale and out-of-order updates, including parallel ones" |
| Content permissions | capstone "keeps admin, editor and media operations away from viewers" |


## Checklist

- [x] Implementation in the repository with clear module boundaries
- [x] Runs and can be demonstrated from the documented setup
- [x] Behaviour enforced by the backend/service
- [x] Captured test runs included (copies of the full runs)
- [x] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- No load, soak, cross-browser or accessibility-tool testing.
- API line coverage is about 74% including uncovered process entry points; Python about 81%.

## Evidence inventory

- [api-tests-coverage.txt](api-tests-coverage.txt)
- [device-limit-concurrency-tests.txt](device-limit-concurrency-tests.txt)
- [duplicate-job-tests.txt](duplicate-job-tests.txt)
- [e2e-tests.txt](e2e-tests.txt)
- [edge-tests.txt](edge-tests.txt)
- [lint-typecheck.txt](lint-typecheck.txt)
- [mutation-check-results.txt](mutation-check-results.txt)
- [python-tests-coverage.txt](python-tests-coverage.txt)
- [token-replay-tests.txt](token-replay-tests.txt)
- [web-component-tests.txt](web-component-tests.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
