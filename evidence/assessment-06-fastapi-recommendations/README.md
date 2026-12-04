# Assessment 06: FastAPI recommendations

**Status: Completed and verified**

## Objective (handbook)

Personalised content ranking and viewing analytics from synthetic watch history, with safe fallback for new users.

## What was built

- FastAPI service: [apps/recommendations](../../apps/recommendations)
- Transparent weighted rules with reasons, cold start, pseudonymised analytics, service authentication, `/health` and `/ready`
- The Express API falls back to popularity ranking when the service is unavailable

## Setup and usage

Started by `npm run stack` on port 8600

Design decisions: [docs/recommendations.md](../../docs/recommendations.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Ranking with history |
| Invalid input | Malformed payloads |
| Authorization / boundary | Missing service credential |
| Failure path | Service down: API fallback (API tests) |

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

- Rule-based scoring, not machine learning; weights were not tuned against real users.

## Evidence inventory

- [api-examples/recommendations-example.json](api-examples/recommendations-example.json)
- [benchmarks.txt](benchmarks.txt)
- [samples/analytics-request.json](samples/analytics-request.json)
- [samples/recommendations-request.json](samples/recommendations-request.json)
- [screenshots/analytics.png](screenshots/analytics.png)
- [screenshots/home-new-user.png](screenshots/home-new-user.png)
- [screenshots/home-recommendations.png](screenshots/home-recommendations.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
