# Antigravity handoff: Wave 1 — critical queue starvation, infinite loop, security & answer accuracy

Branch: `antigravity/fix-wave1-critical-safety`

## Fixes included
### Queue starvation & infinite loops
- `apps/api/src/modules/automation/autopilot-scheduler.service.ts`:
  - `processUser()`: add `archivedAt: null` and exclude already-open/dismissed approval items in SQL before `take` so they never starve rows beyond top 100; use `createdAt` instead of `updatedAt` for `awaitingAi` so periodic rules re-scoring cannot stall approvals forever.
  - `resumeParked()`: add `archivedAt: null` and SQL inbox filter (`none: open`, `some: answered question|approval`) before `take: 50`.
- `apps/api/src/modules/applications/retry-policy.ts` & `apps/api/src/modules/scraper/scraper.service.ts`:
  - Exclude `archivedAt != null`, inactive jobs (`job.isActive: false`), and terminal errors (`closed`, `404`, `expired`, `removed`, `not_found`, `no longer`) from `retryCandidateWhere()` and `standBy()`.
- `apps/extension/src/background/index.ts`:
  - `govRunNext()`: mark processed IDs in `skippedIds` for both `'applied'` and `'skipped'` to prevent looping between jobs 1 and 2.

### Security & privacy leaks
- `apps/api/src/modules/automation/orchestrator.service.ts`: emit `shapeApplication()` with `APPLICATION_INCLUDE` instead of raw `resume: true` over `applicationUpdated` WebSocket.
- `apps/api/src/modules/auth/auth.service.ts`: enforce `mayRegister(email)` in Google OAuth (`validateGoogleUser`) and lowercase/case-insensitive email lookups in `register()`, `login()`, and `validateGoogleUser()`.
- `apps/api/src/modules/audit/audit.service.ts`: recursively redact forbidden keys in nested objects/arrays inside `sanitizeMeta()`.
- `apps/api/src/modules/telegram/telegram.service.ts`: read `telegramChatId` from DB in `sendAlert()` and `getUserIdByChatId()` so unlink/relink propagates immediately across `api` and `worker` processes.
- `apps/api/src/modules/extension/linkedin-company-apply.service.ts`: enforce `linkedin_easy_apply` `featureSwitch` and `linkedinConsentAt` inside `mayActAlone()`.
- `apps/api/src/modules/recruiter-emails/recruiter-email-autopilot.ts` & `apps/api/src/modules/extension/linkedin-reach.service.ts`: inspect both `location` and `description` in `isStrictPlace()`.

### Inbox, answer accuracy & recruiter-email starvation
- `apps/api/src/modules/inbox/inbox.service.ts`: pass source company name into `settleOthers()` and block cross-company fuzzy matches on company-specific questions; raise `openQuestionItems()` cap to 500 with `{ id: 'desc' }` tie-breaker.
- `apps/api/src/modules/personal-answers/personal-answers.ts`: pass `livesThere` to `standingAnswer()`; tighten `OPTION_NO_SPONSOR` and guard `saysOf()` against `"not eligible without sponsorship"`.
- `apps/web/src/components/app/waiting-questions.tsx`: treat `q.multiple` checkbox groups as explicit-save inputs so they don't auto-submit and lock mid-selection.
- `apps/web/src/components/app/profile-form.tsx` & `apps/api/src/modules/profile/application-profile.service.ts`: send `null` when clearing `firstName`/`lastName`/`remotePreference`/`earliestStartDate` and avoid `new Date(null)` (`1970-01-01`).
- `apps/api/src/modules/recruiter-emails/recruiter-email-sender.ts`: query `active` emails separately from due `approved` (`nextSendAt <= now`) so un-due rows never starve replies/opt-outs/follow-ups.

## Verification
- API: `tsc --noEmit` + targeted vitest suites (`automation`, `applications`, `auth`, `audit`, `telegram`, `extension`, `inbox`, `personal-answers`, `profile`, `recruiter-emails`).
- Extension: `tsc --noEmit` + `vitest run`.
- Web: `tsc --noEmit` + ESLint on modified files.
