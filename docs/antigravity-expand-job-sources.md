# antigravity/expand-job-sources

## Goal
Broaden job discovery across global remote boards, European/DACH/US/multi-country portals, and direct employer ATS JSON/XML boards, and surface **LinkedIn** + all sources as a filter on `/jobs`.

## Changes
- `apps/api/src/modules/ats/ats-http.ts`: Add optional `headers` override to `AtsFetchOptions` for official API-keyed feeds.
- `apps/api/src/modules/discovery/job-feeds.ts` & `job-feeds.service.ts`:
  - **Keyless public feeds (enabled automatically):** `remotive`, `weworkremotely` (official RSS), `arbeitnow` (Germany/EU/remote; opt-out via `ARBEITNOW_ENABLED=false`).
  - **Direct employer JSON/XML boards (keyless):** `recruitee` (`bunq`, `channable` + `RECRUITEE_BOARDS`), `personio` (`1komma5grad`, `personio`, `westwing`, `clark`, `finanzguru` + `PERSONIO_BOARDS`).
  - **Env-gated country connectors (0 requests without keys):** `usajobs` (`USAJOBS_API_KEY` + `USAJOBS_EMAIL`), `adzuna` (`ADZUNA_APP_ID` + `ADZUNA_APP_KEY`, 12 countries), `themuse` (`THEMUSE_API_KEY`).
  - Added `onApplicationBootstrap()` so fresh installs fetch feed jobs immediately instead of waiting for the first 6-hour tick.
- `apps/api/src/common/manual-apply.ts`: Registered all 8 new feed sources as manual-apply-at-source so autopilot respects each source's terms and links.
- `apps/api/src/modules/jobs/dto/jobs.dto.ts` & `jobs.service.ts`: Added optional `platform` query parameter to `GET /api/v1/jobs/feed`.
- `apps/web/src/lib/application-view.ts`, `apps/web/src/lib/api.ts`, and `apps/web/src/app/(app)/jobs/page.tsx`: Added friendly labels, `appliesAtSource` entries, and a **Source** filter dropdown on `/jobs` including **LinkedIn** and all new sources.
- `.env.example`: Documented optional feed/connector env vars.
- Updated `job-feeds.spec.ts` and `autopilot-scheduler.spec.ts`.

## LinkedIn note
LinkedIn offers no open public job-search API; LinkedIn listings remain strictly sourced through the user's logged-in browser extension (`platform = 'linkedin'`) and can now be filtered directly from `/jobs`.

## Verification
- API & Web TypeScript checks, ESLint, and targeted Vitest suites passed in the worktree.
