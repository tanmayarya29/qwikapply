# Issues #97 & #98 — Pending Needs-Input Autofill & Saved LinkedIn Banner Action

- **Branch:** `antigravity/fix-issues-97-98`
- **Issue #97:** Include safe pending `needs_input` reasons (`requires_extension`, `captcha`, `fill_failed`, `question_unanswered`, `user_only_questions`) in `ExtensionTasksService.listTasks()` while keeping `submitAttemptedAt: null`. When the user opens one of these pending job URLs directly in Chrome, the extension recognizes it and auto-fills profile/saved answers (leaving CAPTCHAs, legal/consent checkboxes, and Submit strictly to the user).
- **Issue #98:** Add an **Open the form** button alongside **Fill next job** when `linkedin-main.ts` auto-saves an external job whose host is not one of the direct-submit ATS boards (`facts.canApply === false`).

## Verification
- API `extension.spec.ts` + `tsc --noEmit`
- Extension `tsc --noEmit`, Vitest, and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
