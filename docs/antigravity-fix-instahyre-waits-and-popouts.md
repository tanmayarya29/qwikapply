# Fix Instahyre Modal Opening, Icon Close Buttons, and Proper Waits

Branch: `antigravity/fix-instahyre-waits-and-popouts`

## Root Cause
- `instahyre-flow.ts` strictly required `card.key.includes(j.title) && card.key.startsWith(j.company)` and `readOpenJob()` dropped modals with short `#job-description` text (< 40 chars), causing the flow to open **View job »**, immediately fail to match, and close the modal without clicking Apply.
- Waits were too short (`600ms` open / `800ms` post-apply / `300ms` popup close) compared to Instahyre's AngularJS rendering cadence.
- `closePopups()` ignored icon-only close buttons (`aria-label="Close"` / `.close` with SVG/empty text) and didn't include `.modal-content`.

## Changes
- `apps/extension/src/content/instahyre.ts`: allow open modals with a visible Apply button even when description text is short; match `aria-label` and `.close` in `closePopups()`; add `.modal-content` and `skip` to popup matching.
- `apps/extension/src/content/instahyre-flow.ts`: match company loosely after opening a job; wait for `job.apply` to render; increase waits to `1000ms` (popup close), `1500ms` (job open), `2000ms` (post-Apply), and `3000ms` (pagination Next); log skip reasons clearly.
- `apps/extension/src/content/instahyre.spec.ts`: regression test covering short JD, title/company suffix mismatch, icon-only `aria-label="Close"` popouts, and waits.
