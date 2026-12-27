# Handoff: Fix Unhandled `imap-simple` `ECONNRESET` API Crash

- **Branch:** `antigravity/fix-imap-error-crash`
- **Base:** `main` (`e708d0f`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-fix-imap-crash`
- **Migrations / OpenAPI:** None.

## Root Cause
In `.local/api.log`, the API process (`PID 22052`) exited with an uncaught exception when Gmail reset an IMAP socket:

```text
Error: read ECONNRESET
Emitted 'error' event on ImapSimple instance at:
    at Connection.<anonymous> (.../node_modules/imap-simple/lib/imapSimple.js:39:14)
```

`imap-simple` re-emits `node-imap` socket errors onto the `ImapSimple` EventEmitter. Because `GmailService` called `imaps.connect(...)` in 8 places without registering an `'error'` listener, any transient `ECONNRESET` (network blip or Mac sleep) crashed the entire NestJS API process.

## What Changed
- `apps/api/src/modules/gmail/gmail.service.ts`:
  - Added `private async connectImap(email, password)` helper that calls `imaps.connect({ imap: this.imapFor(email, password) })` and registers `conn.on?.('error', ...)` to log a warning via `this.logger.warn` instead of crashing.
  - Replaced all 8 `imaps.connect(...)` call sites with `this.connectImap(...)`.
- `apps/api/src/modules/gmail/gmail.service.spec.ts`:
  - Added a unit test verifying that emitting an `ECONNRESET` `'error'` event on the returned `ImapSimple` `EventEmitter` does not throw and logs a warning containing `ECONNRESET`.

## Verification
- `npx vitest run --root apps/api src/modules/gmail/gmail.service.spec.ts` → all tests passed.
- `npx tsc --noEmit -p apps/api/tsconfig.json` → 0 errors.
- Note: Wait for GitHub Actions CI (`api`, `web`, `extension`) before merging PR.

## Local Run Notes
- Start/rebuild/restart: `./scripts/run-local.sh` (add `/Applications/Docker.app/Contents/Resources/bin` to `PATH` if `docker` isn't found in shell).
- Stop cleanly (keeps data): `./scripts/run-local.sh stop`.
