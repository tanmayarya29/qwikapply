# Run QwikApply with Docker

Needs Docker with Compose (Docker Desktop on a Mac or Windows with WSL, or Docker Engine on Linux). Nothing else to install or build.

```bash
./start.sh        # first run makes .env with new passwords, pulls the images and starts
./start.sh stop   # stops it and keeps your data
```

Open http://localhost:3000 in Chrome and create your account. Put at least one AI key (`GEMINI_API_KEY`,
`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`) in `.env` and run `./start.sh` again.

Every port is on `127.0.0.1` only. To put it online, follow `deploy/README.md` in the source code instead.

**Updating:** download the newer bundle, copy your `.env` into its folder and run `./start.sh`. Your data stays in Docker
volumes. Back up `.env` and the database before updating.

**Chrome extension:** download the extension zip from the same release, unzip it, open `chrome://extensions`, turn on
Developer mode, choose Load unpacked and pick the folder. It finds this copy by itself. Then link it from
Settings, Connections in the web app.

**Read first:** some job sites ban automation and may restrict or close your account. Use only your own accounts and read
what is sent in your name.
