# Assessment 05: Python media processing

**Status: Completed and verified**

## Objective (handbook)

Metadata extraction, thumbnail generation, file validation and media job orchestration using test assets and a documented transcoding tool or mock.

## What was built

- Python worker: [apps/media-worker](../../apps/media-worker) with real FFmpeg (from imageio-ffmpeg)
- Content validation and full decode, HLS ladder, thumbnails, leases, backoff, dead-letter, cancel, atomic promotion
- Versioned processing profiles: [ladder.json](../../apps/media-worker/profiles/ladder.json)

## Setup and usage

`python -m venv .venv`, install `requirements-dev.txt`, `node scripts/py.mjs media/generate.py` for synthetic clips

Design decisions: [docs/media-processing.md](../../docs/media-processing.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Real clip to renditions and thumbnails |
| Invalid input | Fake MP4, truncated file |
| Authorization / boundary | Lost lease, cancel |
| Failure path | Missing source retried then dead-lettered |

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

- System ffprobe was not available; probing parses FFmpeg output (the ffprobe path is unexercised).
- Short synthetic clips only; benchmark numbers are from one laptop.

## Evidence inventory

- [benchmarks.txt](benchmarks.txt)
- [duplicate-job-tests.txt](duplicate-job-tests.txt)
- [python-tests-coverage.txt](python-tests-coverage.txt)
- [sample-input-output.json](sample-input-output.json)
- [screenshots/asset-renditions-thumbnails.png](screenshots/asset-renditions-thumbnails.png)
- [screenshots/job-dead-letter-attempts.png](screenshots/job-dead-letter-attempts.png)
- [screenshots/job-retry-succeeded.png](screenshots/job-retry-succeeded.png)
- [screenshots/processing-job-dashboard.png](screenshots/processing-job-dashboard.png)
- [screenshots/processing-job-detail.png](screenshots/processing-job-detail.png)
- [screenshots/upload-fake-mp4-failed.png](screenshots/upload-fake-mp4-failed.png)
- [screenshots/upload-validation-error.png](screenshots/upload-validation-error.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
