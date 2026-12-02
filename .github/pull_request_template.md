## What and why

## How it was tested

## Security checklist
- [ ] No secrets, keys, tokens or signed URLs in code, logs, fixtures or screenshots
- [ ] New routes state their authentication and permission, and have a denial test
- [ ] Input is validated; errors reveal nothing internal
- [ ] Entitlement, signing and storage changes keep access checked on the server at the time of use
- [ ] Retried or duplicated requests and jobs have no extra effect
- [ ] `node scripts/mutation-check.mjs` still kills every mutation (if a guard changed)

## Data and release
- [ ] Schema changes are a new migration (applied migrations are never edited)
- [ ] Transcoding ladder changes are a new profile version
- [ ] OpenAPI regenerated (`npm run openapi`) and CHANGELOG updated
