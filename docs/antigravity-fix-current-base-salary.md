# antigravity/fix-current-base-salary

## Problem
- With `extra.currentSalary` set to total CTC (`3800000`), `salary()` returned total CTC even for `"current fixed"`, `"current base"`, `"bonus/stock/RSU"`, and `"breakdown"` questions before `fromQA()` could answer them.
- Expected fixed/base questions similarly received expected total CTC (`salaryExpectation`).

## Changes
- `apps/api/src/modules/profile/answer-resolver.ts`:
  - Skip `salary()` for bonus/stock/RSU/equity/breakdown/component questions without `total` so `fromQA()` supplies the full breakdown.
  - Route `current` + `fixed`/`base`/`basic` (without `total`/`overall`/`variable`) to optional `extra.currentBaseSalary` (else `null` → `fromQA()`).
  - Kept expected salary behavior unchanged so `"What are your fixed salary expectations?"` still resolves `salaryExpectation` cleanly.
- `apps/api/src/modules/profile/answer-resolver.spec.ts`: Added unit tests covering total CTC, `Fixed + variable`, current fixed/base in INR & LPA, and bonus/RSU breakdown.

## Verification
- `tsc -p apps/api/tsconfig.json --noEmit` and `src/modules/profile/` Vitest suite passed in the worktree.
