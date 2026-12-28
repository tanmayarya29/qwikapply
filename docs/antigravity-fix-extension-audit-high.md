# Fix High-Severity Extension Audit Findings & Inbox Filters

Branch: `antigravity/fix-extension-audit-high`

## Changes
- `apps/extension/src/content/linkedin-main.ts`: ensure autonomous runs (`alone === true`) call `passOver(url)` or `autoEnd` on catch, stray modal, disabled Easy Apply, or loop timeout instead of hanging.
- `apps/extension/src/content/easy-apply-main.ts`: call `linkedInHold` (for non-login blockers) and `autoEnd('stopped')` when `detectBlocker()` triggers while `alone`.
- `apps/extension/src/content/next-job.ts`: end autonomous runs (`autoEnd('stopped')`) if `passOver()`/`go()` hits an open modal while `alone`.
- `apps/extension/src/background/index.ts`: enforce `https:` on non-localhost `apiBase`, clear stale runs and proceed immediately in `autoStart()`, wrap `api('/extension/easy-apply')` and `openRun()` cleanly, handle LinkedIn SPA URL changes even while `tab.status === 'loading'`, and resume `govRunStart` from `permissions.onAdded` via `govStarting`.
- `apps/extension/src/popup/popup.html` & `popup.ts`: move `#liStartNow` outside `#discover` so it stays visible even if `renderDiscover()` throws; set/clear `govStarting` around `chrome.permissions.request`.
- `apps/extension/src/content/instahyre-flow.ts`: lowercase `card.key` match against `j.title`/`j.company` and poll for the `Recommended jobs` tab.
- `apps/extension/src/content/board-site.ts`: narrow `applied` checks on cards and post-submit confirmations to status/badge/toast elements (avoiding false matches on titles like `"Applied Scientist"`), and remove generic `[class*="question"]`.
- `apps/extension/src/background/site-run.ts`: round-robin site cursor (`siteCursor`) and per-site `siteSeen:${site}` keys.
- `apps/extension/src/content/workday-account.ts`: add `input[type="password"]` fallback, narrow `consentBox` fallback to consent/terms labels, and recognize Workday bottom-navigation/submit buttons in `hasAppForm`.
- `apps/extension/src/content/gov-form.ts`: support `image/png` in `accepts()` and catch `govFile` fetch errors per field.
- `apps/web/src/app/(app)/inbox/page.tsx`: add **To finish** (`login`) and **Quick checks** (`captcha`) filter pills; stop showing empty state on `question` when `<WaitingQuestions />` renders above.
- `apps/web/src/components/app/easy-apply-section.test.tsx` & `apps/web/src/lib/automation-controls.test.ts`: update stale `max: 25` mocks to `1000`.

## Verification
- Extension `tsc --noEmit`, full Vitest suite, and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
- Web `tsc --noEmit` and targeted Vitest (`easy-apply-section.test.tsx`, `automation-controls.test.ts`)
