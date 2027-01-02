# Changelog

Versions follow [Semantic Versioning](https://semver.org). Before 1.0, a minor version may change how things work.

## Unreleased

- Applications that were sent but not confirmed by the site have their own stage, "Sent, not confirmed", and no longer count as needing you. Every card that does need you says why and links to where you settle it.
- Applications, Inbox, Jobs and Agents have simpler filters, and long lists open faster.
- "Sent today" starts at midnight in your own time zone.
- Remotive and Arbeitnow are read only where you run the app for yourself, because their terms rule out a site other people sign up to. `./scripts/run-local.sh` keeps them on; other installs set `QWIKAPPLY_PERSONAL_FEEDS=true`.
- Turning a job source off also takes its jobs off the list.
- Jobs without a company name are left out, and a missing place stays empty instead of saying "Europe" or "United States".
- One Recruitee or Personio board that does not answer no longer stops the boards after it.
- Many more company career sites are read for everyone: ones found to hire engineers in India or worldwide, or abroad where the employer is a listed visa sponsor. Board services are read side by side, and a board that is gone closes its jobs.
- Job boards unread for longest are read first, so a computer that sleeps or restarts during a pass still gets through all of them.
- Job preferences have "Posted within". With 24 hours or 7 days, only posts that new are matched, from every source, and older matches you have not started are cleared. They come back if you widen it.
- Matching knows other names for the same work, such as Member of Technical Staff, Java Developer or a bare Senior Engineer, and scores up to 160 jobs an hour instead of 40.

## 0.1.1

- More places to find jobs: Remotive, We Work Remotely, Arbeitnow, Recruitee, Personio and more company job boards, with a filter by source. USAJOBS, Adzuna and The Muse work once you add their API keys to `.env`.
- The extension fills more kinds of forms, including Rippling-style ones, and LinkedIn and Instahyre runs get stuck less.
- Government jobs: buttons to start on saved or open posts. You still sign in, declare, pay and submit.
- Better answers about current and expected pay, notice period and skills. Similar waiting questions are grouped.
- Fixes for stuck queues, sign-up checks and private details in the audit log.
- Libraries with known security problems are updated. Email to a badly formed address is now refused.

**Downloads**

- `qwikapply-docker-0.1.1.zip`: run it from ready-made images (Intel/AMD and Arm). Unzip and run `./start.sh`.
- `qwikapply-extension-0.1.1.zip`: the Chrome extension, loaded unpacked. Saved site logins work on test pages only.
- `SHA256SUMS`: check a download with `sha256sum -c SHA256SUMS --ignore-missing` (`shasum -a 256 -c` on a Mac).

**Updating from 0.1.0:** back up `.env` and the database, copy your `.env` into the new folder and run `./start.sh`.

**Before you use it:** some job sites, including LinkedIn, Naukri, Instahyre and Indeed, ban automation and may restrict
or close your account. LinkedIn features are off until you turn them on. There is no self-service password reset yet.

## 0.1.0

First release. QwikApply is early software that you run yourself, with your own AI keys. There is no hosted service.

- Finds software jobs that match your resume and saved answers, and applies within limits you set.
- A Chrome extension that fills applications in your own signed-in browser. You check what is sent.
- Questions it cannot answer wait for you. Work permit, visa, legal, consent and signature questions are always yours.

**Downloads**

- `qwikapply-docker-0.1.0.zip`: run it from ready-made images (Intel/AMD and Arm). Unzip and run `./start.sh`.
- `qwikapply-extension-0.1.0.zip`: the Chrome extension, loaded unpacked. Saved site logins work on test pages only.
- `SHA256SUMS`: check a download with `sha256sum -c SHA256SUMS --ignore-missing` (`shasum -a 256 -c` on a Mac).

**Before you use it:** some job sites, including LinkedIn, Naukri, Instahyre and Indeed, ban automation and may restrict
or close your account. LinkedIn features are off until you turn them on. There is no self-service password reset yet.
