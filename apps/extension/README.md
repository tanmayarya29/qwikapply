# QwikApply browser extension

Chrome MV3 extension that lets you apply to login-walled jobs (LinkedIn Easy Apply, Workday, Indeed, ...)
in your OWN logged-in browser, with autofill from your QwikApply profile and Q&A bank.

**The extension fills, you decide.** By default, nothing is sent unless you press Submit on the site, or read through what
was filled and tell the extension to submit that one application, and it works on the page you have open, when you ask it
to. Settings you turn on yourself, each with a warning, let it apply by itself (see below). It then opens and reads job
pages in a tab of its own and presses Submit.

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
2. Open the extension popup, paste the code, tick the consent box ("Allow QwikApply to fill application forms in this browser using my profile. Until I turn on applying by itself, which has its own warning, nothing is sent unless I press Submit on the site or tell QwikApply to submit that one."), click Link. Linking is refused without consent (`consent: true` is sent to the API). A per-device token is stored in `chrome.storage.local`
   (the server keeps only its hash). Revoke it any time with `DELETE /api/v1/extension/devices/:id`.

## Use

- Jobs the server could not apply to (needs your login) are listed in the popup. Click Open, sign in if needed.
- Click **Autofill this page**: green = filled, amber = required but unknown (answer it yourself; add it in your Inbox/Q&A so it is remembered), blue = file upload (attach your resume yourself).
  Multi-step modals (LinkedIn Easy Apply): after you click Next, new fields are filled automatically.
- **Fill this application** works on any page with an application form. See the next section.
- Click **Mark as submitted** after you submit, or **Skip** to leave it in your Inbox.
- **Save this job** adds the current page to QwikApply as a matched application.

## Any application page

1. The user opens an application page and clicks **Fill this application**. The script finds the form (including Greenhouse,
   Lever and Ashby forms embedded in a company's own page), fills it from the profile and saved answers and attaches the resume.
   Page text is only ever matched against field names. It is never treated as instructions.
2. A panel lists what was filled and what is still open. Work permit, visa, legal, demographic, consent, terms and signature
   questions are always left to the user, and so is any human check.
3. **Submit for me** is offered only on the sites in `apps/api/src/modules/extension/apply-sites.ts`, once nothing
   is open. The API checks the site and the dry-run setting again (`POST /extension/page/:id/submit`) and allows one press for each
   application. On every other site, LinkedIn included, the user presses the site's own Submit button.
4. The application counts as submitted only when the site shows its confirmation. Otherwise it goes to **Needs you** with a
   note to check for a confirmation email, and it is not sent again.

The panel is a closed shadow root and reacts to real clicks only, so the page cannot press it. The list of sites reflects
their public terms as read on 2026-12-24. That is not legal advice: read them again before launch. Tested on made-up pages only.

## Job site logins and accounts

Off until the user turns on each part in the web app: signing in with saved logins, and creating accounts.

1. When **Fill this application** meets a sign-in page, the saved login for that exact origin is used, once. If the site
   refuses it, or it is unclear whether it worked, nothing is tried again until the user asks. Passwords are never reset.
2. A new account is offered only when the site says there is none, or the user says so, and only on hosts listed in
   `apps/api/src/modules/site-accounts/site-rules.ts` (none yet: a site is added after its terms were read). The form gets
   the profile email and a random password, which is saved before the page receives it. The user ticks the terms, does any
   human check and presses the site's own button.
3. Then it signs in with the new login and carries on with the application. 
4. When the site asks for a code, the server looks for it in the user's connected Gmail: only mail from the site's own domain, or
   its hiring system's (`apps/api/src/modules/gmail/site-code.ts`), sent since that sign-in. It is entered once, on that site.
   Codes by phone and email links are left to the user.
5. Whatever is left to the user (unlocking the logins, a human check, a code, a corrected password), the panel says so once and
   carries on by itself when it is done, for up to ten minutes.

**The vault** (`src/vault`): one AES-256-GCM blob in `chrome.storage.local` that also hides sites and usernames. Its random
key is wrapped with a key from the user's passphrase (PBKDF2-SHA-256, 600,000 rounds). The open key is held in
`chrome.storage.session` (memory, closed to content scripts) and is dropped after 30 minutes without use. The service worker
hands a login only to the top frame of its own origin, as reported by the browser. The server gets the site and the event, never
a password or username. Known limits: a script running on the site itself can read what is typed there, as with any password
manager, and a forgotten passphrase cannot be recovered.

**Import from Chrome**: the user exports a CSV from Chrome's Password Manager and picks it on the logins page. It is parsed there
(`src/vault/import.ts`), careers sites are ticked, and only the ticked logins go into the vault. The server is asked about the
ticked sites only. Extensions cannot read Chrome's saved passwords, and nothing here tries to.

**Real sites are closed** until an outside security test has passed. Both locks have to be open:
`QWIKAPPLY_REAL_LOGINS=true` when building the extension (`run-local.sh` reads it from `.env`), and
`npm run user:allow-real-logins --workspace=apps/api -- you@example.com` for the account (`--any-site` when that user chose to sign in
and create accounts without us checking each site's terms; new accounts stay off where the terms rule tools out). Otherwise only `localhost`, `127.0.0.1`,
`*.localhost` and `*.test` work.

## LinkedIn Easy Apply

LinkedIn's rules ban tools like this and it may restrict or close the account, so it is off until the user turns it on in
Settings and accepts that warning (`PUT /easy-apply {enabled, acceptRisk}`).

**Connect LinkedIn** in the popup asks Chrome for access to `www.linkedin.com`. After that, on LinkedIn pages the user opens,
`linkedin.js` tells the server only whether they are signed in (from the page's address and its sign-in or member links), and
on a job with Easy Apply it offers a **Fill this form** button when the limits and the user's rules allow it. It
presses nothing on a page the user opened, and collects nothing. **Disconnect** gives the access back.

**Discover and apply** in the popup (and on the app's LinkedIn page) opens LinkedIn's own search for the user's roles and place:
last 24 hours, Easy Apply only. It also lists jobs from the user's alert emails, best fit first. On a job the user opens, the
page shows how well it fits and what is known about a visa. Both are worked out in the browser: the job's description is never
sent anywhere. **Fill next job** goes to the next job in the search results
that is in the user's role, not opened or applied to before, and within their rules, and starts its form if the fit is 60% or
more. It is one job for each press, and it waits out the minutes between forms.

1. The user opens a LinkedIn job and clicks **Fill this form** on the page, or **Fill this Easy Apply form** in the popup.
2. The script checks the open page against the user's rules (years, graduation year, keyword lists) and stops with the
   reason if the job does not fit. The description stays in the browser.
3. `POST /extension/easy-apply/start` applies the switches and limits: off for everyone (admin), off for the user, resting,
   forms per day (1 to 25, default 10), minutes between forms (2 to 60, default 4), company list and company cooldown.
4. The script fills each step from the profile and saved answers, keeps the saved resume LinkedIn has picked (or attaches one
   where the form asks for a file) and moves to the next step. It stops at
   the first question it cannot answer. Once the user has answered it, **Save answers and carry on** keeps what they typed for the
   next forms, and **Carry on filling** does not. Where the site takes only a number, a unit in our own answer ("30 days") is dropped.
5. At the last step it marks the Submit button and waits. The user checks the form and presses Submit. When LinkedIn's
   confirmation appears, the application is recorded.

**Applying by itself** is a second switch with a warning of its own (`PUT /easy-apply/auto {enabled, acceptRisk}`), off for everyone
until they turn it on. Every five minutes `background/auto-run.ts` asks the server whether a job may start: the same limits as
above, the user's hours, and not while autopilot is paused. Then it opens the search in a background tab of its own, passes over
jobs that are under 60% fit, need a visa nobody offers, or are against the rules (eight at most), fills one form, and presses
Submit if every required answer is known. `POST /extension/easy-apply/:id/submit` records the one attempt before the press, so an
application is never sent twice. It counts as sent only when LinkedIn says so. A form with an open question is left, the Inbox asks
it, and the job is tried once more after the answer. The tab closes after each job; closing it by hand rests it for an hour. When
the switch is on, **Fill this form** also ends with Submit.

A sign-in page, a human check or a warning always stops it. After a human check or a warning it rests for 24 hours. It does
nothing to hide that it fills the form. QwikApply never receives a LinkedIn password or cookie.

The page reading follows general patterns (dialogs, button names). Checked on a live form in December 2026, up to Submit: the form is
a native `<dialog>` that draws its fields late, the address gains `/apply/` while it is open, and radio buttons have no label text
of their own. What LinkedIn shows after Submit has not been seen, so when the user pressed it, a closed form counts as sent.

## Instahyre

Instahyre's terms ban tools like this and it may block the account. It is offered only to accounts whose owner chose every job
site from the terminal, and stays off until they accept the warning on the app's Job sites page. **Connect Instahyre** in the
popup asks Chrome for access to `www.instahyre.com`; the user signs in there themselves.

Every five minutes the extension asks the server whether an application may start: at most 10 a day, a few minutes apart, within
autopilot's hours, and not while it is paused. Then it opens one background tab, leaves out companies the user applied to there
lately, and looks through the recommended jobs and the user's saved searches. Years, words to avoid and the fit are judged in the
page. The server refuses a second application to a company and jobs abroad without a visa sponsor. The one attempt is recorded before **Apply** is pressed, and it counts as sent only when Instahyre's
own list of applications shows it. Questions without a saved answer go to the Inbox. A human check or a warning stops
everything there for a day, with the tab left open. It hides nothing and solves no checks.

When the user presses **Read my profile** on the Job sites page, the same tab opens their own profile there, now and once a week,
and sends its text without pay and diversity details to the app for the profile check. It changes nothing on Instahyre.

What Instahyre shows when a job asks questions of its own has not been seen on the live site; the script then answers only
what is known, and otherwise sends nothing.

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

Workday multi-page wizards, codes read from email, cross-origin iframes, Firefox and Safari, store packaging and icons.
