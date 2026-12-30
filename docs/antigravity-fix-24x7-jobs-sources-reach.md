# Antigravity handoff: 24x7 scheduling, LinkedIn submit & reach, `/jobs` Sources tab, UI polish

Branch: `antigravity/fix-24x7-jobs-sources-reach`

## What changed

### 1. 24x7 scheduling & gentle randomized spacing
- `apps/api/src/modules/discovery/discovery.service.ts`: added `0.75x–1.5x` randomized jitter to `interCompanyDelayMs` between ATS board syncs.
- `apps/api/src/modules/discovery/job-feeds.service.ts`: randomized inter-feed pause (`1100–2400ms`).
- `apps/api/src/modules/recruiter-emails/rules.ts`: added opt-in `OUTREACH_EMAIL_24X7=true` bypass in `isWorkingTime()` for users who want follow-up/outreach emails outside Mon–Fri 09:00–17:00.
- Live DB updates (not in git): `autopilot_settings` set to `activeHoursStart=0, activeHoursEnd=0, activeDays=[1,2,3,4,5,6,7]`; `job_preferences` set to `activeHoursStart=0, activeHoursEnd=24`.

### 2. LinkedIn Easy Apply submit reliability & gentle jitter
- `apps/extension/src/content/easy-apply.ts`:
  - Added `jitter()` (`0.8x–1.45x`) for default step `settle` delay (when `deps.settleMs` is unset).
  - Hardened `pressSubmit()`: waits up to `20 x 500ms` for the Submit button to appear, calls `scrollIntoView({ block: 'center' })`, waits a short randomized pause (when using real sleep), clicks the live button reference, and treats a modal that stays closed for `>= 5` checks as `'submitted'`.

### 3. LinkedIn connection requests & referral outreach unblocked
- `apps/api/src/modules/extension/linkedin-reach.service.ts`: interleaved `message` and `request` per company instead of draining `message` across all 300 applications first (previously 233 empty 1st-degree searches starved connection requests at `0`).
- `apps/extension/src/content/reach.ts`:
  - `readPeople()` falls back to `.entity-result__primary-subtitle`, `.entity-result__secondary-subtitle`, `.entity-result__summary`, and `<a>` name/degree/Connect `aria-label` when `<p>` rows are absent.
  - `worksAt()` also matches `Role | Company` and `Current: Role - Company` segments (still excluding `ex`, `former`, `formerly`, `previously`, `past`, `incoming`, `intern`).

### 4. `/jobs` Sources tab + `/jobs` and `/applications` UI polish
- `apps/api/src/modules/jobs/`: added `GET /api/v1/jobs/sources` (`JobSourceSummaryDto`, `JobsService.sources()`) grouping `job_listings` by `platform` with `kind` (`ats` | `feed` | `extension` | `connector`), `total`, `active`, and `lastSyncedAt`.
- `apps/web/src/lib/api.ts`: added `JobSourceSummary` and `api.jobs.sources()`.
- `apps/web/src/app/(app)/jobs/page.tsx`: added **Matches | Sources** `tablist` with live grouped cards, active/total counts, last-synced timestamps, one-click **View matches** filtering by `platform`, framed filter bar, hover borders, and 2-column grid on `lg`.
- `apps/web/src/app/(app)/applications/page.tsx`: added 5-card KPI strip (`Total`, `Submitted`, `Needs you`, `In progress`, `Failed`) and refined card spacing/hover border.
- Regenerated `apps/api/openapi.json` and `packages/shared/src/api-types.ts`.

## Verification
- Unit tests: API (`discovery`, `jobs`, `extension`, `recruiter-emails`, `autopilot`), extension (`vitest run`).
- Typecheck: API, extension, web (`tsc --noEmit`).
- ESLint on touched web files.
- Note: `easy-apply.spec.ts` `pressSubmit` tests verify both delayed Submit button discovery and clean modal-close confirmation.
