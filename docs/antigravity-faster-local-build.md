# Handoff: Speed Up Local Builds in `scripts/run-local.sh`

- **Branch:** `antigravity/faster-local-build`
- **Base:** `main` (`a7cbc09`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-faster-build`
- **Migrations / OpenAPI:** None.

## Bottlenecks Found (from `.local/install.log` and `.local/build.log`)
1. `npm ci` wiped and reinstalled **1,515 packages (~32s+)** on every single run of `./scripts/run-local.sh`, even when no `package.json` / `package-lock.json` changed.
2. `npx playwright install chromium` ran on every single run even when Chromium was already installed.
3. API (`nest build`), web (`next build`), and extension (`build.mjs`) builds ran strictly sequentially instead of in parallel after `db:generate && db:migrate:deploy`.

## What Changed
- `scripts/run-local.sh`:
  - Computes a SHA-256 hash of `package.json`, `package-lock.json`, `apps/api/package.json`, `apps/web/package.json`, and `packages/shared/package.json`, storing it in `.local/deps.sha256`. Skips `npm ci` when `node_modules` exists and the hash matches (override with `FORCE_INSTALL=1`).
  - Checks `playwright.chromium.executablePath()` before invoking `npx playwright install chromium`.
  - Runs API, web, and extension builds in parallel after `db:generate && db:migrate:deploy`, writing per-target logs (`build-api.log`, `build-web.log`, `build-ext.log`) and concatenating them into `.local/build.log`.

## Expected Impact
- Repeat runs drop from **~59s → ~8–12s** (skipping the 32s+ `npm ci`, skipping Playwright check/install, and overlapping `nest build` + `next build` + `build.mjs`).
