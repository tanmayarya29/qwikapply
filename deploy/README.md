# Putting QwikApply online

Two parts. Vercel serves the web app. One server runs the API, the background worker, the database, the queue and the
files, because the worker keeps a browser open and runs for minutes, which Vercel's functions are not made for.

The server part has not been deployed yet. The whole setup was run on a test machine, but not on a hosted one.

## Before opening it to other people

- The terms and privacy pages are placeholders and need a lawyer.
- The password vault needs an outside security test (`QWIKAPPLY_REAL_LOGINS` stays off).
- The job boards' reuse terms need written answers. Remotive doesn't allow collecting sign-ups with its jobs, and Arbeitnow may need
  a paid licence. `ARBEITNOW_ENABLED=false` in `deploy/.env.app` turns Arbeitnow off; Remotive has no switch yet.
- Free AI tiers may not see other people's resumes, so a paid AI key is needed.
- Vercel's free plan is for non-commercial use. Charging anyone needs the Pro plan.
- Gmail through Google sign-in needs Google's review.

## 1. The server

An Ubuntu server in Mumbai or Bengaluru with 2 CPUs, 4 GB of memory and 40 GB of disk, Intel or Arm. Let in ports 80 and
443, plus SSH for yourself. Then, on the server:

```bash
git clone https://github.com/tanmayarya29/qwikapply.git && cd qwikapply
sudo SIGNUP_EMAILS=you@example.com WEB_URL=https://your-domain ./deploy/setup-server.sh
```

The script opens the ports in the server's own firewall, installs Docker, makes the secrets in `deploy/.env`, builds and starts
everything, and backs up the database every night. It ends by printing the two addresses Vercel needs. Run it again to update,
after `git pull`: it keeps the secrets, and brings the database up to date before the app starts.

If you own a domain, point `api.your-domain` at the server first and add `API_DOMAIN=api.your-domain` to the command. Without
one, the server uses a free nip.io name made from its public address, which is enough for a private test. That name depends on
nip.io staying up, and changes if the server's address does.

`SIGNUP_EMAILS` in `.env` names the only addresses that may create an account. Keep it filled in during the private test, and
create the listed accounts straight away, because addresses aren't checked by email. They sign up at `/register?invited=1`.

If another copy already applies or emails for the same person, leave autopilot and `OUTREACH_EMAIL_LIVE` off here, and give this
copy its own Telegram bot. Two copies don't know what the other has sent.

### Oracle's free server

Not tried on Oracle itself yet. The free size is VM.Standard.A1.Flex with 2 OCPUs and 12 GB of memory, on Arm, and only in the
account's home region.

- Choose the standard Ubuntu image (Minimal Ubuntu doesn't run on Arm there) and a 100 GB boot volume. 200 GB is free in total.
- In the subnet's security list, let in TCP ports 80 and 443 from anywhere. The script does the server's own firewall.
- "Out of host capacity" means the free servers are used up for now. Try another availability domain, or later.
- Oracle may take back a server when its processor, network and memory have all been under 20% for 7 days.

### Backups

`deploy/backup.sh` runs every night at 20:30 UTC and keeps the newest seven copies in `deploy/backups`. Those are on the same
machine, so copy them to another one too, together with `ENCRYPTION_KEY`. Uploaded files are not in the backup.

To put a copy back into an empty database, stop the api and worker, then:

```bash
docker compose exec -T postgres pg_restore -U qwikapply -d qwikapply --clean --if-exists < backups/qwikapply-<date>.dump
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
