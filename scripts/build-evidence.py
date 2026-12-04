"""Builds evidence/assessment-01..15 and evidence/capstone: runs each assessment's tests, copies real
artefacts produced by this project, and writes a README with checklist and inventory.

    .venv/Scripts/python scripts/build-evidence.py            # run tests and write folders
    .venv/Scripts/python scripts/build-evidence.py --no-run   # rewrite READMEs and copies only
"""
# The assessment table below is prose; long lines keep each entry easy to compare with the handbook.
# ruff: noqa: E501
import datetime
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EV = ROOT / "evidence"
NPM = shutil.which("npm") or "npm"
RUN = "--no-run" not in sys.argv

DONE = "Completed and verified"
PART = "Partially completed"
UNVER = "Implemented but not fully verified"
MOCK = "Mocked"


def api(*args):
    return [NPM, "run", "test", "-w", "apps/api", "--", *args, "--reporter=verbose"]


def ws(name):
    return [NPM, "run", "test", "-w", name, "--", "--reporter=verbose"]


def py(path):
    return [sys.executable, "-m", "pytest", path, "-v", "-p", "no:cacheprovider"]


S = "evidence/screenshots/"
T = "evidence/test-runs/"
E = "docs/examples/"
D = "docs/diagrams/"


def shots(*names):
    return [(S + n + ".png", "screenshots/" + n + ".png") for n in names]


def copy(prefix, folder, *names):
    return [(prefix + n, folder + "/" + n) for n in names]


A = [
    dict(n=1, slug="streaming-frontend", title="Streaming frontend", status=DONE,
         objective="Content discovery, category/search pages, detail screens, player integration, watch progress, playlists, account and content admin screens.",
         built=["Next.js App Router interface: [apps/web/app](../../apps/web/app), [features](../../apps/web/features), [components](../../apps/web/components)",
                "TanStack Query for server state, typed API client in [services/api.ts](../../apps/web/services/api.ts), hls.js player",
                "Loading, empty and error states; labelled form controls; role-aware navigation (the API enforces the permissions)"],
         setup="README.md, then `npm run stack` and open http://127.0.0.1:3600", docs=["docs/development.md", "docs/architecture.md"],
         tests=[ws("apps/web")], copies=shots("login-validation", "home-new-user", "home-recommendations", "browse", "search-results", "category-page", "title-detail-entitled", "not-entitled-detail", "player-playback", "player-resumed", "watch-history", "playlists", "account-devices", "content-studio", "publish-blocked", "title-published", "segment-failure")
         + [(S + "not-entitled-detail.png", "screenshots/not-entitled-error.png"), (T + "e2e-tests.txt", "e2e-tests.txt")],
         cases=("Browse, sign in and play (e2e); component rendering", "Login and upload form validation", "Not-entitled and viewer-blocked-from-admin screens", "Segment failure mid-stream shows a recoverable error"),
         limits=["Only Google Chrome was tested; no other browsers or assistive technology.", "Styling is Tailwind CSS; test media has no captions."]),
    dict(n=2, slug="streaming-backend-apis", title="Streaming backend APIs", status=DONE,
         objective="Catalog, metadata, media asset, upload, processing status, playback authorization, subscription, playlist and watch-history APIs.",
         built=["Modular Express API: [apps/api/src/modules](../../apps/api/src/modules)", "Zod-validated route definitions, one error format with request ids, pagination, `/api/v1` versioning", "RBAC plus resource ownership checks on the server"],
         setup="`npm run db:migrate && npm run db:seed && npm run stack`; Swagger at http://127.0.0.1:4600/api/v1/docs/", docs=["docs/api.md", "docs/architecture.md"],
         tests=[api("tests/api.test.ts", "tests/admin.test.ts")],
         copies=copy(E, "api-examples", "playback-authorize-api-example.json", "progress-update-example.json", "error-validation-example.json", "error-forbidden-example.json") + [(T + "api-tests-coverage.txt", "full-api-run-with-coverage.txt"), ("docs/api/postman_collection.json", "postman_collection.json")],
         cases=("Auth, catalog, playlists, administration", "Validation errors, weak input, stale metadata version", "Role boundaries, other users' playlists, support role limits", "Recommendation service and e-mail outages"),
         limits=["Single API instance (in-process cache and rate limiter)."]),
    dict(n=3, slug="media-database", title="Media database", status=DONE,
         objective="Model content, assets, renditions, processing jobs, subscriptions, entitlements, devices, playback sessions and viewing progress.",
         built=["Plain SQL migrations with checksums: [database/migrations](../../database/migrations) (37 application tables)", "Constraints, partial unique indexes and triggers; `SELECT ... FOR UPDATE` and leases for concurrency", "Entitlement derivation and transaction boundaries documented in [docs/database.md](../../docs/database.md)"],
         setup="`npm run db:start && npm run db:migrate && npm run db:seed`", docs=["docs/database.md"],
         tests=[api("tests/media.test.ts", "tests/playback.test.ts")],
         copies=copy(D, "diagrams", "er-full.png", "er-identity-billing.png", "er-content-media.png", "er-playback.png", "subscription-states.png", "job-states.png", "er-full.mmd") + [(E + "indexes.sql", "indexes.sql"), (T + "api-tests-coverage.txt", "full-api-run-with-coverage.txt")],
         cases=("Upload to published rows; progress sync", "Corrupt chunk, checksum mismatch, invalid progress", "Parallel starts, stale lease holder", "Missing outputs refuse publication"),
         limits=["Query plans are from a small synthetic data set.", "Query layer is node-postgres with raw SQL instead of an ORM (justified in DECISIONS.md)."]),
    dict(n=4, slug="streaming-security", title="Streaming security", status=DONE,
         objective="Subscription entitlement checks, short-lived signed playback URLs/tokens, device/session policies and protected admin operations.",
         built=["HMAC playback tokens bound to session, asset and device, 120 s lifetime, key rotation: [packages/shared/src/playbackToken.ts](../../packages/shared/src/playbackToken.ts)", "Edge verifier that asks the API whether the session is still entitled and fails closed: [apps/edge/src](../../apps/edge/src)", "Device and stream limits, rate limits, step-up for destructive admin operations, append-only audit"],
         setup="Keys are generated into `.env` by `node scripts/init-env.mjs`; never committed.", docs=["docs/security.md"],
         tests=[api("tests/capstone.test.ts"), ws("apps/edge")],
         copies=[("evidence/capstone/token-replay-tests.txt", "token-replay-tests.txt"), ("evidence/capstone/mutation-check-results.txt", "mutation-check-results.txt"), (E + "playback-authorize-api-example.json", "api-examples/playback-authorize-api-example.json"), (E + "error-subscription-expired-example.json", "api-examples/error-subscription-expired-example.json"), (T + "npm-audit.txt", "npm-audit.txt"), (T + "pip-audit.txt", "pip-audit.txt")] + shots("expired-mid-playback", "stream-limit", "device-limit", "viewer-blocked-from-admin", "admin-protected-change", "admin-audit-log"),
         cases=("Authorised device plays", "Changed signature, expiry, asset, path", "Other device or user, roles, step-up", "Key rotation, replayed webhooks, edge fail-closed"),
         limits=["Signed URLs are access control, not DRM; segments are not encrypted.", "Revocation reaches the edge within about 1 second.", "HTTPS was exercised only on the free demo; the staging proxy configuration never ran.", "No external penetration test."]),
    dict(n=5, slug="python-media-processing", title="Python media processing", status=DONE,
         objective="Metadata extraction, thumbnail generation, file validation and media job orchestration using test assets and a documented transcoding tool or mock.",
         built=["Python worker: [apps/media-worker](../../apps/media-worker) with real FFmpeg (from imageio-ffmpeg)", "Content validation and full decode, HLS ladder, thumbnails, leases, backoff, dead-letter, cancel, atomic promotion", "Versioned processing profiles: [ladder.json](../../apps/media-worker/profiles/ladder.json)"],
         setup="`python -m venv .venv`, install `requirements-dev.txt`, `node scripts/py.mjs media/generate.py` for synthetic clips", docs=["docs/media-processing.md"],
         tests=[py("apps/media-worker/tests")],
         copies=[(T + "benchmarks.txt", "benchmarks.txt"), (T + "python-tests-coverage.txt", "python-tests-coverage.txt"), ("evidence/capstone/duplicate-job-tests.txt", "duplicate-job-tests.txt")] + shots("processing-job-dashboard", "processing-job-detail", "asset-renditions-thumbnails", "upload-validation-error", "upload-fake-mp4-failed", "job-dead-letter-attempts", "job-retry-succeeded"),
         cases=("Real clip to renditions and thumbnails", "Fake MP4, truncated file", "Lost lease, cancel", "Missing source retried then dead-lettered"),
         limits=["System ffprobe was not available; probing parses FFmpeg output (the ffprobe path is unexercised).", "Short synthetic clips only; benchmark numbers are from one laptop."]),
    dict(n=6, slug="fastapi-recommendations", title="FastAPI recommendations", status=DONE,
         objective="Personalised content ranking and viewing analytics from synthetic watch history, with safe fallback for new users.",
         built=["FastAPI service: [apps/recommendations](../../apps/recommendations)", "Transparent weighted rules with reasons, cold start, pseudonymised analytics, service authentication, `/health` and `/ready`", "The Express API falls back to popularity ranking when the service is unavailable"],
         setup="Started by `npm run stack` on port 8600", docs=["docs/recommendations.md"],
         tests=[py("apps/recommendations/tests")],
         copies=copy("apps/recommendations/samples/", "samples", *[p.name for p in sorted((ROOT / "apps/recommendations/samples").glob("*"))]) + [(E + "recommendations-example.json", "api-examples/recommendations-example.json"), (T + "benchmarks.txt", "benchmarks.txt")] + shots("home-new-user", "home-recommendations", "analytics"),
         cases=("Ranking with history", "Malformed payloads", "Missing service credential", "Service down: API fallback (API tests)"),
         limits=["Rule-based scoring, not machine learning; weights were not tuned against real users."]),
    dict(n=7, slug="playback-session-engine", title="Playback session engine", status=DONE,
         objective="Playback authorization, progress synchronisation, concurrent device limits, session expiry and subscription-state validation.",
         built=["[apps/api/src/modules/playback](../../apps/api/src/modules/playback) with a per-user row lock for limits", "Idempotent authorization, 10 s heartbeats, 45 s session timeout", "Ordered progress writes: stale and out-of-order updates are ignored"],
         setup="`npm run stack`; sign in as viewer@streamsphere.test", docs=["docs/architecture.md", "docs/api.md"],
         tests=[api("tests/playback.test.ts")],
         copies=[("evidence/capstone/device-limit-concurrency-tests.txt", "device-limit-concurrency-tests.txt"), (E + "playback-authorize-api-example.json", "api-examples/playback-authorize-api-example.json"), (E + "progress-update-example.json", "api-examples/progress-update-example.json"), (E + "error-session-ended-example.json", "api-examples/error-session-ended-example.json"), (D + "playback-sequence.png", "diagrams/playback-sequence.png")] + shots("player-playback", "progress-sync-resume", "second-device-continue-watching", "stream-limit", "device-limit"),
         cases=("Resume across devices", "Invalid progress input", "Stream and device limits under parallel requests", "Grace and expiry transitions"),
         limits=["Two devices are simulated with separate browser device identities on one machine."]),
    dict(n=8, slug="media-integrations", title="Media integrations", status=MOCK,
         objective="Integrate object storage, CDN or signed URL mock, transcoding service/mock, payment sandbox and e-mail notifications.",
         built=["Storage interface with filesystem adapter (used) and S3 adapter (written, never run)", "CDN: **mock** edge verifier", "Transcoding: real local FFmpeg, optional mock transcoder", "Payments: **mock** sandbox provider calling signed, idempotent, order-tolerant webhooks", "E-mail: **mock** file sink with outbox, retries and dead state"],
         setup="No external accounts needed.", docs=["docs/integrations.md"],
         tests=[api("tests/capstone.test.ts", "-t", "payment webhooks"), api("tests/api.test.ts", "-t", "dependencies and errors"), api("tests/incidents.test.ts", "-t", "storage outage")],
         copies=shots("payment-sandbox", "account-active-subscription"),
         cases=("Signed webhook activates once", "Bad signature, old delivery", "Cancelled subscription not revived", "Storage and e-mail outages"),
         limits=["No real payment provider, CDN, object store or mail server was contacted."]),
    dict(n=9, slug="docker", title="Docker media infrastructure", status=DONE,
         objective="Containerise UI, API, processing workers, analytics, PostgreSQL, Redis and media tooling with appropriate storage mounts.",
         built=["Dockerfiles: [docker/](../../docker) (non-root)", "[docker-compose.yml](../../docker-compose.yml), staging and production overrides: health checks, volumes, resource limits", "Single-container demo image: [render.Dockerfile](../../docker/render.Dockerfile)"],
         setup="docs/docker.md. The build machine has no Docker; containers were built and run in GitHub Actions.", docs=["docs/docker.md"],
         tests=[], copies=[(T + "github-actions-run.txt", "github-actions-run.txt")],
         ci="job `containers`: Compose build, start, health wait, seed and smoke test; all images built and scanned",
         cases=("Compose stack healthy, seeded, smoke test passed (CI)", "Not tested in containers", "Smoke test: anonymous and wrong-device calls refused", "Not tested in containers"),
         limits=["Verified on GitHub's runners only; Docker was never run on the build machine.", "docker-health-check.png was not produced; the CI run page is the record.", "The job does not assert that the API used Redis rather than its in-process fallback."]),
    dict(n=10, slug="git-workflow", title="Git media workflow", status=PART,
         objective="Version metadata schema and processing changes, use protected branches, review media security and maintain release notes.",
         built=["Public repository: https://github.com/vibhashverma/StreamSphere, conventional commits", "Numbered immutable migrations, metadata versions, processing profile versions", "[CODEOWNERS](../../.github/CODEOWNERS), [pull request template](../../.github/pull_request_template.md), [CHANGELOG.md](../../CHANGELOG.md)"],
         setup="docs/governance.md explains how to protect `main`.", docs=["docs/governance.md"],
         tests=[api("tests/api.test.ts", "-t", "versions metadata")], copies=[],
         cases=("Metadata edit creates a new version", "Stale version rejected", "Role boundary on editing", "Publishing without media blocked"),
         limits=["**Branch protection, reviews and pull requests were not exercised**; commits went straight to `main`.", "CODEOWNERS contains placeholder team names.", "Commit timestamps reflect a short AI-assisted build."]),
    dict(n=11, slug="ci-cd", title="Streaming CI/CD", status=UNVER,
         objective="Automate API/UI/Python tests, media pipeline tests, security scans, Docker builds and staging deployment.",
         built=["[ci.yml](../../.github/workflows/ci.yml): static, test, e2e, security, images, containers, render-demo", "[deploy.yml](../../.github/workflows/deploy.yml): staging with smoke test, approval-gated production"],
         setup="CI runs on every push to `main`. Deployment needs environments and secrets (docs/governance.md).", docs=["docs/governance.md", "docs/testing.md"],
         tests=[], copies=[(T + "github-actions-run.txt", "github-actions-run.txt")],
         ci="[all CI jobs passed](https://github.com/vibhashverma/StreamSphere/actions/runs/47292661679)",
         cases=("All CI jobs passed on GitHub", "Earlier runs failed on real findings, which were fixed", "Secret, dependency, filesystem and image scans", "Deployment workflow never ran"),
         limits=["**The staging and production deployment workflow never ran** (no staging host). The Render demo is deployed manually from its dashboard.", "ci-pipeline-result.png was not captured; the run page and github-actions-run.txt are the record."]),
    dict(n=12, slug="streaming-testing", title="Streaming testing", status=DONE,
         objective="Test expired subscription, token replay, concurrent devices, failed upload, duplicate processing job, progress sync and content permissions.",
         built=["Vitest + Supertest against real PostgreSQL, React Testing Library, pytest, Playwright in Chrome", "Mutation check: [scripts/mutation-check.mjs](../../scripts/mutation-check.mjs)"],
         setup="`npm test`, `npm run test:py`, `npm run e2e -w apps/web` (stack running and seeded)", docs=["docs/testing.md"],
         tests=[],
         copies=[(T + n, n) for n in ["api-tests-coverage.txt", "edge-tests.txt", "web-component-tests.txt", "python-tests-coverage.txt", "e2e-tests.txt", "lint-typecheck.txt"]] + [("evidence/capstone/" + n, n) for n in ["token-replay-tests.txt", "device-limit-concurrency-tests.txt", "duplicate-job-tests.txt", "mutation-check-results.txt"]],
         cases=("See required-scenario map below", "Invalid input across suites", "Permission tests", "Failed upload, crashed worker, outages"),
         extra="""## Required scenarios

| Scenario | Test |
|---|---|
| Expired subscription | capstone "refuses a copied URL once the subscription has lapsed" |
| Token replay | capstone "replaying old links", "tampering and sharing" |
| Concurrent devices | playback "never lets parallel starts exceed the plan limit" |
| Failed upload | media "fails an upload whose content does not match the declared checksum" |
| Duplicate processing job | media "does not create a second job for the same asset and profile" |
| Progress sync | playback "ignores stale and out-of-order updates, including parallel ones" |
| Content permissions | capstone "keeps admin, editor and media operations away from viewers" |
""",
         limits=["No load, soak, cross-browser or accessibility-tool testing.", "API line coverage is about 74% including uncovered process entry points; Python about 81%."]),
    dict(n=13, slug="api-documentation", title="Streaming API documentation", status=DONE,
         objective="Document catalog, upload, processing, playback authorization, subscription, playlist and watch-history endpoints.",
         built=["OpenAPI generated from route definitions: [docs/api/openapi.json](../../docs/api/openapi.json)", "Postman collection, Swagger UI, error catalogue and state transitions in [docs/api.md](../../docs/api.md)", "Tests fail if a route is undocumented or the committed file is stale"],
         setup="`npm run openapi`; Swagger at http://127.0.0.1:4600/api/v1/docs/", docs=["docs/api.md"],
         tests=[api("tests/api.test.ts", "-t", "API documentation")],
         copies=[("docs/api/openapi.json", "openapi.json"), ("docs/api/postman_collection.json", "postman_collection.json")] + copy(E, "api-examples", "playback-authorize-api-example.json", "progress-update-example.json", "error-validation-example.json", "error-forbidden-example.json", "error-session-ended-example.json", "error-subscription-expired-example.json", "recommendations-example.json") + shots("swagger-ui"),
         cases=("Every registered operation documented", "Error examples", "Auth requirements in the specification", "Drift fails the test"),
         limits=["The Postman collection was generated and checked for structure; it was not run in Postman/Newman."]),
    dict(n=14, slug="deployment", title="Streaming deployment", status=PART,
         objective="Deploy with HTTPS, object storage, CDN configuration, secret management, monitoring, backups and resource limits for processing workers.",
         built=["**Live demo over HTTPS: https://streamsphere-demo.onrender.com** (free single-container service, [render.yaml](../../render.yaml), [guide](../../docs/deploy-render.md))", "Staging preparation: Compose, [Caddyfile](../../deploy/Caddyfile), cache rules, private database, worker limits", "Backup and restore verification: [scripts/backup.mjs](../../scripts/backup.mjs); checks: [smoke.mjs](../../scripts/smoke.mjs), [live-check.mjs](../../scripts/live-check.mjs)"],
         setup="docs/deploy-render.md (demo), docs/deployment.md (staging).", docs=["docs/deploy-render.md", "docs/deployment.md"],
         tests=[], copies=[],
         ci="live checks in [live-check-render.txt](live-check-render.txt), 14 of 14 on the redeployed demo",
         cases=("Register, mock payment, playback over HTTPS", "Not tested on the live site", "No subscription, no device key, ended subscription: all refused", "Exposed internal endpoints found, fixed and rechecked"),
         limits=["**This is a demo, not a staging environment**: one free container; database and media reset on restart or deploy.", "No object storage, CDN, monitoring system, off-host backups or custom domain on the deployment.", "Backup and restore were verified locally only.", "Demo subscriptions lapse about 30 days after an image build."]),
    dict(n=15, slug="incident-simulation", title="Streaming incident simulation", status=DONE,
         objective="Investigate failed transcoding, playback interruption, entitlement mismatch, high CDN/API latency and media storage outage.",
         built=["Five reproducible incidents in [incidents.test.ts](../../apps/api/tests/incidents.test.ts)", "Root cause reports: [docs/incidents.md](../../docs/incidents.md)", "One real player defect found and fixed: 115.1 s to 1.1 s before the viewer is told"],
         setup='`$env:INCIDENT_EVIDENCE="evidence/assessment-15-incident-simulation/logs"; npm run test -w apps/api -- tests/incidents.test.ts`', docs=["docs/incidents.md"],
         tests=[api("tests/incidents.test.ts")],
         copies=[("docs/incidents.md", "rca-report.md")] + shots("segment-failure", "job-dead-letter-attempts"),
         cases=("Recovery in every incident", "Invalid source file", "Entitlement removal", "Storage outage and hung API"),
         limits=["Faults are injected locally; latency numbers are illustrative laptop measurements."]),
]


def run_tests(commands):
    out, ok = [], True
    for cmd in commands:
        shown = " ".join(["npm" if c == NPM else "python" if c == sys.executable else (f'"{c}"' if " " in c else c) for c in cmd])
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", env={**os.environ, "NO_COLOR": "1"})
        text = re.sub(r"\x1b\[[0-9;]*m", "", (r.stdout or "") + (r.stderr or ""))
        out.append(f"$ {shown}\ncaptured {datetime.datetime.now(datetime.UTC):%Y-%m-%dT%H:%M:%SZ}\n{text}\nexit {r.returncode}\n")
        ok &= r.returncode == 0
        print(f"  {'ok  ' if r.returncode == 0 else 'FAIL'} {shown}", flush=True)
    return "\n".join(out).replace(str(ROOT), "."), ok


def put(folder, source, target):
    src = ROOT / source
    dst = folder / target
    if not src.exists():
        return False
    if src.resolve() == dst.resolve():
        return True
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
    if source == "docs/incidents.md":  # the copy lives one level inside evidence/, so its links need rebasing
        dst.write_text(dst.read_text(encoding="utf-8").replace("](../evidence/", "](../"), encoding="utf-8", newline="\n")
    return True


def inventory(folder):
    return "\n".join(f"- [{p.relative_to(folder).as_posix()}]({p.relative_to(folder).as_posix()})" for p in sorted(folder.rglob("*")) if p.is_file() and p != folder / "README.md")


def readme(a, folder, missing):
    code = a["status"]
    test_line = "[x] Automated tests and captured run: [test-run.txt](test-run.txt)" if a["tests"] else (
        "[x] Captured test runs included (copies of the full runs)" if a["n"] == 12 else
        "[ ] No automated test of the assessed capability could be executed (see limitations)")
    if a.get("ci"):
        test_line = f"[x] Verified outside the build machine: {a['ci']}"
    verified = a["status"] in (DONE, MOCK)
    box = "[x]" if verified else "[ ]"
    c = a["cases"]
    note = " (with mocked integrations, labelled)" if code == MOCK else ""
    parts = [
        f"# Assessment {a['n']:02d}: {a['title']}",
        f"**Status: {code}**",
        f"## Objective (handbook)\n\n{a['objective']}",
        "## What was built\n\n" + "\n".join(f"- {b}" for b in a["built"]),
        f"## Setup and usage\n\n{a['setup']}\n\nDesign decisions: " + ", ".join(f"[{d}](../../{d})" for d in a["docs"]) + ", [DECISIONS.md](../../DECISIONS.md)",
        "## Test coverage by case type\n\n| Case | Covered by |\n|---|---|\n" + "\n".join(f"| {k} | {v} |" for k, v in zip(["Success", "Invalid input", "Authorization / boundary", "Failure path"], c, strict=True)),
        a.get("extra", ""),
        "## Checklist\n\n"
        f"- [x] Implementation in the repository with clear module boundaries\n"
        f"- {box} Runs and can be demonstrated from the documented setup{note}\n"
        f"- {box} Behaviour enforced by the backend/service\n"
        f"- {test_line}\n"
        f"- {box} Invalid input and failures handled with safe errors\n"
        f"- [x] Assessment README with setup, design and usage\n"
        f"- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)\n"
        f"- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)",
        "## Limitations\n\n" + "\n".join(f"- {x}" for x in a["limits"]),
        "## Evidence inventory\n\n" + (inventory(folder) or "- (none)"),
        "Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))",
    ]
    if missing:
        parts.append("Expected but not available: " + ", ".join(missing))
    (folder / "README.md").write_text("\n\n".join(p for p in parts if p) + "\n", encoding="utf-8", newline="\n")


failures = []
only = [int(x) for x in sys.argv[1:] if x.isdigit()]
for a in A:
    if only and a["n"] not in only:
        continue
    folder = EV / f"assessment-{a['n']:02d}-{a['slug']}"
    folder.mkdir(parents=True, exist_ok=True)
    print(folder.name, flush=True)
    missing = [t for s, t in a["copies"] if not put(folder, s, t)]
    if a["tests"] and RUN:
        text, ok = run_tests(a["tests"])
        (folder / "test-run.txt").write_text(text, encoding="utf-8", newline="\n")
        if not ok:
            failures.append(folder.name)
    readme(a, folder, missing)
    if missing:
        print("  missing:", missing)

cap = EV / "capstone"
cap.mkdir(exist_ok=True)
if RUN and not only:
    print("capstone", flush=True)
    text, ok = run_tests([api("tests/capstone.test.ts")])
    (cap / "capstone-test-run.txt").write_text(text, encoding="utf-8", newline="\n")
    if not ok:
        failures.append("capstone")
for n in ["expired-mid-playback", "not-entitled-detail", "stream-limit"]:
    put(cap, S + n + ".png", "screenshots/" + n + ".png")
put(cap, E + "playback-authorize-api-example.json", "api-examples/playback-authorize-api-example.json")
put(cap, E + "error-subscription-expired-example.json", "api-examples/error-subscription-expired-example.json")
(cap / "README.md").write_text(
    """# Capstone: expired subscribers cannot replay old links

**Status: Completed and verified (locally and on the live demo).** Playback authorization is checked server-side and media
jobs are retry-safe.

## How it is enforced

1. The API authorises only an entitled user, on a registered device, within the stream limit.
2. The media URL carries a 120 s HMAC token bound to session, asset and device key.
3. The edge (CDN mock) verifies the token and asks the API whether the session is still entitled
   (cached for at most about 1 s). It fails closed.
4. Subscription changes revoke sessions in the same transaction; heartbeats are refused.
5. Jobs: one per asset and profile, leased with a fencing token, idempotent completion, atomic promotion.

## Verification

- [x] Old link refused after lapse, even while the token is unexpired: [token-replay-tests.txt](token-replay-tests.txt)
- [x] Tampered, shared and expired tokens refused (same file)
- [x] Stream and device limits under concurrency: [device-limit-concurrency-tests.txt](device-limit-concurrency-tests.txt)
- [x] Duplicate job and crashed worker are safe: [duplicate-job-tests.txt](duplicate-job-tests.txt)
- [x] Disabling a guard makes tests fail (12 of 12): [mutation-check-results.txt](mutation-check-results.txt)
- [x] Verified on the live HTTPS demo: [live-check-render.txt](../assessment-14-deployment/live-check-render.txt)

## Known limits

Signed URLs are not DRM. A segment already downloaded stays with the viewer. Revocation reaches the
edge within about 1 second.

## Evidence inventory

""" + inventory(cap) + "\n",
    encoding="utf-8", newline="\n")
print("FAILED:" if failures else "all runs passed", ", ".join(failures))
sys.exit(1 if failures else 0)
