# Antigravity Wave 4 — Remaining Deep-Review Fixes

Branch: `antigravity/fix-wave4-remaining-audit`

## Summary of Changes

### Extension (`apps/extension`)
- `src/background/index.ts`:
  - `api()`: wrapped `JSON.parse(text)` in `try/catch` so non-JSON error responses (e.g., 502 HTML pages) surface a clean HTTP status error instead of a `SyntaxError`.
  - `clearAccountState()`: clears session run/rest/pending/started/site keys and local `linkedInSeen` / `siteSeen:*` keys on `link`, `unlink`, and `401` token revocation.
  - `permissions.onAdded`: checks `added.origins` before triggering LinkedIn connect or government queue start, and expires stale `govStarting` flags (`2m` TTL).
  - `autoStart()`: added in-flight lock so concurrent alarms and manual triggers cannot open duplicate tabs.
  - `openRun()`: removes the created tab if `chrome.tabs.update()` throws.
  - `getGovRun()`: verifies the stored tab still exists via `chrome.tabs.get()`, clearing stale `govRun` state otherwise.
  - `pageResult`: awaits `reportPage()` before clearing/updating `pending`.
  - `linkedInPicks`: indexes modulo the filtered `isLinkedIn` URLs length instead of unfiltered `req.urls.length`.
- `src/shared/sites.ts`: guarded `isSiteRequest()` with `typeof m?.type === 'string'`.
- `src/background/site-run.ts`: added in-flight `opening` and `ticking` locks in `tick()`, `open()`, and `runNow()`.
- `src/content/gov-form.ts`: accepts ISO `YYYY-MM-DD` dates in addition to `DD/MM/YYYY`, and filters out `userOnly` answers before filling.

### API (`apps/api`)
- `src/modules/recruiter-emails/recruiter-email-sender.ts`: guarded `stillUnanswered()` when no `sent` records exist yet (prevents `TypeError` on `sent[0].createdAt`).
- `src/modules/companies/companies.service.ts`: counts only `isActive: true` job listings in `getAllCompanies()`, and throws `NotFoundException` in `getCompany()` when not found.
- `src/modules/resumes/resumes.service.ts`: `cloneResume()` requests PDF rendering when `contentJson` is present; `delete()` performs best-effort MinIO object cleanup for stored `fileUrl`/`renderedFileKey` keys.
- `src/modules/llm/llm.controller.ts`: wraps per-provider `listModels()` in `try/catch` so one failing provider does not 500 `GET /ai/models`.

### Web (`apps/web`)
- `src/components/app/insights-view.tsx`: formats platform slugs with `platformLabel()`.
- `src/components/app/optional-sections.tsx`: changed duplicate `id="ai-key"` input/label to `id="ai-key-input"`.
- `src/components/app/job-preferences-form.tsx`: preserves saved state and shows a success toast even if rematching fails, and invalidates `keys.jobs` and `keys.feedTop`.
- `src/components/app/application-detail.tsx`: `MaybeSent` invalidates `stats`, `inbox`, and `['insights']`; remove action closes the sheet only when the archive result succeeds.
- `src/app/(app)/applications/page.tsx`: bulk archive clears only successfully archived IDs from selection.
- `src/components/app/waiting-questions.tsx`: invalidates `keys.profile` and `keys.qa` after auto-save.

## Verification Plan
- API: `tsc --noEmit` + targeted vitest (`recruiter-emails`, `companies`, `resumes`, `llm`, `applications`).
- Extension: `tsc --noEmit` + full `vitest run`.
- Web: `tsc --noEmit` + `npm test --workspace=apps/web` + ESLint on modified web files.
- CI: all 10 GitHub checks green before squash-merging to `main`.
