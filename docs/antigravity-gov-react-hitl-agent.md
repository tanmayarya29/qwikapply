# Handoff: Dynamic Government Job ReAct + HITL Planner

- **Branch:** `antigravity/gov-react-hitl-agent`
- **Base:** `main` (`1abf552`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-gov-react-hitl`
- **Migrations:** None.
- **OpenAPI:** Regenerated via `npm run gen:types` for `POST /api/v1/gov-jobs/plan` and `POST /api/v1/extension/gov/plan`.

## Design & Privacy Guarantee
Preserves the repository’s strict `GovDocumentsService` privacy invariant: **no saved detail values, certificate bytes, birth date, category, disability, or identity numbers are ever sent to an AI service.**

Instead, `GovApplyPlanService` builds an **anonymized snapshot** (`portalHost`, `siteFamily`, field labels/types/required flags, `availableDetailKeys` without values, `personalAllowed` boolean, and document `kind`/`preset`/`mimeType` metadata without file bytes) and passes it to `GovApplyAgent` (extending `BaseAgent`).

## What Changed
- `apps/api/src/modules/agents/specialized/gov-apply.agent.ts` (new):
  - Extends `BaseAgent` (Think → Act → Observe ReAct loop via `LlmService`).
  - Tools: `inspect_form_fields`, `check_document_readiness`, `classify_hitl_gate`, `emit_step_plan`.
  - Explicit HITL checkpoint kinds: `declaration`, `consent`, `signature`, `captcha`, `otp`, `payment`, `identity_number`, `missing_detail`, `missing_document`, `ambiguous_field`, `final_submit`.
  - Always falls back cleanly to `buildDeterministicGovPlan()` if no LLM is configured or a run fails.
  - Fill actions and HITL safety gates always remain grounded in deterministic rules (never auto-submits, pays, signs declarations, or bypasses verification gates).
- `apps/api/src/modules/agents/agents.module.ts`: registered and exported `GovApplyAgent`.
- `apps/api/src/modules/gov-documents/gov-documents.module.ts`: exported `GovDocumentsService`.
- `apps/api/src/modules/gov-jobs/gov-apply-plan.service.ts` (new): enforces `officialHost(url)` and constructs anonymized snapshots.
- `apps/api/src/modules/gov-jobs/dto/gov-job.dto.ts`: added `GovPlanFieldDto`, `GovPlanRequestDto`, `GovPlanFillActionDto`, `GovPlanHitlGateDto`, `GovPlanTraceStepDto`, `GovApplyPlanDto`.
- `apps/api/src/modules/gov-jobs/gov-jobs.controller.ts` & `gov-jobs.module.ts`: added `POST /api/v1/gov-jobs/plan` (JWT) and `POST /api/v1/extension/gov/plan` (`ExtensionDeviceGuard`).
- `apps/extension/src/shared/types.ts`, `apps/extension/src/background/index.ts`, `apps/extension/src/content/gov-form.ts`: fetches the anonymized plan (non-blocking fallback if API unavailable) and renders the plain-language **Agent plan (ReAct AI / Rules)** steps and **Left for you (HITL)** explanations right inside the closed shadow-root panel.
- `apps/api/src/modules/agents/specialized/gov-apply.agent.spec.ts` (new): tests HITL classification, deterministic plan & preset matching, mocked ReAct tool-call loop, LLM failure fallback, and strict privacy non-leakage.
