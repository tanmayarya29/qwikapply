# Handoff: Limits to 1000, Naukri & Foundit, and LinkedIn Discovery / Auto-Apply

- **Branch:** `antigravity/limits-sites-linkedin`
- **Base:** `main` (`26b4310`, includes merged PR #88 `profile-skill-notice`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-limits-sites-linkedin`
- **Implementation commit:** `c7387c7`
- **Migrations / OpenAPI:** No Prisma migrations required (reused existing `AutopilotSettings.perPlatformDailyCap` and `SiteApplying`). `apps/api/openapi.json` updated via `npm run gen:types` (`linkedinDailyCap.maximum`: `25` → `1000`).

---

## What Changed & How

### 1. Customizable daily limits up to `1000`
- **Easy Apply cap:** Raised `USER_RANGES.linkedinDailyCap.max` from `25` → `1000` (default remains `10`) in `apps/api/src/modules/autopilot/automation-controls.ts`.
- **Site-apply cap (Instahyre / Naukri / Foundit):** Raised `SITE_DAILY_LIMIT` from `10` → `1000` in `apps/api/src/modules/extension/site-apply.service.ts`. Added `siteCap(settings, site)` to read `settings.perPlatformDailyCap[site]` when set, clamped to `[0, min(1000, settings.dailyCap)]`.
- **Self-hosted plan ceiling:** Updated `PlanService.limits()` in `apps/api/src/modules/billing/plan.service.ts` so self-hosted installs without Stripe (`!this.sellsPlans`) allow `maxDailyApplications: 1000` instead of clamping non-admins to `50`. Paid Stripe plan tiers (`free`/`pro`/`team`) are unchanged.
- **External jobs kept from LinkedIn:** Raised `KEEP_PER_DAY` from `25` → `1000` in `apps/api/src/modules/extension/linkedin-company-apply.service.ts`.
- **Web UI:** Added `SiteLimit` form inside `apps/web/src/components/app/site-apply.tsx` (`0–1000`, saved via `perPlatformDailyCap`) reusing `NumberField` and `useSaveAutopilot`. Updated `useSaveAutopilot` in `apps/web/src/components/app/automation-controls.tsx` to also invalidate `keys.siteApply`.

### 2. Enable Naukri and Foundit alongside Instahyre
- **API:** Set `BUILT = ['instahyre', 'naukri', 'foundit']` in `apps/api/src/modules/extension/site-apply.service.ts`.
- **Extension shared/background/build/popup:**
  - Extended `SiteId`, `SITE_IDS`, `SITES`, and `siteOf()` in `apps/extension/src/shared/sites.ts` for `instahyre`, `naukri` (`www.naukri.com`), and `foundit` (`www.foundit.in`).
  - Updated `jobAddress()` and `siteJobUrl` handling in `apps/extension/src/background/site-run.ts` so Instahyre keeps its Angular scope lookup while Naukri/Foundit use verified same-origin HTTPS job URLs directly.
  - Added `naukri` and `foundit` entry points in `apps/extension/build.mjs`.
  - Replaced the Instahyre-only box in `apps/extension/src/popup/popup.html` and `apps/extension/src/popup/popup.ts` with dynamic `renderSites()` rendering Connect/Disconnect cards for every available site.
- **Content scripts:** Added `apps/extension/src/content/board-site.ts` (pure DOM/matching helpers + `startBoardSite(site)` runner), plus thin entry points `apps/extension/src/content/naukri-main.ts` and `apps/extension/src/content/foundit-main.ts`.
- **Guard preserved:** Left `NO_TOOL_HOSTS` (`apply-sites.ts`) untouched so generic page autofill does not collide with the dedicated `site-apply` scripts.

### 3. LinkedIn discovery includes all Apply types (not only Easy Apply)
- Removed `f_AL: 'true'` from `linkedInSearchUrl()` in `apps/api/src/modules/extension/linkedin-discover.service.ts` so search discovery returns both Easy Apply and company/external Apply postings.
- Set `anySite: true` in `linkedInNextRules` in `apps/extension/src/background/index.ts` so **Fill next job** also selects non-Easy-Apply jobs.

### 4. Automated LinkedIn Apply on directly opened jobs (when auto-apply is enabled)
- Updated `apps/extension/src/content/linkedin-main.ts` to compute `autoHere = alone || (status.auto && status.autoNow)`.
  - Previously, directly opened jobs (`alone === false`) always rendered manual **"Fill this form"** / **"Apply for me"** buttons even with `status.auto === true`.
  - Now, when auto-apply is turned on and limits allow (`status.auto && status.autoNow`), directly opened jobs that pass rules (`!excluded`, `!needsVisa`, `fit >= GOOD_FIT`) automatically trigger Easy Apply (`fill()`, which already clicks Submit when `status.auto` is true) or `linkedInCompanyApply` with `auto: true` (or `linkedInKeep` when `!facts.canApply`).
  - When auto-apply is off, manual buttons remain unchanged.

---

## Coding Patterns Followed
- **Pure logic + thin entry points:** `board-site.ts` separates pure DOM/eligibility/scoring helpers from `startBoardSite(...)`, matching `instahyre.ts` / `instahyre-main.ts`.
- **Privacy boundary:** Job descriptions stay in the browser; fit, eligibility, and keyword rules run client-side via shared pure modules (`checkEligibility`, `keywordProblem`, `scoreByRules`).
- **Safety / idempotency:** Calls `siteSubmit` before clicking Apply, verifies confirmation on the page, and triggers a 24h hold on login/CAPTCHA/warning notices.
- **No unnecessary schema churn:** Reused `perPlatformDailyCap` and `SiteApplying` instead of adding new migrations.
- **Co-located Vitest specs:** Updated existing specs and added `board-site.spec.ts` matching repo fixture style.

---

## Tests & Verification Run

All run inside `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-limits-sites-linkedin` (Node `v23.3.0`):

1. **Extension**
   - `npx tsc --noEmit -p apps/extension/tsconfig.json` → **0 errors**
   - `npx vitest run --root apps/extension` → **25/25 files passed (232/232 tests)**
   - `node apps/extension/build.mjs` → **Built cleanly** (`instahyre.js`, `naukri.js`, `foundit.js`, `linkedin.js`, `background.js`, `popup.js`, etc.)

2. **API**
   - `npx vitest run --root apps/api src/modules/autopilot/automation-controls.spec.ts src/modules/billing/plan.service.spec.ts src/modules/extension/site-apply.spec.ts src/modules/extension/linkedin-discover.spec.ts src/modules/extension/page-apply.spec.ts` → **5/5 files passed (66/66 tests)**
   - `npm run db:generate --workspace=apps/api` (in main checkout, to pick up PR #88's `site_profiles.partial`) + `npx tsc --noEmit -p apps/api/tsconfig.json` → **0 errors**

3. **Web**
   - `npx vitest run --root apps/web src/components/app/job-sites-view.test.tsx src/components/app/easy-apply-section.test.tsx src/components/app/linkedin-view.test.tsx` → **3/3 files passed (19/19 tests)**
   - `npx tsc --noEmit -p apps/web/tsconfig.json` → **0 errors**

### Updated / Added Test Files
- `apps/api/src/modules/autopilot/automation-controls.spec.ts` (1000 ceiling)
- `apps/api/src/modules/billing/plan.service.spec.ts` (self-hosted 1000 cap)
- `apps/api/src/modules/extension/site-apply.spec.ts` (Naukri/Foundit enabled, custom `perPlatformDailyCap`, 1000 max)
- `apps/api/src/modules/extension/linkedin-company-apply.spec.ts` (`KEEP_PER_DAY` 1000 ceiling)
- `apps/api/src/modules/extension/linkedin-discover.spec.ts` (no `f_AL=true`)
- `apps/extension/src/background/site-run.spec.ts` (Naukri/Foundit `jobAddress` validation)
- `apps/extension/src/content/board-site.spec.ts` (new: signed-in detection, card parsing, fit check, profile read stripping pay/edit text, claim-before-click submit, warning stop)

---

## Known Caveats & Next Steps for Claude
1. **Naukri & Foundit live DOM verification:** `board-site.ts` selectors are verified against fixture DOMs only. Before unattended use on live logged-in accounts, confirm card, job description, Apply button, question drawer, profile, and confirmation selectors on real `www.naukri.com` and `www.foundit.in` pages (same caveat already documented in `apps/extension/README.md` for Instahyre's question modal).
2. **Time-gap ceilings vs 1000/day:**
   - `linkedinMinGapSeconds` still has `min: 120` (max ~720/day even with a 1000 daily cap).
   - `site-apply.service.ts` still uses a fixed `GAP_MS = 4 * 60_000` (max ~360/day).
   - Make both user-configurable if 1000/day actually needs to complete within 24 hours.
3. **Full CI checks not run locally:** Playwright browser tests, ESLint across all workspaces, and `next build` were not run in this session (GitHub Actions CI will run them on push/PR).
4. **Local DB migration reminder:** If running the local app against `main` after PR #88 was merged, apply migration `0085_site_profile_partial`, rebuild/reload the Chrome extension (adds `idle` permission plus `naukri.js`/`foundit.js`), and restart API/web.
