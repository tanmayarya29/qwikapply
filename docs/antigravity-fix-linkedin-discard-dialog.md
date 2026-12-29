# LinkedIn Stacked Save/Discard Dialog Fix (`antigravity/fix-linkedin-discard-dialog`)

## Root Cause
When closing an unanswered Easy Apply form (e.g. `Apply to iMerit`), LinkedIn **stacks** a second dialog (`Save this application?` with `Discard` | `Save`) on top of the Easy Apply modal (often as `[role="alertdialog"]` or a second `[role="dialog"]` after the form in DOM order).
- `findModal(doc)` uses `.find(...)` (returning the **first/underneath** dialog) and did not include `[role="alertdialog"]`, so `closeEasyApplyModal()` never saw the `Discard` button and stalled permanently.

## Fix
- **`apps/extension/src/content/easy-apply.ts`**: Added `findDiscardButton(doc)` which scans all visible dialogs (`[role="alertdialog"]`, `[role="dialog"]`, `[aria-modal="true"]`, `dialog[open]`, `.artdeco-modal`) in reverse DOM order (topmost first) matching `SAVE_PROMPT_RE`. `closeEasyApplyModal()` now clicks `Discard` immediately if the prompt is already stacked open, and polls `findDiscardButton(doc)` across all dialogs after clicking `Dismiss`.
- **`apps/extension/src/content/easy-apply.spec.ts`**: Added stacked `[role="alertdialog"]` regression tests (both after pressing Dismiss and when already open).

## Verification
- Extension `tsc --noEmit` + full `vitest` suite + `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
