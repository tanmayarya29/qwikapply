# StatusCheckerAgent & Multi-Lane Swarm Coordinator

Branch: `antigravity/coordinator-and-status-checker`

## Changes
- `apps/api/src/modules/agents/specialized/status-checker.agent.ts`: new `StatusCheckerAgent` + pure `classifyApplicationEmail()` (security code, offer, rejection, assessment, interview, confirmation, other) with safe LLM fallback.
- `apps/api/src/modules/agents/core/supervisor.ts`: removed phantom `scraper` agent reference; added real `page_analyzer` and `gov_apply` routes and fallback keywords.
- `apps/api/src/modules/agents/agents.controller.ts` + DTOs + `agents.module.ts`: added `GET /api/v1/agents/lanes` (live 6-lane coordinator status) and `POST /api/v1/agents/status/classify`.
- `apps/web/src/lib/api.ts` + `apps/web/src/app/(app)/agents/page.tsx`: renders the **Execution lanes** panel alongside existing agent pause switches.
- Regenerated OpenAPI spec and `packages/shared/src/api-types.ts`.
- Added unit tests in `status-checker.agent.spec.ts`.
