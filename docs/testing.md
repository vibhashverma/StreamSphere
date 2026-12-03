# Testing

| Layer | Tool | Where | Count |
|---|---|---|---|
| API, integration, capstone, incidents, staff | Vitest + Supertest, real PostgreSQL and HTTP | `apps/api/tests` | 67 |
| Edge verifier | Vitest + Supertest | `apps/edge/tests` | 8 |
| Media pipeline and worker | pytest, real FFmpeg | `apps/media-worker/tests` | 25 together |
| Recommendations | pytest + HTTPX test client | `apps/recommendations/tests` | with the above |
| UI components | Vitest + React Testing Library | `apps/web/tests` | 11 |
| End to end | Playwright in Google Chrome | `apps/web/e2e` | 5 |

## Required scenarios (Assessment 12)

| Scenario | Test |
|---|---|
| Expired subscription | capstone "replaying old links"; e2e "subscribe, play… lapses" |
| Token replay and sharing | capstone "tampering and sharing" |
| Concurrent devices | playback "concurrent stream limit" |
| Failed upload | media "fails an upload whose content does not match…", "resumes, rejects corrupt chunks…" |
| Duplicate processing job | media "does not create a second job…", "gives one job to only one…" |
| Progress sync | playback "progress synchronisation" |
| Content permissions | capstone "keeps admin, editor and media operations away…"; admin "stays inside its role" |

## Isolation

API tests drop and recreate the schema of a separate `…_test` database, use temporary storage and
a controllable clock; files run serially because they share that database.

## Results

Captured in [evidence/test-runs/](../evidence/test-runs/). API coverage on the capture date:
about 70% of statements and 74% of lines, counting never-imported entry points (seed, server,
export) as uncovered. Python coverage 81% of statements. Edge and web coverage were not measured.

## Not tested

Redis and S3 against real servers, container images, GitHub Actions, load and soak behaviour,
browsers other than Chrome, screen readers.
