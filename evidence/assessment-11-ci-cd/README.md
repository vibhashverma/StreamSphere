# Assessment 11: Streaming CI/CD

**Status: Implemented but not fully verified**

## Objective (handbook)

Automate API/UI/Python tests, media pipeline tests, security scans, Docker builds and staging deployment.

## What was built

- [ci.yml](../../.github/workflows/ci.yml): static, test, e2e, security, images, containers, render-demo
- [deploy.yml](../../.github/workflows/deploy.yml): staging with smoke test, approval-gated production

## Setup and usage

CI runs on every push to `main`. Deployment needs environments and secrets (docs/governance.md).

Design decisions: [docs/governance.md](../../docs/governance.md), [docs/testing.md](../../docs/testing.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | All CI jobs passed on GitHub |
| Invalid input | Earlier runs failed on real findings, which were fixed |
| Authorization / boundary | Secret, dependency, filesystem and image scans |
| Failure path | Deployment workflow never ran |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [ ] Runs and can be demonstrated from the documented setup
- [ ] Behaviour enforced by the backend/service
- [x] Verified outside the build machine: [all CI jobs passed](https://github.com/vibhashverma/StreamSphere/actions/runs/47292661679)
- [ ] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- **The staging and production deployment workflow never ran** (no staging host). The Render demo is deployed manually from its dashboard.
- ci-pipeline-result.png was not captured; the run page and github-actions-run.txt are the record.

## Evidence inventory

- [github-actions-run.txt](github-actions-run.txt)
- [local-equivalents/api-tests-coverage.txt](local-equivalents/api-tests-coverage.txt)
- [local-equivalents/e2e-tests.txt](local-equivalents/e2e-tests.txt)
- [local-equivalents/edge-tests.txt](local-equivalents/edge-tests.txt)
- [local-equivalents/lint-typecheck.txt](local-equivalents/lint-typecheck.txt)
- [local-equivalents/npm-audit.txt](local-equivalents/npm-audit.txt)
- [local-equivalents/pip-audit.txt](local-equivalents/pip-audit.txt)
- [local-equivalents/python-tests-coverage.txt](local-equivalents/python-tests-coverage.txt)
- [local-equivalents/web-component-tests.txt](local-equivalents/web-component-tests.txt)
- [workflow-yaml-check.txt](workflow-yaml-check.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
