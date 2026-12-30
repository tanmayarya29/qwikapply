# Antigravity handoff: Wave 3 — UI consistency, status sets, realtime & analytics accuracy

Branch: `antigravity/fix-wave3-ui-consistency`

## Fixes included
- `apps/api/src/modules/applications/statuses.ts` & `apps/web/src/app/(app)/applications/page.tsx`:
  - Include `'screening'` in `APPLIED_STATUSES`, `NO_REAPPLY_STATUSES`, and frontend `SUBMITTED_SET`.
- `apps/api/src/modules/jobs/jobs.service.ts`:
  - Always filter `isActive: true` when browsing `status === 'matched'`.
- `apps/web/src/app/(app)/jobs/page.tsx`:
  - Populate `<Select id="source">` dynamically from `sources.data` + active `platform` so **View matches** on any Sources card never produces a hidden filter.
- `apps/api/src/modules/billing/billing.service.ts`:
  - Fix Stripe Checkout/Portal redirect URLs from 404 `/settings/billing` to `/settings`.
- `apps/api/src/modules/own-ai/own-ai.service.ts` & `apps/web/src/components/app/models-view.tsx`:
  - Set `problem` when non-Ollama/non-Gemini connections return empty model lists and guard `c.models.length > 0` before rendering **Test**.
- `apps/api/src/modules/insights/insights.service.ts`:
  - Filter `archivedAt: null` so removed applications don't skew Insights metrics.
- `apps/api/src/modules/agents/agents.controller.ts` & `apps/api/src/modules/team/team.service.ts`:
  - Add `archivedAt: null` to lane & 24h team counts, scope `needsBrowser` to `platform: 'linkedin'`, and surface `'held'` state instead of masking it as `'active'`.
- `apps/web/src/lib/realtime.tsx`:
  - Listen to `applicationDeleted`, clear live steps & refresh lists on `NEEDS_INPUT`/`PAUSED`/`CAPTCHA`/`RATE_LIMITED`/`SKIPPED`, and invalidate `['insights']`, `keys.team`, and `keys.autopilot`.
- `apps/web/src/components/app/gov-find.tsx`:
  - Restrict **Auto-apply** banner and per-card button to `https://` official URLs matching the extension queue filter.
- `apps/web/src/lib/status.ts`:
  - Add plain-language timeline labels for `STARTING`, `WAITING`, `TAILORING`, `FILLING`, `RETRYING`, and `ERROR`.

## Verification
- API: `tsc --noEmit` + targeted vitest (`applications`, `jobs`, `insights`, `agents`, `team`, `billing`, `own-ai`).
- Web: `tsc --noEmit` + ESLint on modified files.
