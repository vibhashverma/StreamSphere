# Release notes

## Unreleased — 2026-12-04

- CI passes on GitHub, including container, image scan and demo jobs.
- Added a migration step, VPS guide and a single-container demo for Render (https://streamsphere-demo.onrender.com).
- Fixed: the demo forwarded internal service endpoints to the internet (still token protected).
- Updated base image packages and removed unneeded package managers to clear image scan findings.

## 1.0.0 — 2026-12-03 (local release; not deployed)

### Features
- Roles for viewers, content editors, media operations, subscription support and administrators.
- Catalog with versioned metadata, availability windows and plan requirements.
- Resumable uploads and retry-safe processing into HLS renditions and thumbnails.
- Short-lived, device-bound signed playback verified at an edge, with stream and device limits.
- Progress sync, playlists, history, explainable recommendations and viewing analytics.
- Payment sandbox, e-mail outbox, support console, audit log.

### Fixed during testing
- A new job could be unclaimable for a few milliseconds because two clocks decided when it was due.
- Plan device and stream limits ignored the end of the paid period until a sweep ran.
- The player took about two minutes to report a dead stream (now about a second when requests fail outright).
- Publish and Unpublish in the content studio sent a GET and failed with "No such endpoint"; found while rehearsing the demonstration, now covered by a browser test.
- Sandbox subscription lapse returned HTTP 500.
- Retrying a failed job erased its attempt history.
- Sign-in sessions failed to refresh when the site was opened through `127.0.0.1`.

### Dependencies
- Test runner upgraded to Vitest 5 and the PostCSS bundled with Next.js overridden; `npm audit` reports no known vulnerabilities.

### Schema and profiles
- Migrations `001_init`, `002_playback_idempotency`.
- Transcoding profiles `v1` (240p, 480p, 720p) and `v2` (360p, 720p).

### Known limitations
- See `docs/limitations.md`.
