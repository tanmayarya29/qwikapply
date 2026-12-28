# Re-review Fixes (`antigravity/fix-rereview-findings`)

Independent re-review of everything shipped in `a4e44e6..d5fabae` (PRs #125–#141), plus a pre-existing autofill crash in the job-site content scripts.

## Summary of Fixes

### Backend API & Web
- **ATS Runner (`ats-runner.service.ts`)**: Fixed an infinite busy-loop in `waitForCode()` when `mailOver` becomes `true`, `asked === null`, and `waited >= Math.min(USER_CODE_WAIT_MS, remaining)`.
- **Extension Answers & QA Learner (`extension-tasks.service.ts`, `qa-learner.agent.ts`)**:
  - Attached `.catch(() => null)` directly onto `answerQuestion()` before `Promise.race` to prevent unhandled rejections after the 6s timeout.
  - Restricted `qaLearner` invocation to the user's own application (`if (this.qaLearner && app)`) and skipped profile/personal-fact labels.
  - Restricted `searchQABank()` to `source: { in: ['user', 'resume'] }` and refused to overwrite existing `user`/`resume` rows in `saveQAEntry()`.
- **Status Checker (`status-checker.agent.ts`)**:
  - Mapped `offer -> 'offered'`, `interview -> 'interviewing'`, and `assessment -> 'interviewing'` to match canonical statuses.
  - Tightened `REJECTION_RE` (removed bare `\bunfortunately\b`), removed bare `\bhiring manager\b`, prioritized `CONFIRM_RE` over weak interview tokens, and guarded `Number.isFinite(llm.confidence)`.
- **Agents Controller (`agents.controller.ts`)**:
  - Fixed cross-tenant `govJob.count` leak on `GET /agents/lanes` (`OR: [{ ownerId: null }, { ownerId: userId }]`).
  - Respected global `settings.paused` on `browser_linkedin` and `status_checker`.
- **Personal Answers (`personal-answers.service.ts`)**: Wrapped `forget(userId)` inside `this.withLock(userId, ...)`.
- **Answer Resolver & Derived Answers (`answer-resolver.ts`, `derived-answers.ts`)**:
  - Restricted `useTotalExperienceForSkills` bypass to experience questions and rejected non-work patterns (`lived`, `visa`, `education`, `age`, `notice`, `gap`, etc.).
  - Expanded `ISO_COUNTRY_CODES` to the full ISO-3166-1 alpha-2 set.
  - Kept bare 2-letter country codes (`IN`, `DE`, `CA`) working and returned `null` for ambiguous city/state pairs (e.g. `London, CA` for a London, UK profile).
- **Page Analyzer (`page-analyzer.agent.ts`)**:
  - Replaced `host.includes(...)` with domain-boundary checks (`isDomain`).
  - Included `snap.title` in blocker/warning checks.
  - Preserved deterministic `close_modal` over LLM fallback (`base.recommendedAction !== 'wait'`).
  - Tightened signup heuristic so login forms with Remember-me/2FA remain `login`.
- **Job Matcher (`job-matcher.agent.ts`)**: Always retained original `kw` inside `expandRoleKeywords()`.
- **Gov Jobs (`gov-jobs.service.ts`)**: Shared one `AbortSignal.timeout(180_000)` across redirect hops and canceled bodies on 3xx / non-OK responses.
- **Low-severity hygiene**: `gmail.service.ts` returns `null` when `!latest` after UID expunge; `supervisor.ts` uses `\bgov(?:ernment|t)?\b` and checks `resume` before `analyze`; `/agents` invalidates lanes query on toggle; `/inbox` hides empty `aria-live` wrapper and `"Show more"` button on empty `question` tab.

### Extension & Instahyre
- **Pre-existing Crash Fix (`instahyre-main.ts`, `board-site.ts`)**: Unwrapped `.answers` from `send<{ answers: AnswerResult[] }>({ type: 'answers', ... })`.
- **Instahyre (`instahyre.ts`, `instahyre-flow.ts`)**:
  - Scoped `modalShowsApplied()` to post-click notices (`appliedNoticeTexts()` snapshot) and excluded `#job-description`.
  - Returned tagged `{ asked }` / `{ applied: true }` from `until()` so confirmation exits immediately instead of burning all 6 polls.
  - Removed document-wide `findApplyButton(doc)` fallback outside the active modal.
  - Tightened `BAD_APPLY_RE` (`later`, `don't`, `how to`, `why`, `linkedin`, `naukri`, `indeed`, `via`).
  - Fixed `closePopups()` to reverse container order (topmost first), read `title`/`aria-label`, and allow icon-only `.close`.
  - Removed company-check bypass fallback and required meaningful prefix (>3 chars, non-stopword).
  - Required description text length >= 40 (or explicit `Experience:`) before `looseExperienceMatches`.
  - Joined all `.action-links, .status, .applied` texts and guarded `confirm()` to only match `c.applied` after switching to Applied Jobs tab.
- **LinkedIn Easy Apply (`easy-apply-main.ts`, `next-job.ts`, `shared/types.ts`, `background/index.ts`)**:
  - Added `autoAdvance` message / `advanceAfterSubmit()` so submitted jobs do not increment `run.passed`.
  - Handled `!url`, `external`/`applied`/`none` cleanly when `alone`.
  - Guarded `catch` auto-advance against fatal auth/limit/pause/network errors.
  - Checked `closeEasyApplyModal()` return value and held/stopped on blocker instead of advancing.
- **Gov Permissions & Concurrency (`popup/popup.ts`, `background/index.ts`)**: Called `chrome.permissions.request()` synchronously before session storage writes and guarded `startGovRun()` against concurrent/duplicate tabs.
- **LinkedIn Main (`linkedin-main.ts`)**: Guarded top-level runner with `window.__qwikapplyMain !== location.href`.
- **Board Site (`board-site.ts`)**: Removed `.tag` from `statusText` and removed generic `button, h1, h2, h3` from broad `cfg.appliedRe` confirmation scan.
- **Page Snapshot (`page-snapshot.ts`)**: Derived `hasPasswordInput` before filtering `password`/`hidden`/`cc-*`/`one-time-code` inputs from `fields`, clamped `jobCardCount` to 500, sliced `fieldType` to 40, and read `.value` for `input[type="submit"]`.

## Verification
- API: `tsc --noEmit` clean; `npm test --workspace=apps/api` → 152/153 passed on full run, then updated `qa-matcher-wiring.spec.ts` passed 4/4 (153/153 files, 2,372/2,372 tests).
- Web: `tsc --noEmit` clean; `npm test --workspace=apps/web` → 40/40 files, 202/202 tests passed.
- Extension: `tsc --noEmit` clean; `vitest run --root apps/extension` → 27/27 files, 263/263 tests passed.
- Extension build: `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs` succeeded.
- Playwright headless Chromium E2E (`instahyre-e2e-2.mjs` against rebuilt `apps/extension/dist/instahyre.js`): `["popup_closed","opened_job","clicked_live_apply","post_popup_closed"]`, `outcome: "submitted"`, `ended: "done"`.
