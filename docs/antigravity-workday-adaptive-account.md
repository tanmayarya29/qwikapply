# Workday Adaptive Account Flow

- **Branch:** `antigravity/workday-adaptive-account`
- **Goal:** Provide a dedicated, Workday-specific adaptive sign-in / account-creation / forgot-password flow for `*.myworkdayjobs.com` and `*.myworkdaysite.com` portals without touching non-Workday sites or weakening vault security.

## Changes
- `apps/extension/src/content/workday-account.ts`:
  - `isWorkdayHost(href)` — restricts to HTTPS `*.myworkdayjobs.com` and `*.myworkdaysite.com`.
  - `readWorkdayState(doc)` — detects `chooser` (`Apply Manually`, `Autofill with Resume`, `Use My Last Application`), `sign_in`, `sign_up`, `forgot_password`, `verify_email`, `sso`, `application`, and `none` using Workday `data-automation-id` selectors and `click_filter` overlays.
  - `classifyWorkdayReply(messages)` — distinguishes `exists`, `locked`, `password_policy`, `unverified`, `no_account`, and `invalid_credentials`.
  - `createWorkdayAccountFlow(opts)`:
    - Automatically moves past `chooser` via **Apply Manually**.
    - Tries saved encrypted vault credentials **once** using React-friendly `input`/`change`/`blur` events and `click_filter`.
    - Stops immediately on `invalid_credentials` or `locked` (no auto-retry lockout loops) and offers **Type password myself** (focuses Workday's own password box), **Forgot password**, and **Open my logins**.
    - When creating an account, fills `email`, `password`, and `verifyPassword` (password kept only in local encrypted vault), **never** ticks consent checkboxes or clicks submit, and watches for `exists` (auto-switches to Sign In + Forgot password), `password_policy`, and `verify_email`.
    - Forgot password flow opens `forgotPasswordLink`, pre-fills email, never auto-submits, and offers **I reset it — sign in** + **Open my logins**.
    - Pauses strictly for SSO, email verification, and human checks.
- `apps/extension/src/content/apply-flow.ts` — uses `createWorkdayAccountFlow` automatically when `isWorkdayHost(url())` is true.
- `apps/extension/src/content/workday-account.spec.ts` — unit tests covering host detection, reply classification, chooser, saved sign-in via `click_filter`, wrong password (zero retry), locked account (zero retry), create account (consent unchecked, submit unclicked), and forgot password flow.

## Verification
- Extension `tsc -p apps/extension/tsconfig.json --noEmit`, full Vitest suite, and `QWIKAPPLY_REAL_LOGINS=true node apps/extension/build.mjs`.
