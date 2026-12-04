# Assessment 09: Docker media infrastructure

**Status: Completed and verified**

## Objective (handbook)

Containerise UI, API, processing workers, analytics, PostgreSQL, Redis and media tooling with appropriate storage mounts.

## What was built

- Dockerfiles: [docker/](../../docker) (non-root)
- [docker-compose.yml](../../docker-compose.yml), staging and production overrides: health checks, volumes, resource limits
- Single-container demo image: [render.Dockerfile](../../docker/render.Dockerfile)

## Setup and usage

docs/docker.md. The build machine has no Docker; containers were built and run in GitHub Actions.

Design decisions: [docs/docker.md](../../docs/docker.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Compose stack healthy, seeded, smoke test passed (CI) |
| Invalid input | Not tested in containers |
| Authorization / boundary | Smoke test: anonymous and wrong-device calls refused |
| Failure path | Not tested in containers |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [x] Runs and can be demonstrated from the documented setup
- [x] Behaviour enforced by the backend/service
- [x] Verified outside the build machine: job `containers`: Compose build, start, health wait, seed and smoke test; all images built and scanned
- [x] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- Verified on GitHub's runners only; Docker was never run on the build machine.
- docker-health-check.png was not produced; the CI run page is the record.
- The job does not assert that the API used Redis rather than its in-process fallback.

## Evidence inventory

- [compose-yaml-check.txt](compose-yaml-check.txt)
- [github-actions-run.txt](github-actions-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
