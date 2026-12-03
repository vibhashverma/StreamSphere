# Assessment 11: Streaming CI/CD

**Status: Implemented but not fully verified**

## Objective (handbook)

Automate API/UI/Python tests, media pipeline tests, security scans, Docker builds and staging deployment.

## What was built

- [ci.yml](../../.github/workflows/ci.yml): static, test, e2e, security, images
- [deploy.yml](../../.github/workflows/deploy.yml): staging with smoke test, approval-gated production

## Setup and usage

Push to GitHub and configure environments and secrets (docs/governance.md).

Design decisions: [docs/governance.md](../../docs/governance.md), [docs/testing.md](../../docs/testing.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Local equivalents of test jobs passed |
| Invalid input | Not executed on GitHub |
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

- **The workflows never ran.** ci-pipeline-result.png does not exist.
- Gitleaks, Trivy, image builds and staging deployment were not executed anywhere.

## Evidence inventory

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
