# Fix Inbox Blockers (Greenhouse Security-Code Race & Conditional Notice Follow-Ups)

- **Branch:** `antigravity/fix-inbox-blockers`
- **Live Inbox breakdown (153 open items):**
  - `captcha`: 105 (52 Ashby, 53 Lever, 0 Greenhouse) — not bypassed or auto-solved; users must complete these directly in Chrome.
  - `info / fill_failed`: 11 (3 `How did you learn`/`Where have you learned` variants fixed by PR #111 + `learned` below; 2 Kaseya notice; 2 SurveyMonkey fixed salary; 1 Motive School; 1 GoHighLevel Current location; 1 Konovo privacy; 1 Veeva transcript).
  - `info / security_code`: 8 (Roku, DoorDash ×4, ZoomInfo, SAIGroup, MongoDB). Timeline proved concurrent Roku submissions fired 4ms apart (`15:15:26.393` and `15:15:26.397`); both fetched the exact same newest emailed security code, so the second run failed with `security_code` again and falsely reported *"We couldn't read the code from your connected Gmail in time."*
  - `question`: 4 (including Motive's *"If you are currently serving your notice period, when would be your last working day?"*).

## Changes
- `apps/api/src/modules/gmail/gmail.service.ts`
  - Added short-lived (10 min) in-memory `claimedCodes` map per `userId:code` plus optional `excludeCodes` filter on `waitForSecurityCode()` / `scanApiForSecurityCode()` / `scanImapForSecurityCode()` so concurrent submissions for the same company never steal the same security code.
- `apps/api/src/modules/automation/ats-runner.service.ts`
  - Keep `enterSecurityCode()` single-attempt (never loops on rejected codes), and report an honest message when a code was read and rejected by the site instead of blaming Gmail.
- `apps/api/src/modules/profile/answer-resolver.ts`
  - Added `learned` to `HEARD_CANON` (`"Where have you learned about Samsara?"` → `"how did you hear about this job"`).
  - Derived `"Not applicable"` for conditional `"If you are currently serving your notice period..."` questions when the user's saved `serving notice period` answer is `No`.
- Tests added in `known-answers.spec.ts` and `gmail.service.spec.ts`.
