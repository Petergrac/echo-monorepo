#!/bin/bash
# First-boot setup for the Echo backend instance (Amazon Linux 2023).
# Runs once as root; output is in /var/log/cloud-init-output.log.
set -euxo pipefail

# ---- Docker -----------------------------------------------------------------
dnf install -y docker jq
systemctl enable --now docker
usermod -aG docker ec2-user || true

# ---- Docker Compose v2 ------------------------------------------------------
# AL2023 does not package the compose plugin, so fetch the standalone binary.
COMPOSE_VERSION="v2.29.7"
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL \
  "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-x86_64" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# ---- A small swap file ------------------------------------------------------
# Node + Redis on a 2 GB box is fine, but a build spike should not OOM-kill it.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

# ---- Application directory --------------------------------------------------
# deploy/aws/deploy.sh writes compose.yml, .env and the backend image here.
mkdir -p /opt/echo
