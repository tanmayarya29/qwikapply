# Fix High-Severity Backend API Audit Findings

Branch: `antigravity/fix-api-audit-high`

## Changes
- `apps/api/src/modules/profile/answer-resolver.ts`: allowlist valid ISO country codes in `countryCode()`.
- `apps/api/src/modules/profile/derived-answers.ts`: exclude US state abbreviations (`STATE_ABBRS`) in `isCountryName()` so `"San Francisco, CA"` is not misread as Canada.
- `apps/api/src/modules/gmail/gmail.service.ts`: wrap `conn.end()` in `try/finally` in `checkOTPviaIMAP` & `getLatestMessage`, use header-only UID search in `getLatestMessage`, switch all 5 decode sites from `base64` to `base64url`, and normalize header lookups with `.toLowerCase()`.
- `apps/api/src/modules/personal-answers/personal-answers.service.ts`: serialize read-modify-write mutations under per-user Postgres advisory transaction lock (`withLock`/`openWith`/`writeWith`) and guard `release()`'s `inboxItem.updateMany` with `userId` and `status: 'open'`.
- `apps/api/src/modules/gov-jobs/gov-jobs.service.ts`: harden `fetchPdf()` with `redirect: 'manual'`, per-hop `assertPublicHttpUrl`, `Content-Length` check, and streaming `MAX_PDF` byte cap.
- `apps/api/src/modules/extension/extension-tasks.service.ts`: catch `P2002` on concurrent `application.create` in `saveJob()` and re-read the existing row.
- `apps/api/src/modules/automation/ats-runner.service.ts`: guard `telegramCodes.ask()` with remaining wait budget and handle `telegramCodes.take(id)` rejection.
- `apps/api/src/modules/extension/easy-apply.service.ts`: gate `hold()` and `createQuestionItem()` behind `SUBMITTABLE_STATUSES.includes(app.status)`, and enforce `settings.paused` + `isWithinActiveWindow(settings, now)` in `claimSubmit()`.
- `apps/api/src/modules/extension/site-apply.service.ts`: gate `hold()`, `createQuestionItem()`, and `submitAttemptedAt: null` reset behind `SUBMITTABLE_STATUSES.includes(app.status)`.
- `apps/api/src/modules/extension/linkedin-company-apply.service.ts`: enforce `pausedAgents`, `linkedinHoldUntil`, and `isWithinActiveWindow(settings, now)` in `mayActAlone()` (imported from `../autopilot/autopilot-policy`).
- Added regression tests in `derived-answers.spec.ts` and `gmail.service.spec.ts`.
- Added retroactive doc `docs/antigravity-generic-gov-agent.md` for PR #101.

## Verification
- Targeted Vitest suite (`profile/`, `gmail/`, `personal-answers/`, `gov-jobs/`, `extension/`, `ats-runner.spec.ts`)
- `npx --workspace=apps/api tsc --noEmit`
