# Fix Instahyre & LinkedIn Selectors, Popup Closing, and Browser E2E Verification

- **Branch:** `antigravity/fix-instahyre-linkedin-flows`
- **Root causes:**
  1. Instahyre's live Apply button uses `.btn-primary.new-btn` (e.g., `Apply` / `Apply now`) rather than strictly `.bar-actions .apply button` with exact text `Apply`, causing `readOpenJob()` to return `apply: null` and skip through jobs quickly without clicking Apply.
  2. `closeJob()` only clicked `.application-modal-close`, leaving stacked confirmation/promo popups (`Close`, `×`, `Cancel`) open.
  3. `readCards()` didn't check `.btn-interested` (`View job »`) or fall back when `#employer-profile-opportunity` varies; `nextPage()` didn't match `.pagination li:not(.disabled)` containing `Next`.
  4. `workInstahyre()` didn't scroll `.btn-interested` into view or pause cleanly after opening/applying.
  5. LinkedIn's `findModal()` didn't include `.artdeco-modal`, and `readJobPage()` didn't match `aria-label` values like `"Apply to <Role> at <Company> on company website"`.

## Changes
- `apps/extension/src/content/instahyre.ts`: Added `.btn-primary.new-btn` + flexible modal Apply detection, `.btn-interested` card lookup + fallback, `closePopups(doc)` (never clicks Apply/Submit/View job/Next), and `.pagination li:not(.disabled)` Next lookup.
- `apps/extension/src/content/instahyre-flow.ts`: Clear leftover popups before opening cards & after pressing Apply, scroll cards into view, add short settle delays, pass card title/company fallback into `readOpenJob()`.
- `apps/extension/src/content/easy-apply.ts`: Include `.artdeco-modal` in `findModal()` and match `Apply to <role> on company website` in `readJobPage()`.
- `apps/extension/src/content/instahyre.spec.ts`: Added regression test replicating the exact live DOM (`.btn-interested`, `.btn-primary.new-btn`, stacked `Close` popups, `.pagination li` Next).

## Verification
- Extension `tsc --noEmit`, full Vitest suite, and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`.
- Headless Chromium Playwright E2E test against rebuilt `dist/instahyre.js`, `dist/linkedin.js`, and `dist/easyapply.js`.
