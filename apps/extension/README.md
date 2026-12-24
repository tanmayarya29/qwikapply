# QwikApply browser extension

Chrome MV3 extension that lets you apply to login-walled jobs (LinkedIn Easy Apply, Workday, Indeed, ...)
in your OWN logged-in browser, with autofill from your QwikApply profile and Q&A bank.

**The extension fills, you submit.** It never presses a site's Submit button. It works on the page you have open, when you
ask it to; nothing runs in the background, and it never searches or reads other pages.

## Build and load

```bash
node apps/extension/build.mjs                       # -> apps/extension/dist
# non-default API origin (adds it to host_permissions):
QWIKAPPLY_API_ORIGIN=https://api.example.com node apps/extension/build.mjs
```

Chrome -> `chrome://extensions` -> enable Developer mode -> Load unpacked -> select `apps/extension/dist`.

Default API URL is `http://localhost:3001/api/v1` (the dev API; the Docker image listens on 4000, which is also allowed); change it under Settings in the popup (Chrome asks for permission).

## Link your browser

1. In the web app (or `POST /api/v1/extension/link-code` with your JWT) generate a link code (8 chars, valid 10 minutes, single use).
2. Open the extension popup, paste the code, tick the consent box ("Allow QwikApply to fill application forms in this browser using my profile. I check and submit every application myself."), click Link. Linking is refused without consent (`consent: true` is sent to the API). A per-device token is stored in `chrome.storage.local`
   (the server keeps only its hash). Revoke it any time with `DELETE /api/v1/extension/devices/:id`.

## Use

- Jobs the server could not apply to (needs your login) are listed in the popup. Click Open, sign in if needed.
- Click **Autofill this page**: green = filled, amber = required but unknown (answer it yourself; add it in your Inbox/Q&A so it is remembered), blue = file upload (attach your resume yourself).
  Multi-step modals (LinkedIn Easy Apply): after you click Next, new fields are filled automatically.
- Click **Mark as submitted** after you submit, or **Skip** to leave it in your Inbox.
- **Save this job** adds the current page to QwikApply as a matched application.

## LinkedIn Easy Apply

LinkedIn's rules ban tools like this and it may restrict or close the account, so it is off until the user turns it on in
Settings and accepts that warning (`PUT /easy-apply {enabled, acceptRisk}`).

1. The user opens a LinkedIn job and clicks **Fill this Easy Apply form** in the popup.
2. The script checks the open page against the user's rules (years, graduation year, keyword lists) and stops with the
   reason if the job does not fit. The description stays in the browser.
3. `POST /extension/easy-apply/start` applies the switches and limits: off for everyone (admin), off for the user, resting,
   forms per day (1 to 25, default 10), minutes between forms (2 to 60, default 4), company list and company cooldown.
4. The script fills each step from the profile and saved answers, attaches the resume and moves to the next step. It stops at
   the first question it cannot answer; **Carry on filling** continues once the user has answered it.
5. At the last step it marks the Submit button and waits. The user checks the form and presses Submit. When LinkedIn's
   confirmation appears, the application is recorded.

A sign-in page, a human check or a warning always stops it. After a human check or a warning it rests for 24 hours. It does
nothing to hide that it fills the form. QwikApply never receives a LinkedIn password or cookie.

The page reading follows general patterns (dialogs, button names) and has been tested on made-up pages only, not on the live site.

## Eligibility (years of experience, graduation year)
In Settings you can set a maximum years of experience a job may ask for and the graduation years you can apply with. One
pure function, `checkEligibility` (`packages/shared/src/eligibility.ts`, bundled into the extension through
`src/shared/eligibility.ts` and used by the API through a symlink at `apps/api/src/common/eligibility.ts`), reads a title
and description: "0-1 years", "3-5 years", "minimum 3 years", "5 yrs experience", "two years", freshers / new grad / entry
level (= 0), the LOWEST stated minimum wins, mentions of the company's own age or history are ignored; "class of 2025",
"2025 batch", "graduating in 2025", "2024/2025/2026 batch" give graduation years; titles with senior / lead / staff /
principal / manager / director / head of / architect / vp are out when the limit is 2 or less. No data means eligible.
Before an Easy Apply form is filled, the script applies the same check to the description on the open page
(`content/job-text.ts`: the largest description-like block, never another page).

## Develop

```bash
npx vitest run --root apps/extension   # jsdom unit tests
npx tsc --noEmit -p apps/extension     # typecheck
```

## Not yet

Workday multi-page wizards and account creation, cross-origin iframes, Firefox and Safari, store packaging and icons.
