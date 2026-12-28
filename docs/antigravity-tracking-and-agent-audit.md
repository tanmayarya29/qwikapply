# Platform Application Tracking & Agent Activity/Audit Tab (`antigravity/tracking-and-agent-audit`)

## Summary
- **Backend API (`apps/api/src/modules/agents/`)**:
  - Added `GET /api/v1/agents/activity?platform=&source=&limit=` returning per-platform application counts (`total`, `submitted`, `submitted24h`, `needsInput`, `inProgress`, `failed`) and a merged, newest-first progress/audit feed combining `application_timeline`, `automation_logs`, and `audit_logs` strictly scoped to the current user (no raw secret/IP metadata leaked).
  - Updated `GET /api/v1/agents/lanes` so `browser_linkedin` and `browser_sites` show real 24h submitted counts instead of `0`.
  - Added unit tests in `agents.activity.spec.ts`.
  - Regenerated `apps/api/openapi.json` and `packages/shared/src/api-types.ts`.
- **Web UI (`apps/web/src/`)**:
  - Added `instahyre`, `naukri`, and `foundit` to `PLATFORM_NAMES` in `lib/application-view.ts`.
  - `/applications`: Added a clickable **By source** pill strip (`All sources`, `LinkedIn`, `Instahyre`, `Naukri`, `Foundit`, `Greenhouse`, etc.) showing `submitted/total` counts per source, plus `?platform=` URL query support wrapped in `<Suspense>`.
  - `/agents`: Added **Overview** and **Activity & audit** tabs with live 10s polling, per-platform summary cards linking directly to `/applications?platform=<id>`, source filter pills (`All events`, `Applications`, `Automation`, `Audit log`), platform dropdown, manual refresh, and chronological progress/audit rows.

## Verification
- `npm run gen:types` (OpenAPI + `packages/shared/src/api-types.ts` in sync)
- API `tsc --noEmit` + targeted/full `vitest`
- Web `tsc --noEmit` + full `vitest` + `next build`
