# Deploying Echo to AWS + Vercel

> For the full mental model — request paths, cookie flow, WebSocket ticket flow,
> and what to re-check for another app — see
> [../VERCEL_AWS_WIRING.md](../VERCEL_AWS_WIRING.md).

Two halves:

| Piece | Where it runs | Why |
| --- | --- | --- |
| Next.js web app | Vercel | Free, git-push deploys, global CDN |
| NestJS backend + Redis | One EC2 instance in `af-south-1` | Long-lived WebSocket server; no domain needed thanks to CloudFront |
| Postgres | Prisma Postgres (already provisioned) | Managed, external to AWS |

```text
browser ──► Vercel (web) ──► CloudFront *.cloudfront.net ──► EC2 :3000 ──► Prisma Postgres
                     └────────► Socket.IO (wss) ─────────┘
```

CloudFront is the piece that removes the need for a domain: it serves the
backend over HTTPS/WSS on a free `*.cloudfront.net` certificate, and because
all REST calls go through the Vercel rewrite proxy, cookies stay first-party.

## What `terraform apply` creates

- EC2 `t3.small` (AL2023, 20 GB gp3, Docker installed at boot)
- Elastic IP (CloudFront's origin never changes)
- Security group: 3000 open **only** to CloudFront's managed prefix list, no SSH
- IAM role: SSM (shell access with no keys) + ECR read
- ECR repository `echo-backend` with a keep-the-last-10-images lifecycle policy
- CloudFront distribution carrying a generated `X-Origin-Verify` header
  (`terraform output -raw origin_verify_secret`)

Cost: about **$15–18/month** (EC2 ~$15, EBS ~$1.60, EIP free while attached).
Set a budget alert before applying (see the end of this file).

## 1. One-time: credentials and budget

```bash
aws login                        # browser sign-in; refreshes ~/.aws/login
aws sts get-caller-identity      # should print your IAM user ARN

# Terraform's AWS provider does not read the `aws login` session cache (it
# falls back to IMDS and reports "No valid credential sources found"), so hand
# it short-lived credentials through the environment of the same shell:
eval "$(aws configure export-credentials --format env)"
```

Those env credentials expire when the login session does. Whenever Terraform
starts failing again with "No valid credential sources found", re-run
`aws login` and the `eval` line in that terminal.

Create a $20/month budget alert in the console (Billing → Budgets), then:

```bash
cd infra
terraform init                 # one-time ~600 MB download of the AWS provider
terraform validate             # schema check, instant
terraform plan -out tfplan     # read it — this is the "what will change" step
terraform apply tfplan
```

`init` only pulls the `hashicorp/aws` plugin into `infra/.terraform/` (already
gitignored); it sends no project data anywhere.

Useful outputs:

```bash
terraform output api_url          # https://dxxxx.cloudfront.net
terraform output instance_id
terraform output ssh_via_ssm
```

The instance finishes first-boot setup (Docker + compose) about 2–3 minutes
after apply. Check with `aws ssm describe-instance-information` — wait until
the instance shows up as `Online` before deploying.

## 2. Fill in the backend environment

```bash
cp deploy/aws/.env.example deploy/aws/.env
```

- `DATABASE_URL` — the **non-pooled** Prisma Postgres URL
- `JWT_SECRET` — generate a fresh one: `openssl rand -base64 48`
- `CORS_ORIGINS`, `FRONTEND_URL`, `APP_BASE_URL` — your Vercel URL
  (a placeholder is fine for the first deploy; fix it in step 5)
- `CLOUDINARY_*`, `SMTP_*` — as in your local `.env`

`deploy/aws/.env` is gitignored. It is shipped to `/opt/echo/.env` on the
instance by `deploy.sh`.

## 3. Deploy the backend

```bash
./deploy/aws/deploy.sh
```

What it does: builds `apps/backend/Dockerfile` for `linux/amd64`, pushes the
image to ECR tagged with the current commit, then sends an SSM command that
writes `compose.yml` + `.env`, pulls the image, and restarts the container.
No SSH, no ports opened.

It also reads `origin_verify_secret` from Terraform state and appends it to the
env it ships, so `ORIGIN_VERIFY_SECRET` stays in sync with the distribution
automatically. A request that reaches the origin without CloudFront's
`X-Origin-Verify` header gets a 403; `/health` is exempt so the container's own
healthcheck keeps working.

Verify:

```bash
curl -fsS "$(terraform -chdir=infra output -raw api_url)/health"
```

## 4. Deploy the web app to Vercel

Import the repo in Vercel and set:

- **Root Directory**: `apps/web`
- **Include files outside the root directory in the build step**: on
  (pnpm workspace + `@echo/shared` live at the repo root)
- **Framework**: Next.js
- **Environment Variables** (Production):

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL_PRODUCTION` | `terraform output -raw api_url` |
| `NEXT_PUBLIC_WS_URL` | same value — the browser opens `wss://` to it |

Both are baked in at build time, so **redeploy after changing them**.

## 5. Close the CORS loop

Once Vercel gives you a URL (e.g. `https://echo-web.vercel.app`), put it in
`deploy/aws/.env` as `CORS_ORIGINS` / `FRONTEND_URL` / `APP_BASE_URL` and run
`./deploy/aws/deploy.sh` again. The script force-recreates the container, so
new env values always take effect.

Symptom of forgetting this: REST works (same-origin proxy) but the socket
handshake fails with a CORS error in the browser console.

## Day-2 operations

```bash
# Shell on the box (no SSH port, no key pair)
aws ssm start-session --target "$(terraform -chdir=infra output -raw instance_id)"

# Container logs
aws ssm send-command --instance-ids "$(...)" --document-name AWS-RunShellScript \
  --parameters 'commands=["cd /opt/echo && docker compose logs --tail 200 backend"]'

# Tear everything down
cd infra && terraform destroy
```

## Later, when you want CI/CD

- GitHub Actions: build on `ubuntu-latest`, push to ECR, then run the SSM
  command from `deploy.sh`. Same steps, no laptop involved.
- Put secrets in SSM Parameter Store (SecureString) and have the instance
  role read them, instead of shipping `.env` through SSM command history.
- A second instance behind an ALB (or keep CloudFront) with
  `WS_DISTRIBUTED=true` so Socket.IO broadcasts cross instances through Redis.
