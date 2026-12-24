<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Accessibility audit (WCAG 2.2 AA)

`npm run a11y` runs axe-core (wcag2a/aa, 2.1 aa, 2.2 aa) plus heading/landmark/skip-link checks on /login, /register,
/terms, /onboarding, /, /jobs, /applications, /inbox, /insights, /profile and /settings, in light and dark, at 375px and 1280px.
It builds nothing: start the API and `npm run build && npm run start` first, then point it at the app with
`A11Y_BASE_URL` (default http://localhost:3000). It registers a throwaway example.com user, or reuses `A11Y_COOKIE="qa_token=..."`
(seed that user with jobs/applications/inbox items to audit populated screens). Exit code 1 on any violation. It needs the API
running, so it is not a CI step; run it before releases and after UI changes. Add `A11Y_JSON=1` for full details.
