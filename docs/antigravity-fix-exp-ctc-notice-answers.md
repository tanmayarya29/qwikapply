# antigravity/fix-exp-ctc-notice-answers

## Problem
- Extension `POST /api/v1/extension/answers` only passed `companyName` and `resumeFacts` into `resolveAnswer()`, omitting `resumeText`, `resumeSkills`, `resumeCompanies`, `preferredLocations`, and job location/countries.
- Yes/No technology experience questions (e.g., `"Do you have experience working with cloud platforms such as AWS, GCP, or Azure?"`, `"Do you have hands-on experience developing LLM-powered applications...?"`) were not resolved deterministically from the resume.
- `matchNumberOption()` returned `null` on shared salary bracket boundaries (e.g., `4000000` in both `3,000,000 - 4,000,000 INR` and `4,000,000 - 5,000,000 INR`), `CURRENT_PAY_CANON` missed `last`/`recent`/`previous`/`full`/`amount`/`example`, `convertPayUnit()` refused to convert INR amounts without explicit `INR` text when the profile currency is `INR`, and `extra.currentSalary` was unsupported.
- `noticePeriod()` always emitted `"30 days"` for text fields even for users who prefer plain numeric days (`"30"`).

## Changes
- `apps/api/src/modules/extension/extension-tasks.service.ts`: Pass `rawText`, `resumeSkills`, `resumeCompanies`, `preferredLocations`, `jobLocation`, and `jobCountries` into `resolveAnswer()`.
- `apps/api/src/modules/profile/derived-answers.ts`: Add resume-grounded `hasTechExperience()` rule for Yes/No skill/cloud/AI experience checks (`or`/`such as` matches any evidenced tech; `and` requires all named techs; never invents `No` or unlisted `Yes`).
- `apps/api/src/common/form-rules/option-match.ts`: Add opt-in `{ preferUpperOnBoundary: true }` to break contiguous salary range boundary ties using the half-open `[lo, hi)` convention when exactly one range starts at `n` (generic calls remain `null` on ambiguity).
- `apps/api/src/modules/profile/answer-resolver.ts`:
  - Support opt-in `extra.noticePeriodDigitsOnly` so text notice-period fields emit `"30"` (or `"0"`) without `" days"`.
  - Support opt-in `extra.currentSalary` via shared `formatPay()` helper.
  - Broaden `CURRENT_PAY_CANON` / `EXPECTED_PAY_SYN_CANON` and allow `convertPayUnit()` to use `profile.salaryCurrency === 'INR'` as the INR signal (foreign currencies still blocked).
- Added unit tests in `form-rules.spec.ts`, `derived-answers.spec.ts`, `answer-resolver.spec.ts`, and `qa-matcher-wiring.spec.ts`.

## Verification
- API TypeScript check (`tsc --noEmit`) and targeted Vitest suites passed in the worktree.
