# Instahyre Stall & Long-Rest Fixes (`antigravity/fix-instahyre-stall-and-rest`)

Live logs (`13:43–14:24 IST`) showed 5 consecutive confirmed submissions (`Hexalog`, `314e Corporation`, `Gallop`, `Arcana`, `Origin`) followed by one `unconfirmed` (`The DataFlow Group`, 106s) and several lockout paths that stalled Instahyre for 60–180 minutes.

## Root Causes & Fixes
1. **`site-run.ts`**:
   - Never verified `chrome.tabs.get(run.tabId)` still existed before refusing `runNow()` / `tick()` — now clears dead `siteRun` entries immediately without lockout.
   - Wrapped `chrome.tabs.update()` inside `open()` with `try/catch` to clear `siteRun` and remove the blank tab on failure.
   - Changed job-site rest durations (`siteRestUntil`) so `empty` retries in **10 min** (instead of 60 min) and `closed` in **30 min** (keeping `stopped` at 180 min for real site walls).
2. **`instahyre-main.ts`**:
   - Transient exceptions in `catch` previously called `siteEnd('stopped')` (3-hour lockout); now call `siteEnd('empty')` (10-minute retry), reserving `stopped` for real site walls.
3. **`instahyre-flow.ts`**:
   - Doubled wait for `Recommended jobs` tab on throttled background tabs (`12 -> 24` polls, 12s).
   - Enabled `nextPage` pagination on `Recommended jobs` (up to `MAX_PAGES = 5`).
   - Hardened `confirm()` to wait 1000ms after switching back from `Recommended jobs` before clicking `Applied jobs`, wait 800ms + 16 polls, and match normalized `(company, title)` as well as exact `key`.

## Verification
- Extension `tsc --noEmit` + full `vitest` suite + `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
- Playwright Chromium E2E (`instahyre-e2e-2.mjs`) against rebuilt `dist/instahyre.js`
