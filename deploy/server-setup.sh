#!/usr/bin/env bash
# One-shot installer for a fresh Ubuntu 24.04 server (Azure, Oracle Cloud, or any VPS;
# x86-64 or ARM64).
#
#   curl -fsSL https://raw.githubusercontent.com/TechHead25/TestAssuancePlatform/main/deploy/server-setup.sh -o setup.sh
#   bash setup.sh                      # free https://<ip>.sslip.io address, no domain needed
#   bash setup.sh assurance.example.com   # or your own domain (A record → this server's IP)
#
# Safe to re-run: it updates the code and rebuilds, and keeps the existing .env.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/TechHead25/TestAssuancePlatform.git}"
APP_DIR="${APP_DIR:-/opt/assurance}"
BRANCH="${BRANCH:-main}"
DOMAIN_ARG="${1:-}"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] && SUDO="" || SUDO="sudo"

# --- 0. Work out the public address ----------------------------------------
PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org || curl -fsS --max-time 5 https://ifconfig.me || true)"
[ -n "$PUBLIC_IP" ] || die "Could not detect this server's public IP"
DOMAIN="${1:-$(echo "$PUBLIC_IP" | tr . -).sslip.io}"
log "Public IP: $PUBLIC_IP   Site address: https://$DOMAIN"

# --- 1. System packages ------------------------------------------------------
log "Updating packages"
$SUDO apt-get update -y
$SUDO DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
$SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y git curl ca-certificates iptables-persistent openssl

# --- 2. Swap (protects small shapes from Chromium OOM) ----------------------
if ! swapon --show | grep -q .; then
  log "Adding a 4 GB swap file"
  $SUDO fallocate -l 4G /swapfile && $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile && $SUDO swapon /swapfile
  echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
fi

# --- 3. Host firewall: open 80/443 -------------------------------------------
# Oracle Ubuntu images ship iptables rules ending in a REJECT; insert ACCEPTs before it.
# On Azure/other clouds the chain is open and this is a harmless no-op.
log "Opening ports 80 and 443 in iptables"
for port in 80 443; do
  if ! $SUDO iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
    reject_line="$($SUDO iptables -L INPUT --line-numbers -n | awk '/REJECT/ {print $1; exit}')"
    if [ -n "$reject_line" ]; then
      $SUDO iptables -I INPUT "$reject_line" -p tcp -m state --state NEW --dport "$port" -j ACCEPT
    else
      $SUDO iptables -A INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT
    fi
  fi
done
$SUDO netfilter-persistent save >/dev/null

# --- 4. Docker ----------------------------------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | $SUDO sh
fi
$SUDO systemctl enable --now docker
[ -n "$SUDO" ] && $SUDO usermod -aG docker "$USER" || true
DC="$SUDO docker compose"

# --- 5. Code ------------------------------------------------------------------
if [ -d "$APP_DIR/.git" ]; then
  log "Updating code in $APP_DIR"
  $SUDO git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
  $SUDO git -C "$APP_DIR" reset --hard --quiet "origin/$BRANCH"
else
  log "Cloning $REPO_URL into $APP_DIR"
  $SUDO git clone --quiet --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

# --- 6. Production config ----------------------------------------------------
if [ ! -f .env ]; then
  log "Creating .env with a random JWT secret"
  $SUDO tee .env >/dev/null <<EOF
NODE_ENV=production
JWT_SECRET=$(openssl rand -hex 48)
ZAP_API_KEY=$(openssl rand -hex 24)
CORS_ORIGIN=https://$DOMAIN
ALLOW_REGISTRATION=false
WORKER_CONCURRENCY=2
EOF
  $SUDO chmod 600 .env
else
  log "Keeping existing .env"
fi
$SUDO cp deploy/docker-compose.prod.yml docker-compose.override.yml

# --- 7. Build & start ---------------------------------------------------------
log "Building and starting containers (first build takes ~10 minutes)"
$DC up -d --build

log "Waiting for the API to become healthy"
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8080/api/health 2>/dev/null | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 5
done
[ "${ok:-}" = 1 ] || { $DC ps; $DC logs --tail 40 backend-api worker; die "API did not become healthy"; }

# --- 8. HTTPS with Caddy -------------------------------------------------------
if ! command -v caddy >/dev/null 2>&1; then
  log "Installing Caddy"
  $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y caddy
fi
log "Configuring Caddy for $DOMAIN"
$SUDO tee /etc/caddy/Caddyfile >/dev/null <<EOF
$DOMAIN {
    encode gzip
    reverse_proxy 127.0.0.1:8080
}
EOF
$SUDO systemctl enable caddy >/dev/null 2>&1
$SUDO systemctl reload caddy || $SUDO systemctl restart caddy

# --- 9. Done ----------------------------------------------------------------------
$DC ps
cat <<EOF

────────────────────────────────────────────────────────────────────
 Deployed!  Open:  https://$DOMAIN
   (the HTTPS certificate can take ~1 minute on the first visit)

 1. Register NOW — the first account becomes ADMIN. Public sign-up is
    then closed (ALLOW_REGISTRATION=false).
 2. Add teammates:
    cd $APP_DIR && $DC exec backend-api node src/config/create-user.js \\
        --email friend@example.com --name "Friend" --role TESTER
 3. Update later:  bash $APP_DIR/deploy/server-setup.sh $DOMAIN_ARG
 4. Logs:          cd $APP_DIR && $DC logs -f worker backend-api
────────────────────────────────────────────────────────────────────
EOF
