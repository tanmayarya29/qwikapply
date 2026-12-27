# Senior Review Engineer Fixes

- **Branch:** `antigravity/review-fixes`
- **Source:** Automated review of PRs `#109`, `#111`, `#113`, `#115`, `#117`, and `#119` on `main`.

## Fixed Issues
### High Severity
1. **Gov auto-apply queue early stop** (`background/index.ts`, `gov-jobs.service.ts`): Snapshotted the active `queue` into `StoredGovRun` when starting from open (unsaved) jobs so flipping job 1 to `'applying'` doesn't drop jobs 2–25 on **Skip & next**. Also required `https:` in `GovJobsService.queue()`.
2. **`closePopups()` over-matching page chips** (`instahyre.ts`): Scoped fallback strictly to modal/dialog containers and matched exact `CLOSE_POPUP_RE` (removed `t.includes('×')`), leaving page-level filter chips like `"Backend ×"` untouched.
3. **`HEARD_CANON` colliding skill questions** (`answer-resolver.ts`): Required `about` or explicit `(this|the|our) (job|role|position|opening|opportunity|company)` so `"Where did you learn Python?"` never maps to `"how did you hear about this job"`.
4. **`convertPayUnit()` USD→LPA guard** (`answer-resolver.ts`): Required explicit INR signal on the source before converting INR→LPA and rejected any foreign currency token on either side in both directions.

### Medium & Low Severity
5. **Workday `password_policy` retry** (`workday-account.ts`): Prompts user to update draft password in **My logins** instead of looping on the same rejected draft.
6. **Workday premature `kind === 'none'` & listener cleanup** (`workday-account.ts`): Waits strictly for `kind === 'application'` before marking signed-in/created, cleans up click/submit listeners, guards watcher transitions with `busy`/`round`, and tightens `INVALID_RE`.
7. **Instahyre `findApplyButton()`, `readOpenJob()`, and `readCards()` fallback** (`instahyre.ts`): Tightened `.btn-primary.new-btn` matching (excludes `filter`/`changes`/`external`), required `#job-description` text (`>= 40` chars) before running experience filtering, and ensured fallback card box holds only one `.btn-interested`.
8. **Gmail `claimedCodes` stop/expiry/hash** (`gmail.service.ts`): Checks `opts.stop?.()` before claiming, checks expiry in `skip()`, and stores SHA-256 hashes instead of plaintext codes.
9. **Gov queue sender/permission/double-click guards** (`background/index.ts`, `gov-form-main.ts`, `popup.ts`): Validates sender tab on `govRunStart`/`govRunNext`, requests permissions for all queued origins and checks the return value, adds `busy` guard & correct retry action in `gov-form-main.ts:next()`.
10. **Expected salary unification + pay modifiers** (`answer-resolver.ts`): Unified `EXPECTED_PAY` & `EXPECTED_PAY_SYN_CANON` keys under `salary expectations`, added `base`/`gross`/`net`/`bonus`/`equity` modifiers, and checked exact saved Q&A match before derived conditional serving-notice fallback.
11. **LinkedIn `findModal()` & `readJobPage()`** (`easy-apply.ts`): Scoped `.artdeco-modal` to Easy Apply / Apply-headed modals and anchored trailing `$` on `on (the )?company (web)?site`.
12. **`scripts/run-local.sh`:** Runs Playwright binary check inside `apps/api`.

## Verification
- API targeted Vitest (`gmail`, `profile`, `gov-jobs`, `ats-runner`) + `tsc --noEmit`.
- Extension `tsc --noEmit`, full Vitest suite (26 files), and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`.
