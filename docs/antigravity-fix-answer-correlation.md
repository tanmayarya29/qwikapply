# Fix Answer Correlation, Repetitive Questions, and Default Questions

- **Branch:** `antigravity/fix-answer-correlation`
- **Root causes found on live data (`qa_bank`: 231 rows, `inbox_items`):**
  1. `sameMeaning()` in `answer-resolver.ts` only canonicalized `postal code` and basic `expected salary` phrasings. Company-specific `How did you hear about <Company>?`, `notice period`, `serving notice period`, `English fluency`, and `current/expected CTC` variants were stored as separate keys and asked repeatedly across companies.
  2. `RE_NOTICE` matched `"Are you currently serving your notice period?"`, risking returning `"30 days"` instead of letting the user's saved Yes/No answer resolve it.
  3. `fromQA()` used raw token Jaccard (`>= 0.8`) with filler words included, missing paraphrases like `"If you are currently employed, are you serving your notice period?"` vs `"Are you currently serving your notice period?"`, and could not convert unambiguous INR↔LPA figures.
  4. `factAnswer()` in `personal-answers.ts` rejected `checkbox` fields (`f.fieldType !== 'select' && f.fieldType !== 'radio'`), so saved `over18: true` was never used on `"Are you at least 18 years old?"` checkboxes.
  5. `DiscoveredQuestionsService.normalizeQuestion()` only lowercased text (didn't reuse `questionIdentity`), creating duplicate discovered-question rows.
  6. `qAEntry.findMany(...)` queries in `ats-runner.service.ts`, `inbox.service.ts`, and `extension-tasks.service.ts` had no `orderBy`, so older answers could win ties over newer ones.

## Changes
- `apps/api/src/modules/profile/answer-resolver.ts`
  - Extended `sameMeaning()` for `how did you hear about this job`, `serving notice period`, `notice period`, `fluent in english`, and modifier-preserving `current salary` / `expected salary` keys (keeps `fixed`/`total`/`monthly`/`hourly`/`lpa`/`inr`/`usd`/`eur`/`gbp` and `job in ...` distinct).
  - Added `RE_SERVING_NOTICE` guard in `fromProfile()` so serving-notice questions never receive `noticePeriodDays`.
  - Upgraded `fromQA()` with stop-word-stripped, synonym-folded content-token Jaccard (`>= 0.78`, `>= 2` shared tokens) behind `sameQualifiers()` safety checks, plus unambiguous INR↔LPA conversion (`convertPayUnit()`).
- `apps/api/src/modules/personal-answers/personal-answers.ts`
  - Allowed `isChoiceOrButtons(f)` and `over18 === true` checkboxes in `factAnswer()`.
- `apps/api/src/modules/automation/discovered-questions.service.ts`
  - Reused `questionIdentity(text, null)` for deduplication.
- `apps/api/src/modules/automation/ats-runner.service.ts`, `apps/api/src/modules/inbox/inbox.service.ts`, `apps/api/src/modules/extension/extension-tasks.service.ts`
  - Added `orderBy: { updatedAt: 'desc' }` when loading saved `qAEntry` rows.
- Tests added in `known-answers.spec.ts` and `personal-answers.spec.ts`.

## Verification
- Targeted Vitest run (9 files, 407 tests): all passed.
  - `answer-resolver.spec.ts`, `known-answers.spec.ts`, `wrong-answers.spec.ts`, `derived-answers.spec.ts`, `saved-answers.spec.ts`, `personal-answers.spec.ts`, `inbox.service.spec.ts`, `ats-runner.spec.ts`, `open-questions.spec.ts`
- `npx --workspace=apps/api tsc --noEmit`: passed.
