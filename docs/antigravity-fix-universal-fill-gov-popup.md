# Antigravity handoff: universal form fill, `/gov-jobs` Auto-apply buttons, popup scroll & pagination

Branch: `antigravity/fix-universal-fill-gov-popup`

## What changed

### 1. Universal website form filling (`apps/extension/src/content/`)
- `page.ts`:
  - Added `findUserForm(doc)` for explicit user clicks on **Fill this application**: falls back from strict `findApplicationForm(doc)` to any form/page with `>= 2` fillable non-search controls, or a single file/textarea/combobox control, or a single control on an apply/career URL (`/apply|application|careers?|jobs?|candidate|recruit/i`). Keeps `findApplicationForm()` strict so automatic checks (`isSent()`) never false-negative.
  - Expanded `HOSTED_FORM` iframe detection to include `bamboohr.com`, `breezy.hr`, `recruitee.com`, `jobs.personio.de`, `jobs.personio.com`, `jobs.jobvite.com`, `myworkdayjobs.com`, and `icims.com` alongside `ats.rippling.com`.
- `apply-flow.ts`:
  - When `findApplicationForm(doc)` returns `null` (and no embedded ATS iframe is found), retries once after `400ms` for SPA hydration and falls back to `findUserForm(doc)`.
- `dom.ts`:
  - `extractLabel()` now checks humanized `data-testid` before falling back to `name` / generated `id`.

### 2. `/gov-jobs` Auto-apply buttons (`apps/web/src/components/app/gov-find.tsx`)
- Added `GovAutoApplyBanner` at the top of both **Find** and **My applications** tabs with **Auto-apply saved jobs** / **Auto-apply open jobs** button (marks the next post as `applying`, opens its official `applyUrl` in a new tab, and guides the user to **QwikApply → Start gov auto-apply** in Chrome).
- Added a per-card **Auto-apply** button on each open, non-applied `GovJobCard`.

### 3. Extension popup scroll & pagination (`apps/extension/src/popup/`)
- Added `max-height: 580px; overflow-y: auto;` on popup `body` and `.scroll-list` containers on `#tasks` (`max-height: 220px`) and `#discoverJobs` (`max-height: 190px`).
- Added live count `(N)` to **To apply in your browser**, showing `5` tasks initially (`3` for `#discoverJobs`) with **View more** (+10 per click) and **Show less** buttons.

## Verification
- Extension: `tsc --noEmit` and `vitest run` (all 27 suites).
- Web: `tsc --noEmit` and ESLint on `apps/web/src/components/app/gov-find.tsx`.
