# LinkedIn 404 Recovery & URL Guards (`antigravity/fix-linkedin-404-recovery`)

## Summary
- Added `linkedIn404` detection & single-attempt recovery to plain `searchUrl` in `linkedin-main.ts` and `background/index.ts`, with `lastNavUrl` tracked on `AutoRun` across `openRun`, `linkedInPicks`, `linkedInNext`, and `profilePart`. If a second `/404/` occurs in the same run (or during `profile`/`reach`), the tab stops cleanly and names the exact URL that redirected to `/404/` instead of stalling or looping.
- Hardened `inviteUrl()` in `reach.ts` to return `null` when no vanity slug matches (instead of `?vanityName=`) and `encodeURIComponent` the slug; guarded `reach-main.ts`.
- Tightened `pickLists()` in `search-list.ts` to skip non-`www.linkedin.com` and `/404` links while supporting `/jobs/collections/` alongside `/jobs/search-results/`.

## Verification
- Extension `tsc --noEmit` + full `vitest` suite + `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
