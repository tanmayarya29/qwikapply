# QwikApply browser extension (MVP)

Chrome MV3 extension that lets you apply to login-walled jobs (LinkedIn Easy Apply, Workday, Indeed, ...)
in your OWN logged-in browser, with autofill from your QwikApply profile and Q&A bank.

**Safety rule (manual mode, the default):** the extension only fills fields. It never clicks Submit or Next. You review
the form and click the site's own button, then tell QwikApply ("Mark as submitted").
**Auto-apply (opt-in, LinkedIn Easy Apply only):** see "Auto-apply" below.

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
2. Open the extension popup, paste the code, tick the consent box ("Allow QwikApply to fill application forms in this browser using my profile. Nothing is submitted for me unless I turn on auto-apply."), click Link. Linking is refused without consent (`consent: true` is sent to the API). A per-device token is stored in `chrome.storage.local`
   (the server keeps only its hash). Revoke it any time with `DELETE /api/v1/extension/devices/:id`.

## Use

- Jobs the server could not apply to (needs your login) are listed in the popup. Click Open, sign in if needed.
- Click **Autofill this page**: green = filled, amber = required but unknown (answer it yourself; add it in your Inbox/Q&A so it is remembered), blue = file upload (attach your resume yourself).
  Multi-step modals (LinkedIn Easy Apply): after you click Next, new fields are filled automatically.
- Click **Mark as submitted** after you submit, or **Skip** to leave it in your Inbox.
- **Save this job** adds the current page to QwikApply as a matched application.

## Auto-apply (LinkedIn Easy Apply)
Popup toggle "Auto-apply in this browser" (off by default). Turning it on shows the opt-in ("QwikApply will submit LinkedIn Easy Apply applications for me in a background tab, within my autopilot limits, and will browse LinkedIn job search pages in a background tab to find jobs for me. LinkedIn may limit accounts that apply too fast.") and calls `POST /extension/auto-apply {enabled}`, which stores `autoApplyConsentedAt` on this device; the toggle only turns on locally after the server confirms, turning it off clears it, and the server state wins on startup/refresh (`auto.autoApplyConsented` in `GET /extension/tasks`). Without that opt-in the API refuses auto-submit (`no_auto_consent`). While it is on and Chrome is open, a service-worker alarm
polls `GET /extension/tasks` every ~2 minutes. For the first LinkedIn task the server marks `autoSubmit.allowed`
(autopilot mode, min score, daily cap incl. LinkedIn's per-platform cap, default 15/day, active hours, pause, dry run;
review mode only after you approve it in the Inbox) it opens the job in a background tab, clicks Easy Apply, autofills
each step from your profile / Q&A bank, attaches your resume (`GET /extension/tasks/:id/resume`, the tailored PDF when
there is one), clicks Next/Review, and only at the final step:
1. every required field must be filled (otherwise it stops),
2. it calls `POST /extension/tasks/:id/submit-attempt` (sets `submitAttemptedAt`, refused if already set or if policy
   no longer allows it) and clicks "Submit application" only if that succeeded,
3. it waits for the "application sent" confirmation and reports `submitted`.
It stops and reports `needs_input` (unanswered questions become an Inbox item), `external` (the job applies on another
site), or `failed` on a missing answer, captcha, login/verification wall, upload failure, or anything unexpected. It
never guesses an answer and never solves a captcha; a captcha or login wall also pauses auto-apply. One application at
a time, random 1-3 s between steps, and a server-provided gap (default 4-7 min) between applications. Pause stops new
applications after the current one. Needs the `alarms` permission and LinkedIn host access (declared in the manifest).

## Scan LinkedIn for jobs (finds what auto-apply applies to)
The server no longer logs in to LinkedIn, so jobs are found by your own browser. Under the auto-apply toggle the popup has
"Scan LinkedIn for jobs automatically" (off by default; it can only be turned on while auto-apply is on, because it uses
the same per-device opt-in `autoApplyConsentedAt`, and it switches itself off if that opt-in is withdrawn) and a
**Scan now** button. The popup shows the last scan ("Found 14, 9 new"), the next scan time, and why the scanner paused.

How a scan works (`background/index.ts` + `content/scan.ts`):
1. `GET /extension/scan-plan` returns this run's searches: the user's roles x places (every combination, deduped, spelling
   aliases like Bengaluru/Bangalore collapsed, round-robin by role, capped at 200) are walked a window at a time. Each
   run gets the next `scanSearches` (Settings, default 5, 1-20, admins 1-50) combinations starting at the server's
   `scanCursor`, wrapping around; the cursor moves only when the plan is `allowed`, so successive scans cover the rest.
   The response also has `totalCombinations`, `cursor` and `coveredSoFar`. Every search carries `url` (Easy Apply
   `f_AL=true`, the posted window `f_TPR` day/week/month, newest first, one `f_WT` for 1-2 work modes, and, unless
   "send level filter" is off, `f_E` from the chosen experience levels and `f_JT` from the job types; salary is ignored)
   and `relaxedUrl` (role + place + Easy Apply + 30 days only). `GET /extension/scan-plan?peek=1` reads without moving
   the cursor (the popup uses it for the limits). The plan also has the limits (default 3 scans/day, 2 h minimum
   gap, 3 pages per search; env `EXTENSION_SCAN_MAX_PER_DAY`, `EXTENSION_SCAN_MIN_GAP_MINUTES`, `EXTENSION_SCAN_MAX_PAGES`)
   and `allowed` (opt-in on, autopilot not paused, inside active hours, not over the day cap / gap, with `reason` and
   `nextAllowedAt` when not). The extension does nothing unless `allowed` is true.
2. Several background tabs ("lanes", never while an Easy Apply run is using the background tab unless two tabs are allowed):
   the plan's `scanParallel` (Settings "LinkedIn search tabs at once", default 3, 1-5, admins 1-8; at most the number of
   searches) tabs open 3-8 s apart, each on its own search URL. The plan's searches are ordered round-robin by role, so
   the tabs open different titles for the same place at once. Each tab waits for the results list, reads
   the job cards (links to `/jobs/view/<id>`, card text for title/company/location, the "Easy Apply" badge text), scrolls
   the list a few times with 1-3 s pauses, clicks only the next-page / "See more jobs" control up to `maxPagesPerSearch`,
   then `POST /extension/scan-results {runId, searchId, jobs}`, pauses 8-20 s and takes the next unassigned search; a tab
   with nothing left is closed and the scan ends when the last one is. The popup shows "3 tabs searching: A, B, C · 7 of 35
   done" (one tab: "Search 7 of 20: Backend Engineer in Pune") and how many combinations are covered. All changes to the
   stored run go through one in-memory lock, so lanes finishing together never overwrite each other. A captcha, sign-in
   wall or unusual-activity page in any tab ends the whole scan; closing any scan tab ends it too; searches with no answer
   for 3 minutes (checked by a one-minute alarm) are skipped, and the scan stops after max(2, tabs) of them.
   When a filtered search ends on an empty-results page (or a list it cannot read; never after a captcha, sign-in wall or
   stall) the tab opens that search's `relaxedUrl` once and reads it instead; its cards are posted under the same
   `searchId`. It never opens a job page and never clicks a card, Easy Apply or anything else.
3. The server validates (https linkedin.com `/jobs/view/<id>` only, canonicalised, max 100 jobs per post), creates the
   Company / JobListing (platform `linkedin`, `externalId` = LinkedIn job id) if missing, skips jobs matching your exclude
   keywords or companies, or whose TITLE fails the eligibility check (a seniority word such as Senior/Lead/Manager when
   your years limit is 2 or less, or a graduating batch in the title that is not yours; counted in `skipped`), creates your Application (status `matched`), scores new ones in the background, and returns
   `{received, created, duplicates, skipped}`. Each post is logged in `extension_scans` (for the limits) and audited as
   `extension.linkedin_scan`.
4. It stops, closes the tab and pauses itself (no retry loop) on a captcha, a sign-in wall, an "unusual activity" notice,
   or a page that has content but no recognisable job cards; the popup says why. **Scan now** clears the pause.
Scheduled scans run from a `chrome.alarms` alarm about every 3 hours while the toggle is on and Chrome is open.

## Eligibility (years of experience, graduation year)
In Settings you can set a maximum years of experience a job may ask for and the graduation years you can apply with. One
pure function, `checkEligibility` (`packages/shared/src/eligibility.ts`, bundled into the extension through
`src/shared/eligibility.ts` and used by the API through a symlink at `apps/api/src/common/eligibility.ts`), reads a title
and description: "0-1 years", "3-5 years", "minimum 3 years", "5 yrs experience", "two years", freshers / new grad / entry
level (= 0), the LOWEST stated minimum wins, mentions of the company's own age or history are ignored; "class of 2025",
"2025 batch", "graduating in 2025", "2024/2025/2026 batch" give graduation years; titles with senior / lead / staff /
principal / manager / director / head of / architect / vp are out when the limit is 2 or less. No data means eligible.
Before an Easy Apply run fills anything, the runner reads the description already visible on the open job page
(`content/job-text.ts`: the largest description-like block, never another page) and, when the job is not open to you, ends
with the outcome `skipped` and a reason ("asks for 3+ years of experience (you set a limit of 1)"). The worker reports it
as `POST /extension/tasks/:id/result {outcome: 'skipped', reason}`; the application becomes skipped (`not_eligible`) with a
timeline note and no Inbox item. The limits arrive with `GET /extension/tasks` (`auto.eligibility`).

## Develop

```bash
npx vitest run --root apps/extension   # jsdom unit tests
npx tsc --noEmit -p apps/extension     # typecheck
```

## Not in the MVP

Auto-submit outside LinkedIn Easy Apply, Workday multi-page wizards and
account creation, cross-origin iframes, Firefox/Safari, store packaging and icons, "apply in browser" for already-matched jobs.
