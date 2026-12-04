# Assessment 08: Media integrations

**Status: Mocked**

## Objective (handbook)

Integrate object storage, CDN or signed URL mock, transcoding service/mock, payment sandbox and e-mail notifications.

## What was built

- Storage interface with filesystem adapter (used) and S3 adapter (written, never run)
- CDN: **mock** edge verifier
- Transcoding: real local FFmpeg, optional mock transcoder
- Payments: **mock** sandbox provider calling signed, idempotent, order-tolerant webhooks
- E-mail: **mock** file sink with outbox, retries and dead state

## Setup and usage

No external accounts needed.

Design decisions: [docs/integrations.md](../../docs/integrations.md), [DECISIONS.md](../../DECISIONS.md)

## Test coverage by case type

| Case | Covered by |
|---|---|
| Success | Signed webhook activates once |
| Invalid input | Bad signature, old delivery |
| Authorization / boundary | Cancelled subscription not revived |
| Failure path | Storage and e-mail outages |

## Checklist

- [x] Implementation in the repository with clear module boundaries
- [x] Runs and can be demonstrated from the documented setup (with mocked integrations, labelled)
- [x] Behaviour enforced by the backend/service
- [x] Automated tests and captured run: [test-run.txt](test-run.txt)
- [x] Invalid input and failures handled with safe errors
- [x] Assessment README with setup, design and usage
- [x] Committed to a GitHub repository (https://github.com/vibhashverma/StreamSphere)
- [ ] Learner can explain, demonstrate and change it (for the learner to confirm)

## Limitations

- No real payment provider, CDN, object store or mail server was contacted.

## Evidence inventory

- [screenshots/account-active-subscription.png](screenshots/account-active-subscription.png)
- [screenshots/payment-sandbox.png](screenshots/payment-sandbox.png)
- [test-run.txt](test-run.txt)

Demo video: [StreamSphere_Project_Demo.mp4](../../videos/final-demo/StreamSphere_Project_Demo.mp4) (chapters: [CHAPTERS.md](../../videos/final-demo/CHAPTERS.md))
