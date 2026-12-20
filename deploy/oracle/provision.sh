#!/usr/bin/env bash
# One-time provisioning for the Echo backend on Oracle Cloud Always Free.
#
# Creates an isolated VCN + public subnet + security list (22/80/443) and
# launches an Ampere A1 VM (2 OCPU / 12 GB — the free allowance in this
# tenancy). Safe to rerun: if an echo-backend instance already exists it just
# prints the address and exits.
#
#   ./deploy/oracle/provision.sh
#
# Prerequisites: OCI CLI configured (~/.oci/config) and authenticated.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/bin:$PATH"
for bin in oci jq ssh-keygen; do
  command -v "$bin" >/dev/null || { echo "missing required tool: $bin" >&2; exit 1; }
done

TENANCY="$(grep '^tenancy=' ~/.oci/config | head -1 | cut -d= -f2 | tr -d '[:space:]')"
[ -n "$TENANCY" ] || { echo "no tenancy in ~/.oci/config" >&2; exit 1; }

COMPARTMENT_ID="${COMPARTMENT_ID:-$TENANCY}"
REGION="${OCI_REGION:-$(grep '^region=' ~/.oci/config | head -1 | cut -d= -f2 | tr -d '[:space:]')}"
VCN_NAME="echo-vcn"
SUBNET_NAME="echo-subnet"
INSTANCE_NAME="echo-backend"
KEY_FILE="${SSH_KEY:-$HOME/.ssh/oci_echo}"
BOOT_VOLUME_GB="${BOOT_VOLUME_GB:-50}"

# Default to Ampere A1; fall back to the x86 E2.1.Micro when A1 capacity is
# unavailable (both shapes are Always Free):
#   SHAPE=VM.Standard.A1.Flex ./deploy/oracle/provision.sh
#   SHAPE=VM.Standard.E2.1.Micro ./deploy/oracle/provision.sh
SHAPE="${SHAPE:-VM.Standard.A1.Flex}"
if [ "$SHAPE" = "VM.Standard.A1.Flex" ]; then
  OCPUS="${OCPUS:-2}"
  MEMORY_GB="${MEMORY_GB:-12}"
  IMAGE_PATTERN="Canonical-Ubuntu-24.04-aarch64"
  SHAPE_CONFIG="{\"ocpus\":${OCPUS},\"memoryInGBs\":${MEMORY_GB}}"
else
  IMAGE_PATTERN='Canonical-Ubuntu-24.04-[0-9]'
  SHAPE_CONFIG=""
fi

if [ ! -f "$KEY_FILE" ]; then
  ssh-keygen -t ed25519 -f "$KEY_FILE" -N "" -C "echo-oracle"
fi

# ---- Existing instance? ----------------------------------------------------
INSTANCE_JSON="$(oci compute instance list --compartment-id "$COMPARTMENT_ID" --all --output json)"
EXISTING_ID="$(echo "$INSTANCE_JSON" | jq -r --arg n "$INSTANCE_NAME" '
  [.data[] | select(."display-name" == $n and ."lifecycle-state" != "TERMINATED")] | .[0].id // empty')"

if [ -n "$EXISTING_ID" ]; then
  echo "Instance ${INSTANCE_NAME} already exists: ${EXISTING_ID}"
else
  AD="$(oci iam availability-domain list --query 'data[0].name' --raw-output)"

  IMAGE_ID="$(oci compute image list --compartment-id "$COMPARTMENT_ID" --all --output json |
    jq -r --arg pat "$IMAGE_PATTERN" '[.data[] | select(."display-name" | test($pat))]
           | sort_by(."display-name") | last | .id')"
  [ -n "$IMAGE_ID" ] && [ "$IMAGE_ID" != "null" ] || { echo "no Ubuntu 24.04 image matching ${IMAGE_PATTERN} found" >&2; exit 1; }

  # ---- VCN + internet gateway + route table + security list ---------------
  VCN_JSON="$(oci network vcn list --compartment-id "$COMPARTMENT_ID" --all --output json)"
  VCN_ID="$(echo "$VCN_JSON" | jq -r --arg n "$VCN_NAME" '.data[] | select(."display-name" == $n) | .id' | head -1)"

  if [ -z "$VCN_ID" ]; then
    echo "==> Creating VCN ${VCN_NAME}"
    VCN_RESP="$(oci network vcn create \
      --compartment-id "$COMPARTMENT_ID" \
      --cidr-blocks '["10.1.0.0/16"]' \
      --display-name "$VCN_NAME" \
      --dns-label "echo" \
      --wait-for-state AVAILABLE \
      --output json)"
    VCN_ID="$(echo "$VCN_RESP" | jq -r '.data.id')"
    RT_ID="$(echo "$VCN_RESP" | jq -r '.data."default-route-table-id"')"
    SL_ID="$(echo "$VCN_RESP" | jq -r '.data."default-security-list-id"')"
  else
    VCN_DETAIL="$(oci network vcn get --vcn-id "$VCN_ID" --output json)"
    RT_ID="$(echo "$VCN_DETAIL" | jq -r '.data."default-route-table-id"')"
    SL_ID="$(echo "$VCN_DETAIL" | jq -r '.data."default-security-list-id"')"
  fi

  IGW_JSON="$(oci network internet-gateway list --compartment-id "$COMPARTMENT_ID" --vcn-id "$VCN_ID" --output json)"
  IGW_ID="$(echo "$IGW_JSON" | jq -r '.data[0].id // empty')"
  if [ -z "$IGW_ID" ]; then
    echo "==> Creating internet gateway"
    IGW_ID="$(oci network internet-gateway create \
      --compartment-id "$COMPARTMENT_ID" \
      --vcn-id "$VCN_ID" \
      --is-enabled true \
      --display-name "echo-igw" \
      --wait-for-state AVAILABLE \
      --query 'data.id' --raw-output)"
  fi

  echo "==> Configuring route table (0.0.0.0/0 -> internet gateway)"
  oci network route-table update --rt-id "$RT_ID" --force \
    --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW_ID\"}]" >/dev/null

  echo "==> Configuring security list (ingress 22/80/443, egress all)"
  INGRESS_RULES='[
    {"source":"0.0.0.0/0","protocol":"6","isStateless":false,"tcpOptions":{"destinationPortRange":{"min":22,"max":22}}},
    {"source":"0.0.0.0/0","protocol":"6","isStateless":false,"tcpOptions":{"destinationPortRange":{"min":80,"max":80}}},
    {"source":"0.0.0.0/0","protocol":"6","isStateless":false,"tcpOptions":{"destinationPortRange":{"min":443,"max":443}}}
  ]'
  EGRESS_RULES='[{"destination":"0.0.0.0/0","protocol":"all","isStateless":false}]'
  oci network security-list update --security-list-id "$SL_ID" --force \
    --ingress-security-rules "$INGRESS_RULES" \
    --egress-security-rules "$EGRESS_RULES" >/dev/null

  # ---- Public subnet ------------------------------------------------------
  SUBNET_JSON="$(oci network subnet list --compartment-id "$COMPARTMENT_ID" --vcn-id "$VCN_ID" --all --output json)"
  SUBNET_ID="$(echo "$SUBNET_JSON" | jq -r --arg n "$SUBNET_NAME" '.data[] | select(."display-name" == $n) | .id' | head -1)"
  if [ -z "$SUBNET_ID" ]; then
    echo "==> Creating subnet ${SUBNET_NAME}"
    SUBNET_ID="$(oci network subnet create \
      --compartment-id "$COMPARTMENT_ID" \
      --vcn-id "$VCN_ID" \
      --cidr-block "10.1.0.0/24" \
      --display-name "$SUBNET_NAME" \
      --dns-label "echosub" \
      --route-table-id "$RT_ID" \
      --security-list-ids "[\"$SL_ID\"]" \
      --wait-for-state AVAILABLE \
      --query 'data.id' --raw-output)"
  fi

  # ---- Instance -----------------------------------------------------------
  echo "==> Launching ${INSTANCE_NAME} (${SHAPE}${SHAPE_CONFIG:+, ${OCPUS} OCPU / ${MEMORY_GB} GB}, ${REGION})"
  LAUNCH_ARGS=(
    --compartment-id "$COMPARTMENT_ID"
    --availability-domain "$AD"
    --display-name "$INSTANCE_NAME"
    --shape "$SHAPE"
    --image-id "$IMAGE_ID"
    --subnet-id "$SUBNET_ID"
    --assign-public-ip true
    --ssh-authorized-keys-file "${KEY_FILE}.pub"
    --boot-volume-size-in-gbs "$BOOT_VOLUME_GB"
    --user-data-file deploy/oracle/cloud-init.yml
    --wait-for-state RUNNING
    --query 'data.id' --raw-output
  )
  if [ -n "$SHAPE_CONFIG" ]; then
    LAUNCH_ARGS+=(--shape-config "$SHAPE_CONFIG")
  fi
  INSTANCE_ID="$(oci compute instance launch "${LAUNCH_ARGS[@]}")"
fi

# ---- Public IP -------------------------------------------------------------
IP="$(oci compute instance list-vnics --instance-id "$INSTANCE_ID" --query 'data[0]."public-ip"' --raw-output 2>/dev/null || true)"
for _ in $(seq 1 12); do
  [ -n "$IP" ] && [ "$IP" != "null" ] && break
  sleep 5
  IP="$(oci compute instance list-vnics --instance-id "$INSTANCE_ID" --query 'data[0]."public-ip"' --raw-output 2>/dev/null || true)"
done
[ -n "$IP" ] && [ "$IP" != "null" ] || { echo "instance has no public IP yet — re-run to check" >&2; exit 1; }

printf '%s\n' "$IP" > deploy/oracle/.host
SUGGESTED_DOMAIN="$(echo "$IP" | tr '.' '-').sslip.io"

echo
echo "Instance ready: ${INSTANCE_ID}"
echo "Public IP:      ${IP}"
echo "Suggested ECHO_DOMAIN (in deploy/oracle/.env): ${SUGGESTED_DOMAIN}"
