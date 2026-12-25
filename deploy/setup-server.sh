#!/usr/bin/env bash
# Sets up a fresh Ubuntu server (22.04 or newer, Intel or Arm): firewall, Docker, secrets, the app and a daily backup.
# Safe to run again: it keeps the .env that is already there, and rebuilds the app from the code in this folder.
#
#   sudo SIGNUP_EMAILS=you@example.com WEB_URL=https://example.com ./deploy/setup-server.sh
#
# API_DOMAIN is optional. Without it, the server uses a free nip.io name made from its public address.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n== %s\n' "$*"; }

open_ports() {
  say 'Opening ports 80 and 443'
  # Oracle's Ubuntu image lets in SSH only, and its docs warn against ufw. This runs before Docker is installed, so that
  # the saved rules never contain Docker's own, which it adds again at every start.
  local port
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null; then netfilter-persistent save; fi
}

install_docker() {
  say 'Installing Docker'
  apt-get update -q
  apt-get install -yq ca-certificates curl openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

write_settings() {
  if [ -e .env ]; then
    say 'Keeping the settings in deploy/.env'
    return
  fi
  : "${SIGNUP_EMAILS:?name the addresses that may create an account, such as SIGNUP_EMAILS=you@example.com}"
  : "${WEB_URL:?set the address of the web app, such as WEB_URL=https://example.com}"
  if [ -z "${API_DOMAIN:-}" ]; then
    local ip
    ip=$(curl -4fsS --max-time 10 https://checkip.amazonaws.com)
    [[ $ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { echo "Couldn't read this server's public address. Set API_DOMAIN." >&2; exit 1; }
    API_DOMAIN="${ip//./-}.nip.io"
  fi
  say 'Making new secrets in deploy/.env'
  (
    umask 077
    cat > .env.new <<EOF
DB_PASSWORD=$(openssl rand -hex 32)
FILES_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
API_DOMAIN=$API_DOMAIN
WEB_URL=${WEB_URL%/}
SIGNUP_EMAILS=$SIGNUP_EMAILS
EOF
    # Another copy may already email recruiters for the same person, so this one starts with real recruiter emails off.
    [ -e .env.app ] || echo 'OUTREACH_EMAIL_LIVE=false' > .env.app
    mv .env.new .env
  )
}

start_app() {
  say 'Building and starting the app. The first time takes several minutes.'
  docker compose up -d --build --wait --wait-timeout 600
  # Reads the web server's settings again, in case an update changed deploy/Caddyfile.
  docker compose restart caddy
}

schedule_backup() {
  say 'Backing up the database every night'
  echo "30 20 * * * root $(printf %q "$PWD/backup.sh") >> /var/log/qwikapply-backup.log 2>&1" > /etc/cron.d/qwikapply-backup
}

[ "$(id -u)" = 0 ] || { echo 'Run this with sudo.' >&2; exit 1; }
if ! docker compose version >/dev/null 2>&1; then
  open_ports
  install_docker
fi
write_settings
start_app
schedule_backup
domain=$(sed -n 's/^API_DOMAIN=//p' .env)
say 'Done'
echo "In Vercel, set API_URL and NEXT_PUBLIC_REALTIME_URL to https://$domain and redeploy."
echo 'Copy ENCRYPTION_KEY from deploy/.env somewhere safe. Without it, a backup cannot be read in full.'
