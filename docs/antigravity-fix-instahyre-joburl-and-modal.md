# Instahyre Job URL & Modal Apply Fix (`antigravity/fix-instahyre-joburl-and-modal`)

Root cause diagnosed from the live `Superlaw — Sr. .Backend Engineer` screenshot and API logs (`07:59Z` — zero `/start` calls fired despite the modal being visibly open with an `Apply` button).

## Root Causes
1. **`site-run.ts` (`openJobPath` & `jobAddress`)**:
   - `openJobPath()` only queried `.application-modal-wrap .bar-actions .apply` for `scope()?.opp?.job?.opportunity_url`. In Instahyre’s modal layout (`Not interested | Apply` footer), that selector misses the element or scope holding the URL, so `d.jobUrl()` returned `null`.
   - `jobAddress('instahyre', raw)` used `/^\/job-\d+[\w-]*\/?$/`, rejecting slugs with dots (e.g. `Sr. .Backend Engineer`) and full `https://www.instahyre.com/job-...` URLs.
2. **`instahyre-flow.ts` (`apply`)**:
   - When `d.jobUrl()` returned `null`, `apply()` returned `null` silently without updating the banner, so the UI looked stuck on `Opening ...` before closing the modal and moving on.
3. **`instahyre.ts` (`readOpenJob` & `findApplyButton`)**:
   - Preferred `.application-modal-wrap` even when the `Apply` button sat in a sibling `.modal-footer` inside `.modal.in`/`.modal.show`/`.modal-dialog`.
   - Did not match `[role="button"]` fallback `Apply` controls.

## Fixes
- **`site-run.ts`**: Walk modal selectors (`.bar-actions .apply`, `.btn-primary.new-btn`, `.application-modal-wrap`, `.modal.in/.show`, `.modal-dialog/.modal-content`, `[role="dialog"]`), check both `scope()` and `isolateScope()` walking up `$parent` (depth 6) for `opportunity_url` or numeric `id`, and fall back to modal `<a href*="/job-">` links. Updated `jobAddress('instahyre', ...)` to allow dots in `/job-\d+[\w.-]*\/?` (rejecting `..`) and full `https://www.instahyre.com/job-...` URLs (stripping query/hash).
- **`instahyre.ts`**: Prefer the modal container holding both `#job-description` and `findApplyButton(m)`, then `.application-modal-wrap`, then any shown modal with `findApplyButton(m)`. Match `[role="button"]` Apply controls with disabled guards.
- **`instahyre-flow.ts`**: Retry `d.jobUrl()` once after 500ms and show an explicit banner message whenever `jobUrl()` or modal detection fails instead of silently skipping.

## Verification
- Extension `tsc --noEmit` + full `vitest` suite + `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
- Playwright Chromium E2E (`instahyre-e2e-2.mjs`) against rebuilt `dist/instahyre.js`
