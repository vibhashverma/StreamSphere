# Assessment 01: Streaming frontend

**Status: Completed and verified**

## Objective (handbook)

Content discovery, category/search pages, detail screens, player integration, watch progress, playlists, account and content admin screens.

## What was built

- Next.js App Router interface: [apps/web/app](../../apps/web/app), [features](../../apps/web/features), [components](../../apps/web/components)
- TanStack Query for server state, typed API client in [services/api.ts](../../apps/web/services/api.ts), hls.js player
- Loading, empty and error states; labelled form controls; role-aware navigation (the API enforces the permissions)

## Setup and usage

README.md, then `npm run stack` and open http://127.0.0.1:3600

Design decisions: [docs/development.md](../../docs/development.md), [docs/architecture.md](../../docs/architecture.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Browse, sign in and play (e2e); component rendering |
| Invalid input | Login and upload form validation |
| Authorization / boundary | Not-entitled and viewer-blocked-from-admin screens |
| Failure path | Segment failure mid-stream shows a recoverable error |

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

- Only Google Chrome was tested; no other browsers or assistive technology.
- Styling is Tailwind CSS; test media has no captions.

## Evidence inventory

- [e2e-tests.txt](e2e-tests.txt)
- [screenshots/account-devices.png](screenshots/account-devices.png)
- [screenshots/browse.png](screenshots/browse.png)
- [screenshots/category-page.png](screenshots/category-page.png)
- [screenshots/content-studio.png](screenshots/content-studio.png)
- [screenshots/home-new-user.png](screenshots/home-new-user.png)
- [screenshots/home-recommendations.png](screenshots/home-recommendations.png)
- [screenshots/login-validation.png](screenshots/login-validation.png)
- [screenshots/not-entitled-detail.png](screenshots/not-entitled-detail.png)
- [screenshots/not-entitled-error.png](screenshots/not-entitled-error.png)
- [screenshots/player-playback.png](screenshots/player-playback.png)
- [screenshots/player-resumed.png](screenshots/player-resumed.png)
- [screenshots/playlists.png](screenshots/playlists.png)
- [screenshots/publish-blocked.png](screenshots/publish-blocked.png)
- [screenshots/search-results.png](screenshots/search-results.png)
- [screenshots/segment-failure.png](screenshots/segment-failure.png)
- [screenshots/title-detail-entitled.png](screenshots/title-detail-entitled.png)
- [screenshots/title-published.png](screenshots/title-published.png)
- [screenshots/watch-history.png](screenshots/watch-history.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
