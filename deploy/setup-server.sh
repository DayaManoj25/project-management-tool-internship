#!/usr/bin/env bash
# First-time setup of a public TeamFlow demo on a fresh Ubuntu server.
# Run it from the repository folder; it is safe to run again.
#   bash deploy/setup-server.sh teamflow-example.duckdns.org
# Full guide: docs/DEPLOY.md
set -euo pipefail
DOMAIN="${1:?usage: bash deploy/setup-server.sh <your-name.duckdns.org>}"
DOMAIN="${DOMAIN#http*://}"; DOMAIN="${DOMAIN%/}"
cd "$(dirname "$0")/.."

echo "== 1/5 Is $DOMAIN pointing here?"
# Checked first: asking for a certificate for an address that points elsewhere
# fails, and too many failures get refused by Let's Encrypt for a while.
MY_IP=$(curl -4 -fsS --max-time 10 https://ifconfig.me)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
if [ "$MY_IP" != "$DNS_IP" ]; then
  echo "No: this server is $MY_IP, but $DOMAIN points to ${DNS_IP:-nothing}."
  echo "On duckdns.org, set the address to $MY_IP, wait a minute and run this again."
  exit 1
fi

echo "== 2/5 Installing Docker"
if ! docker compose version >/dev/null 2>&1; then
  sudo cloud-init status --wait >/dev/null 2>&1 || true # a brand-new server may still be setting itself up
  sudo apt-get -o DPkg::Lock::Timeout=300 update -qq
  sudo apt-get -o DPkg::Lock::Timeout=300 install -y -qq docker.io docker-compose-v2 docker-buildx
fi
sudo usermod -aG docker "$USER" # lets you run docker without sudo after the next login

echo "== 3/5 Extra memory on disk (swap) for building on a small server"
if [ "$(free -m | awk '/^Mem:/ {print $2}')" -lt 4000 ] && [ -z "$(swapon --show)" ]; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== 4/5 Settings and secrets (.env)"
if [ ! -f .env ]; then
  # Random secrets, created HERE and never sent anywhere. umask: only you can read the file.
  (umask 077 && cat > .env <<ENV
COMPOSE_FILE=docker-compose.yml:docker-compose.deploy.yml
SITE_DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_ACCESS_SECRET=$(openssl rand -hex 48)
UPLOAD_TOTAL_LIMIT_MB=1000
ENV
  )
else
  echo ".env exists already: secrets kept (the database password must not change)"
  sed -i "s/^SITE_DOMAIN=.*/SITE_DOMAIN=$DOMAIN/" .env # but you may choose a new address
fi

echo "== 5/5 Building and starting (5-10 minutes the first time)"
# One after the other: backend and worker share an image, and a small server
# has little memory to build several things at once
sudo docker compose build backend
sudo docker compose up -d --build
# Nginx looks up the backend only when it starts; Caddy waits longer and longer
# after failed certificate attempts. A restart makes both try again now.
sudo docker compose restart nginx caddy
# The demo logins are public, so visitors can change anything: fresh demo data every 6 hours
echo "0 */6 * * * root cd $(pwd) && docker compose exec -T backend sh scripts/seed.sh --reset >> /var/log/teamflow-reset.log 2>&1" | sudo tee /etc/cron.d/teamflow-reset >/dev/null

echo "Waiting for https://$DOMAIN ..."
for _ in $(seq 1 60); do
  # Asked on the server itself (some networks can't reach their own public
  # address). Still a real test: only a valid certificate is accepted.
  if curl -fsS --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/v1/health" 2>/dev/null; then
    echo; echo "TeamFlow is live: https://$DOMAIN"; exit 0
  fi
  sleep 3
done
echo "Not answering yet. See 'If something goes wrong' in docs/DEPLOY.md"; exit 1
