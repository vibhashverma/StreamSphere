# Assessment 02: Streaming backend APIs

**Status: Completed and verified**

## Objective (handbook)

Catalog, metadata, media asset, upload, processing status, playback authorization, subscription, playlist and watch-history APIs.

## What was built

- Modular Express API: [apps/api/src/modules](../../apps/api/src/modules)
- Zod-validated route definitions, one error format with request ids, pagination, `/api/v1` versioning
- RBAC plus resource ownership checks on the server

## Setup and usage

`npm run db:migrate && npm run db:seed && npm run stack`; Swagger at http://127.0.0.1:4600/api/v1/docs/

Design decisions: [docs/api.md](../../docs/api.md), [docs/architecture.md](../../docs/architecture.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Auth, catalog, playlists, administration |
| Invalid input | Validation errors, weak input, stale metadata version |
| Authorization / boundary | Role boundaries, other users' playlists, support role limits |
| Failure path | Recommendation service and e-mail outages |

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

- Single API instance (in-process cache and rate limiter).

## Evidence inventory

- [api-examples/error-forbidden-example.json](api-examples/error-forbidden-example.json)
- [api-examples/error-validation-example.json](api-examples/error-validation-example.json)
- [api-examples/playback-authorize-api-example.json](api-examples/playback-authorize-api-example.json)
- [api-examples/progress-update-example.json](api-examples/progress-update-example.json)
- [full-api-run-with-coverage.txt](full-api-run-with-coverage.txt)
- [postman_collection.json](postman_collection.json)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
