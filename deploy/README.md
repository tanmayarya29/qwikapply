# Putting QwikApply online

Two parts. Vercel serves the web app. One server runs the API, the background worker, the database, the queue and the
files, because the worker keeps a browser open and runs for minutes, which Vercel's functions are not made for.

The server part has not been deployed yet.

## Before opening it to other people

- The terms and privacy pages are placeholders and need a lawyer.
- The password vault needs an outside security test (`QWIKAPPLY_REAL_LOGINS` stays off).
- The job boards' reuse terms need written answers.
- Free AI tiers may not see other people's resumes, so a paid AI key is needed.
- Vercel's free plan is for non-commercial use. Charging anyone needs the Pro plan.
- Gmail through Google sign-in needs Google's review.

## 1. The server

A Linux server in Mumbai or Bengaluru with Docker, 2 CPUs, 4 GB of memory and 40 GB of disk. Open ports 80 and 443 only,
plus SSH for yourself. Point `api.your-domain` at it.

```bash
git clone <this repository> qwikapply && cd qwikapply/deploy
cp .env.example .env      # fill it in
docker compose up -d --build
docker compose ps         # api and worker should be healthy or running
```

`SIGNUP_EMAILS` in `.env` names the only addresses that may create an account. Keep it filled in during the private test, and
create the listed accounts straight away, because addresses aren't checked by email. They sign up at `/register?invited=1`.

If another copy already applies or emails for the same person, leave autopilot and `OUTREACH_EMAIL_LIVE` off here, and give this
copy its own Telegram bot. Two copies don't know what the other has sent.

### Oracle's free server

Not tried yet. The free size is VM.Standard.A1.Flex with 2 OCPUs and 12 GB of memory, on Arm, and only in the account's home
region. Choose Ubuntu and a 100 GB boot volume (200 GB is free in total). Ports 80 and 443 have to be opened twice: in the
subnet's security list, and in the server's own iptables rules. Oracle may take back a server that stays idle for 7 days, so the
backup on another machine matters more here.

Update with `git pull && docker compose up -d --build`. The database is brought up to date first.

Back up the database every day, and keep the copy on another machine together with `ENCRYPTION_KEY`:

```bash
docker compose exec -T postgres pg_dump -U qwikapply -Fc qwikapply > qwikapply-$(date +%F).dump
```

## 2. The web app on Vercel

Import the repository and set **Root Directory** to `apps/web`, with "Include source files outside of the Root Directory"
on, because it uses `packages/shared`. `vercel.json` there picks Next.js and the Mumbai region. The public
pages work without the server; signing in doesn't. These are read when the site is built, so redeploy after a change. Set:

| Variable | Value |
|---|---|
| `API_URL` | `https://api.your-domain` |
| `NEXT_PUBLIC_REALTIME_URL` | `https://api.your-domain` |
| `SITE_URL` | `https://your-domain`. Set it for Production only. Without it, search engines are told to stay away. |
| `SIGNUPS` | `closed` during the private test, to take "Create account" off the site. |
| `GOOGLE_SITE_VERIFICATION` | Optional: the code Google Search Console gives you to prove the site is yours. |

## 3. The extension

Build it for the hosted API: `QWIKAPPLY_API_ORIGIN=https://api.your-domain npm run build:extension`.
