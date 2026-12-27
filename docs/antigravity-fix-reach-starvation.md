# Handoff: Fix LinkedIn `reach` Starving Easy Apply Auto-Run

- **Branch:** `antigravity/fix-linkedin-reach-starvation`
- **Base:** `main` (`b25a489`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-fix-reach-starvation`
- **Migrations / OpenAPI:** None.

## Root Cause (observed in live `.local/api.log`)
In `apps/extension/src/background/index.ts` (`autoStart()`), `linkedin/reach` ran **before** `easy-apply`:
- Whenever outreach had any company to check, `autoStart()` opened a `reach` tab and returned early.
- When `reach` found nobody, `reach-main.ts` called `reachNone` + `autoEnd('done')` (`REST_MIN.done = 0`).
- Every 5 minutes, `reach` grabbed the slot again, so `GET /api/v1/extension/easy-apply` was completely starved and never started a LinkedIn auto-apply run.

## Fix
Check `/extension/easy-apply` **first** when `step(REST_KEY) === 'start'`. Only fall through to `/extension/linkedin/reach` when `easy-apply` is resting (e.g. during the min gap between applications) or not `autoNow`.

## Verification
- `npx tsc --noEmit -p apps/extension/tsconfig.json` → 0 errors.
- `npx vitest run --root apps/extension` → all tests passed.
- `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs` → built cleanly.
