# Handoff: Apply to All Jobs on Instahyre (No Client-Side Fit Matching)

- **Branch:** `antigravity/instahyre-apply-all`
- **Base:** `main` (`feda0db`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-instahyre-apply-all`
- **Migrations / OpenAPI:** None.

## What Changed
- `apps/extension/src/content/instahyre-flow.ts`:
  - Dropped client-side `worthOpening()` (role/eligibility/keyword) and `fits()` (rule-based fit score) gates so Instahyre applies to every open job with an Apply button (still skipping already-seen jobs, already-applied companies, login/CAPTCHA/warning walls, and keeping server-side daily/gap/excluded-company/one-per-company limits).
  - Fixed `list(press)` so if the tab already showed openable cards (e.g. account with no applied jobs yet), it keeps them instead of dropping them as empty after timing out waiting for the list to change.
  - Updated live banner messages (`Checking Recommended jobs…`, `Opening <title> at <company>…`, `Checking saved search: …`) instead of staying on `Looking for a job that fits…`.
  - Raised `MAX_OPENED` from `8` → `25`.
- `apps/extension/src/content/instahyre.spec.ts`:
  - Updated unit tests to verify jobs are applied to without client-side fit/role filtering while still skipping seen jobs and already-applied companies.

## Verification
- `npx tsc --noEmit -p apps/extension/tsconfig.json` → 0 errors.
- `npx vitest run --root apps/extension` → all tests passed.
- `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs` → built cleanly.
