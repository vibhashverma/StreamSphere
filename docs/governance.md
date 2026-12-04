# Git workflow and CI/CD

## Branching and review

Trunk-based: short branches into `main`, merged by pull request.

Recommended protection for `main` (**not yet enabled**):
require a pull request with one approval and Code Owner review · require the `static`, `test`,
`e2e`, `security` and `images` checks · require branches to be up to date · block force pushes and
deletion · require resolved conversations.

`.github/CODEOWNERS` assigns playback, signing, entitlement, payment, auth and storage code to a
security owner (placeholder team names). The pull request template carries a security checklist.

## Versioning

| Thing | Rule |
|---|---|
| Database schema | new numbered migration; applied ones are immutable (checksum) |
| Metadata | every edit is a new row in `metadata_versions` |
| Processing profile | new version in `ladder.json`; jobs and outputs record it |
| API | `/api/v1`; breaking changes need a new prefix |
| Releases | tag `vX.Y.Z`, notes in `CHANGELOG.md` |

## Commits

Conventional prefixes (`feat`, `fix`, `test`, `ci`, `docs`, `build`, `ops`). The history was
created while the project was built in a short AI-assisted session, so its timestamps do not show
a long development period.

## Media security review points

New media routes go through the edge · no public bucket or long-lived URL · token claims and
lifetime unchanged or justified · logs carry no URLs · test media is generated, never copyrighted.

## Pipeline (`.github/workflows`)

| Job | Content |
|---|---|
| static | ESLint, Prettier, TypeScript, Ruff |
| test | API, capstone, incidents, edge, web, Python with real FFmpeg, coverage, mutation check |
| e2e | build, start stack, seed, smoke test, Playwright |
| security | npm audit, pip-audit, Gitleaks, Trivy filesystem and configuration |
| images | build all images, Trivy image scan |
| containers | build and start the Compose stack, seed, smoke test |
| render-demo | build the single-container demo, run it with 512 MB, smoke test |
| deploy | staging with smoke test, then production behind environment approval |

The `ci` workflow [passed on GitHub](https://github.com/vibhashverma/StreamSphere/actions/runs/47292661679). The `deploy` workflow has **never deployed**: no
staging host is configured.

## Still to do

Replace `@OWNER/...` in CODEOWNERS, enable branch protection, and create the `staging` and
`production` environments (production with a required reviewer).
