# Handoff: Manual Start Now Buttons in Extension Popup

- **Branch:** `antigravity/extension-start-buttons`
- **Base:** `main` (`d1e4526`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-start-buttons`
- **Migrations / OpenAPI:** None.

## What Changed
- Added **Start auto-apply** button next to **Discover jobs** in LinkedIn popup section (`apps/extension/src/popup/popup.html`, `popup.ts`). Sends `{ type: 'autoStartNow' }` to `background/index.ts`, which bypasses rest cooldowns and opens the LinkedIn auto-apply run immediately (still enforcing server limits/switches) or displays the exact reason it cannot start.
- Added **Start {Site} now** button for every connected & enabled site (`Instahyre`, `Naukri`, `Foundit`) in `popup.ts`. Sends `{ type: 'siteRunNow', site }` to `background/site-run.ts`, clearing `siteRest:<site>` and opening the site tab immediately (still enforcing server limits/switches) or showing the exact reason.
- Added unit test in `apps/extension/src/background/site-run.spec.ts` covering `siteRunNow`.
