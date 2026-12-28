# LinkedIn Easy Apply Auto-Advance (Never Stall After Submit or Unknown Questions)

Branch: `antigravity/linkedin-auto-advance`

## Root Cause
- After `pressSubmit()` or manual submit (`follow()`), `easy-apply-main.ts` displayed `"Sent, and recorded in QwikApply."` with a **Fill next job** button and stopped (or closed the background tab and rested until the next 5-minute alarm).
- After `question_unanswered` (or other non-wall stops like `form_changed`/`resume_unavailable`), `easy-apply-main.ts` saved the questions to Inbox and stopped on that job instead of dismissing the modal and moving on.

## Changes
- `apps/extension/src/content/easy-apply.ts`: added `closeEasyApplyModal(doc, sleep)` which closes sent notices, dismisses Easy Apply modals, and clicks **Discard** if LinkedIn prompts to save a draft (never touches captcha/warning/login blockers).
- `apps/extension/src/content/next-job.ts`: exported `advanceJob = () => go(false)`.
- `apps/extension/src/content/easy-apply-main.ts`: when `autoContinue` (`status.auto && (alone || status.autoNow)`) is active, automatically advances to the next job (`passOver(jobUrl)` when `alone`, `advanceJob()` in the user's open tab) after `submitted`, `question_unanswered` (after saving to Inbox), non-wall stops, and non-wall errors. Hard blockers (`captcha`, `warning`, `login_wall`, `unconfirmed`) still always stop and hold.
- `apps/extension/src/content/easy-apply.spec.ts`: unit tests for `closeEasyApplyModal()`.

## Note on Parallel LinkedIn Tabs
LinkedIn Easy Apply runs sequentially in one tab per user (and respects `linkedinMinGapSeconds` and `pg_advisory_xact_lock`) to avoid account locks; external company-site jobs already run in parallel in the backend ATS runner.

## Verification
- `tsc -p apps/extension/tsconfig.json --noEmit`
- `cd apps/extension && npx vitest run`
- `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
