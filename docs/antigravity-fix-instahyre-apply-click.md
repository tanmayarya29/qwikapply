# Fix Instahyre Apply Button Re-query & Confirmation Detection

Branch: `antigravity/fix-instahyre-apply-click`

## Root Cause (from live `.local/api.log` & Postgres)
- Instahyre jobs (`Upswing Financial Technologies - Backend Developer`, `Hiver - SDE 2 - Backend`) reached `/site-apply/instahyre/start` (`201`) and `/submit` (`201`), then reported `unconfirmed` 28 seconds later.
- `instahyre-flow.ts` captured `button` *before* async `d.submit(id)` and `d.saw(card.key)` round-trips; if AngularJS re-rendered the modal button in between, `button.click()` hit a detached node.
- `findApplyButton()` rejected `.btn-primary.new-btn` variants containing extra words/icons (`"Apply to Upswing"`, `"✓ Apply"`).
- `closePopups()` closed the job modal before checking whether the modal or button changed to `"Applied"`, and `confirm()` used case-sensitive exact matching on `c.key === key`.

## Changes
- `apps/extension/src/content/instahyre.ts`: broadened `findApplyButton()` (still rejecting `filter`/`changes`/`external`/`applied`/`withdraw`), picked the topmost `.application-modal-wrap` (`.at(-1)`), added `modalShowsApplied()`, added `.modal-dialog` to `POPUP_CONTAINERS`, and checked `.status, .applied` alongside `.action-links` for `applied` state.
- `apps/extension/src/content/instahyre-flow.ts`: re-query the live connected Apply button right before `scrollIntoView()` + `focus()` + `click()`, check `modalShowsApplied()` *before* closing popups, and make `confirm()` case-insensitive.
- `apps/extension/src/content/instahyre.spec.ts`: regression test simulating AngularJS replacing the button during `submit()` and switching to in-modal `"Applied"` state.

## Verification
- Extension `tsc`, full Vitest suite, `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
- Headless Chromium Playwright E2E test against rebuilt `dist/instahyre.js`.
