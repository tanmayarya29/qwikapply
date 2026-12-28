# Shared Extension Page Analyzer (`POST /api/v1/extension/analyze`)

Branch: `antigravity/extension-page-analyzer`

## Changes
- `apps/api/src/modules/agents/specialized/page-analyzer.agent.ts`: added `analyzeDomSnapshot()` (pure deterministic rules) and `PageAnalyzerAgent.analyzeSnapshot()` (deterministic first, optional LLM fallback only when `unknown` and safe signals exist).
- `apps/api/src/modules/extension/extension.controller.ts` + DTOs + `extension.module.ts`: added `POST /api/v1/extension/analyze` (device-token guarded) returning `{ platform, pageType, recommendedAction, actionText, blocker, mode, reasoning }`.
- `apps/extension/src/content/page-snapshot.ts`: compact, password-free, value-free DOM snapshot collector (strips query/hash).
- `apps/extension/src/shared/types.ts` + `background/index.ts`: added `analyzePage` message.
- Regenerated OpenAPI spec and `apps/web/src/lib/api-types.ts`.
- Added unit tests in `page-analyzer.snapshot.spec.ts` and `page-snapshot.spec.ts`.
