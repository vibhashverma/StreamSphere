# Free demo on Render, kept awake with UptimeRobot

**Status: deployed** at https://streamsphere-demo.onrender.com; [14 of 14 live checks passed](../evidence/assessment-14-deployment/live-check-render.txt)
on 4 December 2026. CI also builds the image and smoke tests it with 512 MB of memory and a tenth of
a CPU (job `render-demo`).

This is a **demo**, not the staging environment of assessment 14: the whole project runs in one
container ([render.Dockerfile](../docker/render.Dockerfile)).

## Limits

- Everything (database, uploads, accounts) **resets to the seeded demo data** on each restart or
  deploy. Random secrets are created per start, so existing sign-ins end too.
- The free instance is very slow: expect slow pages, and slow processing of new uploads.
- The data is seeded when the image is built, so demo subscriptions run out about 30 days later.
  Deploy again to refresh them.
- Payments, e-mail and the CDN are mocks. Anyone with the address can register.

## Deploy

1. Sign up at https://render.com with your GitHub account.
2. **New → Blueprint**, pick the `StreamSphere` repository, then **Apply**. The blueprint
   ([render.yaml](../render.yaml)) creates one free web service. Choose no paid add-ons.
3. Wait for the build to finish and the service to show **Live**.
4. Under the service's **Environment** tab, reveal `SEED_PASSWORD`. Keep it private.
5. Open the service address and sign in as `viewer@streamsphere.test` with that password.

## Keep it awake

1. Sign up at https://uptimerobot.com.
2. **New monitor**, type **HTTP(s)**, URL `https://YOUR-SERVICE.onrender.com/login`,
   interval 5 minutes.

Free instance hours are limited per month and shared by the free services of one workspace: keep
only this service awake. Check both providers' current terms.

## Update

Automatic deploys are off. Use **Manual Deploy → Deploy latest commit**.
