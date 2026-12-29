# Deploying Echo to Oracle Cloud Always Free

Two halves:

| Piece | Where it runs | Why |
| --- | --- | --- |
| Next.js web app | Vercel | Free, git-push deploys, global CDN |
| NestJS backend + Redis + Caddy | One Ampere A1 VM in OCI | Long-lived WebSocket server; free tier |
| Postgres | External Postgres (already provisioned) | Managed, external to Oracle |

```text
browser ──► Vercel (web) ──► Caddy (HTTPS/WSS) ──► backend :3000 ──► External Postgres
                     └────────► Socket.IO (wss) ────────┘        └──► Redis (same VM)
```

Caddy terminates TLS with an automatic Let's Encrypt certificate and proxies
both HTTP and WebSocket traffic to the backend. The backend container is never
published on the host; only Caddy's 80/443 are reachable. No custom domain is
required: `sslip.io` resolves `<dashed-public-ip>.sslip.io` to the VM.

## What `provision.sh` creates (free tier only)

- VCN `echo-vcn` (10.1.0.0/16) with an internet gateway, route table, and a
  security list opening 22, 80, 443
- Public subnet `echo-subnet` (10.1.0.0/24)
- `echo-backend` — **VM.Standard.A1.Flex**, 2 OCPU / 12 GB RAM, 50 GB boot
  volume, Ubuntu 24.04 arm64. If Ampere capacity is exhausted, launch the x86
  fallback instead (both shapes are Always Free):

  ```bash
  SHAPE=VM.Standard.E2.1.Micro ./deploy/oracle/provision.sh
  ```

- `cloud-init.yml`: installs Docker + compose, persists iptables rules for
  80/443, adds a 4 GB swapfile, creates `/opt/echo`

The SSH key is `~/.ssh/oci_echo` (created by `provision.sh` if missing).

## 1. Provision the VM (one time)

Prerequisite: OCI CLI configured and authenticated (`~/.oci/config`).

```bash
./deploy/oracle/provision.sh
```

The script writes the VM's public IP to `deploy/oracle/.host` and prints the
suggested `ECHO_DOMAIN` (e.g. `152-67-1-2.sslip.io`).

## 2. Fill in the environment

Copy the example and fill in real values (Prisma Postgres URL, JWT secret,
Cloudinary keys, SMTP, Vercel origin):

```bash
cp deploy/oracle/.env.example deploy/oracle/.env
```

Set `ECHO_DOMAIN` to the value printed by `provision.sh`. If you have your own
domain, point its A record at the VM's public IP and use that hostname instead.

## 3. Deploy

```bash
./deploy/oracle/deploy.sh
```

This syncs the repo to `/opt/echo/src`, uploads `compose.yml` + `Caddyfile` +
`.env`, runs `docker compose up -d --build`, and polls
`https://<ECHO_DOMAIN>/health` until it answers 200. The first build on the VM
takes a few minutes.

## 4. Point the web app at the new backend

In **Vercel → Project → Settings → Environment Variables (Production)**, set:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL_PRODUCTION` | `https://<ECHO_DOMAIN>` |
| `NEXT_PUBLIC_WS_URL` | `wss://<ECHO_DOMAIN>` |

Then redeploy the web app. For local runs, mirror those values in
`apps/web/.env.local`.

## Day-to-day

```bash
# Deploy a new commit
./deploy/oracle/deploy.sh

# Logs
ssh -i ~/.ssh/oci_echo ubuntu@<IP> 'cd /opt/echo && docker compose logs --tail 100 backend caddy'

# Shell on the VM
ssh -i ~/.ssh/oci_echo ubuntu@<IP>

# Restart after editing deploy/oracle/.env
./deploy/oracle/deploy.sh
```

## Notes

- Caddy's certificate and account data live in the `echo_caddy_data` volume, so
  certificates survive container restarts.
- `TRUST_PROXY_HOPS=2` matches browser → Vercel rewrite → Caddy → backend.
- Docker probes `/health/live` (no DB/external calls); `deploy.sh` checks the
  full `/health` readiness endpoint (DB + storage) once per deploy.
- Redis data lives in the `echo_redis_data` volume; replacing the VM wipes it.
