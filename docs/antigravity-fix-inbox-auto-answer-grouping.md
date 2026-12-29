# antigravity/fix-inbox-auto-answer-grouping

## Problem
- Clearly auto-answerable questions stayed stuck in Inbox:
  - `"When can you join?"` (missed by `RE_NOTICE`).
  - `"Please provide your full legal name as it appears on your passport..."` (blocked solely by `\bpassport\b` in `user-only.ts`).
  - `"If available immediately, what was your last working day in the previous organisation?"` (not skipped when `noticePeriodDays > 0`).
  - Optional `extra.state` wasn't read for `"State of Residence"`.
- Inbox grouping only merged exact canonical strings, showing duplicate cards (e.g. `"Why ExampleCo?"` and `"Why do you want to work at ExampleCo?"`), and `settleOthers()` didn't settle equivalent wordings via similarity score.

## Changes
- `apps/api/src/common/form-rules/user-only.ts`: Allow `full legal name as it appears on your passport` when it does not ask for passport numbers/copies/expiry or citizenship/visa/work eligibility.
- `apps/api/src/modules/profile/answer-resolver.ts`:
  - Broadened `RE_NOTICE` to cover `"When can you join?"` / `"When are you available to join?"` / `"joining time/availability/timeline"`.
  - Answered `"If available immediately..."` with `"Not applicable"` for text/textarea when `noticePeriodDays > 0`.
  - Added optional `extra.state` lookup for `state of residence` / `state` / `province`.
  - Canonicalized `"Why do you want to work at <company>?"` / `"What excites you about <company>?"` → `"why <company>"`.
  - Exported `questionSimilarity(a, b, companyA?, companyB?)` (0–1 score with qualifier and distinct-company guards).
- `apps/api/src/modules/inbox/dto/inbox-response.dto.ts` & `inbox.service.ts`:
  - Added `matchScore` (0–100%) and `variants` to `InboxQuestionGroupDto`.
  - Added a second similarity pass (`>= 78%`) in `groups()` and `settleOthers()` so duplicate phrasings collapse into one card and answering once settles all equivalents.
- `apps/web/src/components/app/waiting-questions.tsx`: Display grouped wording count + match percentage and alternate phrasings.
- Regenerated `apps/api/openapi.json` and `packages/shared/src/api-types.ts`.
- Added unit tests in `answer-resolver.spec.ts` and `inbox.service.spec.ts`.

## Verification
- API & Web TypeScript checks, ESLint, OpenAPI generation, and Vitest suites passed in the worktree.
