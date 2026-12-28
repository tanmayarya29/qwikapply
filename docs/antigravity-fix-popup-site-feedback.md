# Popup Inline Start Feedback (`antigravity/fix-popup-site-feedback`)

## Problem
Clicking **Start Instahyre now** (or LinkedIn **Start auto-apply**) during the 4-minute cooldown updated only `#msg` at the very bottom of the scrollable popup, making the button look broken/unresponsive even while requests hit `GET /api/v1/extension/site-apply`.

## Changes
- **`popup.ts` (`renderSites`)**: Show cooldown/refusal reason (with `nextAllowedAt` local time) directly beneath each site's `Start <Site> now` button, disable the button while starting (`Starting <Site>…`), and display immediate inline feedback on success or refusal.
- **`popup.html` & `popup.ts` (`liStartNow`)**: Same inline feedback and pending state for LinkedIn **Start auto-apply**.

## Verification
- Extension `tsc --noEmit` + full `vitest` suite + `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`
