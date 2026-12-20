#!/usr/bin/env bash
# Deploy the backend to the Oracle Cloud VM over SSH.
#
#   ./deploy/oracle/deploy.sh              # sync source, rebuild, restart
#
# Prerequisites: provision.sh has run, deploy/oracle/.env is filled in, and
# SSH access to the instance works with ~/.ssh/oci_echo (or $SSH_KEY).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/bin:$PATH"

SSH_KEY="${SSH_KEY:-$HOME/.ssh/oci_echo}"
SSH_USER="${SSH_USER:-ubuntu}"
HOST="${ECHO_HOST:-$(cat deploy/oracle/.host 2>/dev/null || true)}"

# Fall back to asking OCI for the instance's public IP.
if [ -z "$HOST" ] && command -v oci >/dev/null; then
  TENANCY="$(grep '^tenancy=' ~/.oci/config | head -1 | cut -d= -f2 | tr -d '[:space:]')"
  INSTANCE_ID="$(oci compute instance list --compartment-id "$TENANCY" --all --output json |
    jq -r '[.data[] | select(."display-name" == "echo-backend" and ."lifecycle-state" == "RUNNING")] | .[0].id // empty')"
  if [ -n "$INSTANCE_ID" ]; then
    HOST="$(oci compute instance list-vnics --instance-id "$INSTANCE_ID" --query 'data[0]."public-ip"' --raw-output 2>/dev/null || true)"
  fi
fi

[ -n "$HOST" ] && [ "$HOST" != "null" ] || { echo "could not resolve the echo-backend instance IP (run provision.sh first)" >&2; exit 1; }
[ -f deploy/oracle/.env ] || { echo "deploy/oracle/.env is missing — copy deploy/oracle/.env.example and fill it in." >&2; exit 1; }

for bin in ssh rsync curl; do
  command -v "$bin" >/dev/null || { echo "missing required tool: $bin" >&2; exit 1; }
done

SSH=(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$HOME/.ssh/known_hosts" "${SSH_USER}@${HOST}")
RSYNC_RSH="ssh -i ${SSH_KEY} -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${HOME}/.ssh/known_hosts"

echo "==> Waiting for cloud-init to finish on ${HOST}"
"${SSH[@]}" 'cloud-init status --wait >/dev/null 2>&1 || true'

echo "==> Syncing repo to ${HOST}:/opt/echo/src"
rsync -az --delete -e "$RSYNC_RSH" \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.turbo' \
  --exclude 'dist' \
  --exclude '.next' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'db-urls' \
  --exclude 'deploy/oracle/.host' \
  ./ "${SSH_USER}@${HOST}:/opt/echo/src/"

echo "==> Uploading compose files and env"
rsync -az -e "$RSYNC_RSH" \
  deploy/oracle/compose.yml deploy/oracle/Caddyfile \
  "${SSH_USER}@${HOST}:/opt/echo/"
rsync -az -e "$RSYNC_RSH" \
  deploy/oracle/.env \
  "${SSH_USER}@${HOST}:/opt/echo/.env"
"${SSH[@]}" 'chmod 600 /opt/echo/.env'

echo "==> Building and starting containers on ${HOST}"
"${SSH[@]}" 'cd /opt/echo && docker compose up -d --build --remove-orphans'

DOMAIN="$(grep '^ECHO_DOMAIN=' deploy/oracle/.env | cut -d= -f2 | tr -d '[:space:]')"
echo "==> Health check: https://${DOMAIN}/health"

# First boot + build can take a few minutes; Caddy needs a moment to get a cert.
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 15 -o /dev/null "https://${DOMAIN}/health"; then
    echo "==> Healthy on attempt ${attempt}"
    exit 0
  fi
  echo "    not healthy yet (attempt ${attempt}/30) — retrying in 5s"
  sleep 5
done

echo "backend did not become healthy after 150s. Check the containers:" >&2
echo "  ssh -i ${SSH_KEY} ${SSH_USER}@${HOST} 'cd /opt/echo && docker compose logs --tail 100 backend caddy'" >&2
exit 1
