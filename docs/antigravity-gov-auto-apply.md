# Government Jobs Auto-Apply Queue

- **Branch:** `antigravity/gov-auto-apply`
- **Goal:** Let users start an automated queue across official government portals straight from the extension popup, auto-opening each job and auto-filling every page with saved details/documents + the ReAct/HITL plan — while strictly pausing at human-in-the-loop gates (login, OTP, CAPTCHA, declarations, fee payment, final Submit).

## Changes
- **API (`apps/api/src/modules/gov-jobs/`):**
  - Added `GovQueueJobDto` & `GovQueueDto` in `dto/gov-job.dto.ts`.
  - Added `GovJobsService.queue(userId)` returning saved/applying open official jobs first (or top open official jobs if none are saved), capped at 25, excluding `applied`, expired, and non-official URLs.
  - Added `GET /api/v1/extension/gov/queue` and `PUT /api/v1/extension/gov/jobs/:id/status` on `GovPlanExtensionController` (`ExtensionDeviceGuard`).
- **Extension (`apps/extension/src/`):**
  - Added `GovQueueJob`, `GovQueue`, `GovRunState`, and `BgRequest` variants (`govQueue`, `govStatus`, `govRunStart`, `govRunNext`, `govRunState`, `govRunStop`) in `shared/types.ts`.
  - Added background queue runner in `background/index.ts` storing active state in `chrome.storage.session` (`govRun`), auto-injecting `govform.js` on every page load of the active official portal tab (multi-page auto-re-fill when origin permission is granted), advancing on `govRunNext`, and cleaning up on tab close.
  - Updated `content/gov-form.ts` and `content/gov-form-main.ts` to show active job context and **Mark applied & next**, **Skip & next**, and **Stop queue** buttons while keeping all HITL boundaries intact (never clicks Next, declarations, OTP, CAPTCHA, payment, or Submit).
  - Added a **Government jobs** card in `popup/popup.html` and `popup/popup.ts` with queued count, **Start gov auto-apply** (requests host permissions inside the click handler), active job label, and **Stop**.
- **OpenAPI / shared types:** Check if `npm run gen:types` changed anything (`apps/api/openapi.json` & `packages/shared/src/api-types.ts`).

## Verification
- API `gov-jobs.service.spec.ts` and `gov-apply.agent.spec.ts` passed.
- Extension `tsc --noEmit`, `gov-form.spec.ts`, full extension Vitest suite, and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs` passed.
