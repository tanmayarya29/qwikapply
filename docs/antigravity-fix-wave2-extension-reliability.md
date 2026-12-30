# Antigravity handoff: Wave 2 — extension reliability, SPA races & DTO clamping

Branch: `antigravity/fix-wave2-extension-reliability`

## Fixes included
- `apps/extension/src/content/autofill.ts`:
  - Mark fields `seen` only after `fetchAnswers()` succeeds so transient API errors don't permanently skip them.
  - Clamp outgoing field descriptors (`fields <= 200`, `key <= 300`, `label <= 1000`, `options <= 300 x 300 chars`) to match NestJS DTO validation.
  - Add max-wait ceiling (`debounceMs * 3`) and `if (!doc.body)` guard in `watchForNewFields()`.
- `apps/extension/src/content/dom.ts`:
  - Clamp `selectOptions()` and `readComboboxOptions()` to 300 items of `<= 300` chars.
  - Use a `WeakMap<Node, number>` for unique shadow-root radio group IDs.
- `apps/extension/src/content/page.ts`:
  - Traverse same-origin `IFRAME.contentDocument` inside `buttons()`.
- `apps/extension/src/content/apply-flow.ts`:
  - Read `opts.url` dynamically via getter and reset `started`/`items` on SPA URL change.
  - Re-render panel when `claimSubmit()` rejects so UI doesn't stick on `'Sending…'`.
- `apps/extension/src/content/easy-apply-main.ts`:
  - Call `passOver(jobUrl)` instead of `end('done')` when an auto-apply job fails `pageProblem()`.
- `apps/extension/src/content/linkedin-main.ts`:
  - Guard `too_soon` retry timeout and `signInState` polling loop against concurrent SPA navigations.
- `apps/extension/src/content/instahyre-flow.ts` & `apps/extension/src/content/instahyre-main.ts`:
  - Remove `fallback.company` when verifying modal identity against the clicked card.
  - Only block screening submission on **required** unanswered fields.
  - Return `end: 'empty'` (10-min retry) instead of `'stopped'` (3-hour lockout) on transient `signedIn() === null`.
- `apps/extension/src/content/board-site.ts`:
  - Require `t.descriptor.required` for unanswered screening questions.
  - Drop bare `/\bapplied\b/i` false positives in `appliedRe`.
  - Return `end: 'empty'` on transient `null`/profile-read/error paths instead of triggering 3-hour lockouts.
- `apps/extension/src/content/workday-account.ts`:
  - Handle `resumed = true` after redirect so vault login state doesn't stay stuck in `'trying'`/`'new'`.
- `apps/extension/src/content/account-flow.ts`:
  - Wrap `watchSignUp()` in `try/catch/finally` and remove `click`/`submit` listeners cleanly.

## Verification
- Extension: `tsc --noEmit` + `vitest run` (all 27 suites).
