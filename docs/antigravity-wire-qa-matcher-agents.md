# Wire JobMatcherAgent & QALearnerAgent into Live Loops

Branch: `antigravity/wire-qa-matcher-agents`

## Changes
- `apps/api/src/modules/agents/specialized/job-matcher.agent.ts`: extracted and exported pure `expandRoleKeywords(keywords, experienceYears)`.
- `apps/api/src/modules/extension/linkedin-discover.service.ts`: uses `expandRoleKeywords()` for live `matchesRole` synonym matching (e.g. `SDE` ↔ `Software Engineer` / `SWE`).
- `apps/api/src/modules/extension/extension-tasks.service.ts`: injects optional `QALearnerAgent` to assist up to 3 unanswered, required, non-user-only `text`/`textarea` fields per request (6s timeout, confidence ≥ 0.7, non-blocking fallback to Inbox).
- `apps/api/src/modules/extension/qa-matcher-wiring.spec.ts`: unit tests verifying keyword expansion, safety guards, confidence threshold, and error fallback.
