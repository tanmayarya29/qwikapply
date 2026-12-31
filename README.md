<p align="center"><img src="apps/web/public/icon.svg" width="96" alt=""></p>
<h1 align="center">QwikApply</h1>
<p align="center"><b>Open source, self-hosted auto apply tool for software jobs.</b> Autofills job applications on Greenhouse, Lever, Ashby and Workable from your resume and saved answers.</p>
<p align="center"><a href="https://qwikapply.vercel.app">Website</a> · <a href="https://github.com/tanmayarya29/qwikapply/releases/latest">Download</a> · <a href="https://qwikapply.vercel.app/open-source-auto-apply">Run it yourself</a> · <a href="https://qwikapply.vercel.app/is-auto-apply-safe">Is auto-apply safe?</a> · <a href="https://qwikapply.vercel.app/photo-signature-resizer">Free UPSC and IBPS photo resizer</a></p>
<p align="center">
  <a href="https://github.com/tanmayarya29/qwikapply/actions/workflows/ci.yml"><img src="https://github.com/tanmayarya29/qwikapply/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-0b7a77" alt="AGPL 3.0"></a>
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives" height="20"></a>
</p>

![A short tour of QwikApply: the home page, matched jobs, a new question being answered and the list of applications](apps/web/public/shots/demo.gif)

| Jobs that fit | Only the new question is yours |
|---|---|
| ![Matched jobs with a score and the reason for each](apps/web/public/shots/jobs.webp) | ![The inbox with one new question being answered](apps/web/public/shots/question.webp) |
| **Every application in one place** | **Dark mode** |
| ![Applications marked ready, applied or interviewing](apps/web/public/shots/applications.webp) | ![The home page in dark mode](apps/web/public/shots/home-dark.webp) |

Pictures of the real app running on one computer, with made-up companies and a made-up user.

Applies to jobs for you from your resume, in the background, within limits you set. You run it on your own computer or
server, with your own AI keys.

> **Read this first.** Some of what QwikApply can do is against the rules of the sites it works on. LinkedIn, Naukri,
> Instahyre and Indeed ban automation and may restrict or close your account. The app does not hide that it
> is automated, so sites can tell. LinkedIn features are off until you turn them on. Check each site's terms, use only your own accounts, and read what is sent in your name: you are responsible for it.

| Part | Where | Runs on |
|---|---|---|
| API + background worker | `apps/api` (NestJS, Prisma/Postgres, BullMQ/Redis, MinIO) | http://localhost:3001/api/v1 |
| Web app | `apps/web` (Next.js) | http://localhost:3000 |
| Chrome extension | `apps/extension` (Manifest V3) | loaded unpacked from `apps/extension/dist` |
| Shared API types | `packages/shared` (generated from the API's OpenAPI spec) | |

## Quickest way to run it

Needs Node 22+ and Docker running. Then:

```bash
./scripts/run-local.sh
```

It creates its own settings, database and file storage, builds everything and prints the address to open (use Chrome). Run it again after an update, and stop it with `./scripts/run-local.sh stop`. To develop, follow the steps below instead.

## First-time setup

Needs Node 22+ and Docker.

```bash
npm install
cp .env.example .env            # then fill in the values marked below
cp .env apps/api/.env
npm run setup                   # starts Postgres/Redis/MinIO in Docker, applies migrations, seeds a demo user
```

In `.env`, set at least:

- `JWT_SECRET` and `ENCRYPTION_KEY` (the API refuses to start without them; `ENCRYPTION_KEY` is 64 hex characters: `openssl rand -hex 32`)
- one AI key: `GEMINI_API_KEY` (or `GEMINI_API_KEYS`, comma-separated), `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`
- `SEED_USER_PASSWORD` for the demo user (`demo@qwikapply.local`)

If something on your machine already uses port 5432 or 6379, change the port in `docker-compose.yml` and in `DATABASE_URL` / `REDIS_PORT`.

## Run it

```bash
npm run dev
```

Starts the API (with the background worker in the same process) on **3001** and the web app on **3000**. Open http://localhost:3000, sign up or sign in as the demo user. The API reloads when its source changes.

Other commands:

| Command | What it does |
|---|---|
| `npm run dev:worker` | Run the background worker as its own process (set `ROLE=api` for the API then) |
| `npm run build` then `npm start` | Production build of the API and web app, then run both |
| `npm run build:extension` | Build the extension into `apps/extension/dist` |
| `npm test` | API, web and extension tests |
| `npm run lint` | Lint every workspace |
| `npm run gen:types` | Regenerate `apps/api/openapi.json` and the shared TypeScript types after changing an API response |
| `npm run a11y --workspace=apps/web` | Accessibility audit of the web app (needs the app and API running; see `apps/web/AGENTS.md`) |
| `docker compose --profile app up --build` | API and worker as containers (API on 4000) |

To put it online, see [deploy/README.md](deploy/README.md).

API docs (outside production): http://localhost:3001/api/v1/docs

## Chrome extension

```bash
npm run build:extension
```

Chrome → `chrome://extensions` → Developer mode → Load unpacked → `apps/extension/dist`. In the web app, Settings → Connections → create a link code, paste it into the extension popup and tick the consent box. Details: `apps/extension/README.md`.

## Making yourself an admin

The admin console (`/admin`) is for users with the `admin` role. Make the first admin from the terminal; the account must already exist:

```bash
npm run user:set-admin --workspace=apps/api -- you@example.com
```

Add `--remove` to take it away. After that, admins give and remove admin access under Admin > Users. Every change is in the audit log and applies at once. Sign-up addresses are not verified yet, so check that the account really is that person's. Admins cannot see resumes.

## Setting someone's password

There is no self-service password reset yet. An admin can set one from the terminal (hidden prompt, typed twice; the change is audit-logged):

```bash
npm run user:set-password --workspace=apps/api -- someone@example.com
```

## Optional services

All off unless configured in `.env`: Stripe billing (`STRIPE_*`), browser push (`VAPID_*`), Google sign-in for Gmail (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`), Sentry (`SENTRY_DSN`), OpenTelemetry (`OTEL_EXPORTER_OTLP_ENDPOINT`), Bedrock (`AWS_*`). Gmail also connects with an app password, and the Telegram bot token can be entered, both in Settings. `scripts/run-local.sh` ignores AI and AWS keys exported in your shell; put them in `.env` to use them. Recruiter emails go only to `OUTREACH_EMAIL_TEST_TO` until `OUTREACH_EMAIL_LIVE=true`.

## Security and privacy

- Never commit `.env` files, database copies, resumes or screenshots. `.gitignore` covers the usual places.
- The passwords in `docker-compose.yml` and `.env.example` are for local use only. Change them before you put it online.
- Found a security problem? Please report it privately, not in an issue: see [SECURITY.md](SECURITY.md).

## Data from others

`apps/api/src/modules/sponsors/data` and the sponsor registers the app reads hold public sector information:

- UK register of licensed sponsors: contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- Canada, positive labour market impact assessments: contains information licensed under the [Open Government Licence - Canada](https://open.canada.ca/en/open-government-licence-canada).
- USA, H-1B labor condition applications: published by the [US Department of Labor](https://www.dol.gov/agencies/eta/foreign-labor/performance).
- Netherlands, recognised sponsors: source is the [IND](https://ind.nl/en/public-register-recognised-sponsors/public-register-work).

Job posts belong to the employers and sites that publish them. QwikApply is not connected to, or approved by, any company it names.

## License

[GNU Affero General Public License v3.0](LICENSE). You may use, change and share it. If you give others a changed version,
or let them use one over a network, you must offer them its source under the same license. It comes with no warranty.
Packages it installs keep their own licenses.
