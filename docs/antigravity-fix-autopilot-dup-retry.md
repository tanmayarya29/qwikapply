# Antigravity handoff: stop autopilot retry loop on duplicate-role conflicts

Branch: `antigravity/fix-autopilot-dup-retry`

## Root cause
`AutopilotSchedulerService.act()` caught `ConflictException` from `enqueueApply()` and logged `"Autopilot skipped enqueue..."` without changing status, so duplicate listings (`"You already applied for this role. The company lists it more than once."`) stayed `matched` and retried every 5 minutes.

## What changed
- `apps/api/src/modules/automation/autopilot-scheduler.service.ts`: on a `ConflictException` matching `/already applied|lists it more than once/i`, marks the `matched` application as `skipped` (`lastError: 'duplicate_role'`) and records a `SKIPPED` timeline note. Other conflicts (like `"in progress"`) remain untouched.
- `apps/api/src/modules/automation/autopilot-scheduler.spec.ts`: verifies duplicate-role conflicts are skipped with a timeline entry while generic conflicts are not.

## Live DB cleanup (not in git)
- Reset 15 stuck headless ATS `needs_input` rows (`timeout`, `resume_missing`, and `question_unanswered` with no open inbox item) back to `matched` so autopilot immediately re-enqueues them.
- Did not touch `captcha` rows (user-only in browser) or `job_preferences.abroadIfSponsored`.

## Verification
- API: `tsc --noEmit` and `vitest run src/modules/automation/autopilot-scheduler.spec.ts`.
