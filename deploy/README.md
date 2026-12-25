# Putting QwikApply online

Two parts. Vercel serves the web app. One server runs the API, the background worker, the database, the queue and the
files, because the worker keeps a browser open and runs for minutes, which Vercel's functions are not made for.

Nothing here has been deployed yet.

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

Update with `git pull && docker compose up -d --build`. The database is brought up to date first.

Back up the database every day, and keep the copy on another machine together with `ENCRYPTION_KEY`:

```bash
docker compose exec -T postgres pg_dump -U qwikapply -Fc qwikapply > qwikapply-$(date +%F).dump
```

## 2. The web app on Vercel

Import the repository and set **Root Directory** to `apps/web`, with "Include source files outside of the Root Directory"
on, because it uses `packages/shared`. `vercel.json` there picks Next.js and the Mumbai region. Set:

| Variable | Value |
|---|---|
| `API_URL` | `https://api.your-domain` |
| `NEXT_PUBLIC_REALTIME_URL` | `https://api.your-domain` |
| `SITE_URL` | `https://your-domain`. **Leave it out until launch**: without it, search engines are told to stay away. |

## 3. The extension

Build it for the hosted API: `QWIKAPPLY_API_ORIGIN=https://api.your-domain npm run build:extension`.
