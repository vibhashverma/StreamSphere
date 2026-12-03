# Assessment 09: Docker media infrastructure

**Status: Implemented but not fully verified**

## Objective (handbook)

Containerise UI, API, processing workers, analytics, PostgreSQL, Redis and media tooling with appropriate storage mounts.

## What was built

- Dockerfiles: [docker/](../../docker) (non-root)
- [docker-compose.yml](../../docker-compose.yml), staging and production overrides: health checks, volumes, resource limits
- Documented local workflow without Docker (the one actually used)

## Setup and usage

docs/docker.md (requires Docker, which this machine does not have)

Design decisions: [docs/docker.md](../../docs/docker.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Not executed |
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

- **No image was built and no container was run.** Only YAML structure was checked.
- docker-health-check.png was not produced because it would require a running container.
- Redis was never run.

## Evidence inventory

- [compose-yaml-check.txt](compose-yaml-check.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
