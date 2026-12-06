# Vercel ⇄ AWS wiring

How the Next.js app on Vercel and the NestJS API on EC2 are joined, why cookies
survive two different domains, how Socket.IO survives the same split, and what to
re-check before putting another app on this stack.

This describes the code as of commit `2755a4a` (2026-11-27). The mechanical
deploy steps live in [aws/README.md](aws/README.md); this file is the mental model
and the reuse checklist.

---

## 0. The five facts everything else follows from

1. **The browser only ever talks to the Vercel origin.** Every REST call goes to
   `https://<app>.vercel.app/api/backend/*` and is proxied by a Next rewrite to
   CloudFront → EC2. The browser never calls CloudFront for REST.
2. **Cookies never cross domains — they do not have to.** NestJS sets
   `access_token` / `refresh_token` on a response that reaches the browser
   *through* the Vercel rewrite, so the browser stores them under the Vercel host.
   The backend sees them again because Vercel forwards the `Cookie` header on the
   next proxied request. No `Domain` attribute, no third-party cookies.
3. **WebSockets go around Vercel.** The browser opens
   `wss://<dist>.cloudfront.net/socket.io` directly. Vercel cannot hold a
   long-lived socket, so it is not in that path. No cookie is sent to CloudFront;
   the socket authenticates with a **single-use 45-second ticket** minted over the
   cookie-authenticated REST path.
4. **CloudFront supplies TLS for both HTTPS and WSS without a domain.** The free
   `*.cloudfront.net` certificate is why no Route 53 / ACM setup exists. The
   Elastic IP is the origin, and the security group only admits CloudFront.
5. **Two independent deploy pipelines meet at env vars.** Vercel deploys on git
   push; the backend is an ECR image pushed over SSM. They agree only on
   `NEXT_PUBLIC_API_URL_PRODUCTION` / `NEXT_PUBLIC_WS_URL` (CloudFront URL) and
   `CORS_ORIGINS` / `FRONTEND_URL` (Vercel origin).

Everything below is the detail behind those five sentences.

---

## 1. Topology

```text
                    ┌──────────────────────────────────────────┐
  Browser ──HTTPS──►│ Vercel: Next.js (apps/web)               │
  origin:           │  • RSC / SSR                             │
  https://app.      │  • proxy.ts (session gate + refresh)     │
  vercel.app        │  • rewrite /api/backend/*  ──────────┐   │
                    └──────────────────────────────────────┘   │ HTTPS
                                                               ▼
                                              ┌──────────────────────────────┐
                                              │ CloudFront                   │
                                              │ https://xxxx.cloudfront.net  │
                                              │ adds X-Origin-Verify         │
                                              └──────────────┬───────────────┘
                                                             │ HTTP :3000
                                                             ▼
                                              ┌──────────────────────────────┐
                                              │ EC2 t3.small (af-south-1)    │
                                              │ docker compose:              │
                                              │   backend :3000              │
                                              │   redis   :6379              │
                                              └──────────────┬───────────────┘
                                                             │ TLS
                                                             ▼
                                                    Prisma Postgres (external)
```

Browser WebSocket path, independent of the box above:

```text
  Browser ──wss://<dist>.cloudfront.net/socket.io──► CloudFront ──HTTP upgrade──► backend:3000
```

| Origin the browser sees | Used for | Cookie jar |
| --- | --- | --- |
| `https://<app>.vercel.app` | HTML, RSC payloads, every REST call | `access_token`, `refresh_token` live here (host-only) |
| `https://<dist>.cloudfront.net` | Socket.IO handshake and frames only | none — the ticket is the credential |
| `https://res.cloudinary.com` | media bytes (signed direct upload) | none — the signature is the credential |

`apps/web` and `apps/backend` never import each other. Their only shared code is
`@echo/shared` (types, enums, zod schemas), imported at build time by both.

### Why this shape

- Vercel is excellent at SSR, CDN delivery and git-push deploys, but it cannot
  run a long-lived Socket.IO server or in-process BullMQ workers.
- EC2 is the opposite: one boring box that can hold sockets, run cron tasks and
  keep Redis next door.
- The Vercel rewrite is what makes cookie auth possible. Without it, the browser
  would call CloudFront directly, `Set-Cookie` would be for `cloudfront.net`, and
  modern browsers would treat it as a third-party cookie (blocked or
  partitioned) on the `vercel.app` page.
- CloudFront removes the need for a domain and hides the EC2 box behind an
  AWS-managed prefix list.

---

## 2. The Vercel side

### 2.1 Project settings

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `apps/web` | The Next app, not the monorepo root |
| Include files outside the root directory | on | pnpm workspace + `@echo/shared` |
| Framework | Next.js | — |
| Build command | default (`next build`) | `output: "standalone"` is irrelevant on Vercel, used by Docker |
| Node | matches `.nvmrc` (20) | Same as the backend image |

### 2.2 Environment variables (build-time, not runtime)

| Name | Value | Where used |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL_PRODUCTION` | `terraform output -raw api_url` | `next.config.ts` rewrite destination; `getServerApiBaseUrl()` in `proxy.ts` and SSR |
| `NEXT_PUBLIC_WS_URL` | same CloudFront URL (with `https://`) | `socket.ts` / `chat-socket.ts`; Socket.IO turns `https` into `wss` |

Both are **baked into the build**:

- `rewrites()` in [next.config.ts](../apps/web/next.config.ts#L39-L54) is
  evaluated during `next build` and serialized into the routes manifest.
- Every `process.env.NEXT_PUBLIC_*` referenced in code is inlined at build time,
  on the server side too.

So changing either value on Vercel does nothing until you redeploy. That is
already called out in [aws/README.md](aws/README.md); it is also the #1 cause of
"preview build points at localhost".

`NEXT_PUBLIC_API_URL_DEVELOPMENT` is only read when `NODE_ENV === "development"`.
A Vercel build never takes that branch.

> **Naming trap:** `NEXT_PUBLIC_API_URL_PRODUCTION` is a *server-side* URL. It
> does not need the `NEXT_PUBLIC_` prefix — nothing client-side reads it. It is
> named this way for historical reasons. `NEXT_PUBLIC_WS_URL` genuinely must be
> public because the browser opens the socket itself.

### 2.3 The BFF rewrite

[next.config.ts](../apps/web/next.config.ts#L39-L54):

```ts
source: "/api/backend/:path*",
destination: `${backendUrl}/:path*`,
```

A browser request to `/api/backend/auth/login` becomes
`https://xxxx.cloudfront.net/auth/login`. Vercel proxies:

- request body, headers (including `Cookie` and `Origin`) → CloudFront;
- response status, headers (including multiple `Set-Cookie`) ← CloudFront.

The `/api/backend` prefix exists only on the Vercel side. The backend routes are
unprefixed (`/auth/login`, `/posts/...`). A new app must either keep this exact
prefix or update [axios.ts](../apps/web/src/lib/api/axios.ts), the public-route
list in `proxy.ts`, and `next.config.ts` together.

If `backendUrl` is missing, `rewrites()` logs an error and returns `[]` — the
build succeeds, and every API call 404s at Vercel. There is no build-time guard.

### 2.4 Server-side rendering

[server/api.ts](../apps/web/src/lib/server/api.ts) is the only server-side HTTP
client:

- reads the incoming request cookies with `cookies()`;
- copies them into a `Cookie` header on a `fetch` to
  `${getServerApiBaseUrl()}${path}` — i.e. **directly to CloudFront, not through
  the rewrite** (there is no browser and no same-origin constraint server-side);
- sets `x-client-source: web` (backend logging/debugging only);
- `cache: "no-store"` and a **5-second `AbortSignal.timeout`**;
- if `proxy.ts` just refreshed the session, reads the fresh token from the
  `x-internal-access-token` request header instead of the stale cookie.

`getServerUser()` in [server/user.ts](../apps/web/src/lib/server/user.ts) wraps
`GET /users/me` in React's `cache()` (one call per request) and returns `null`
instead of throwing. The `(main)` and `(admin)` root layouts call it, so the
first paint has the real user and there is no client-side auth loading gate.

Page prefetches are best-effort: [prefetch.ts](../apps/web/src/lib/server/prefetch.ts)
mirrors the client query keys, and every page wraps it in `try/catch`. A backend
hiccup degrades to "client fetches it", never to a 500 page.

### 2.5 `proxy.ts` (Next 16's middleware)

[proxy.ts](../apps/web/src/proxy.ts) is Next 16's replacement for
`middleware.ts`; in Next 16 it always runs on the Node.js runtime, so
`response.headers.getSetCookie()` is available. If you port this to Next 15,
rename it to `middleware.ts`, rename the export to `middleware`, and re-test
`getSetCookie` on the Edge runtime.

It runs **before** rewrites, so it sees `/api/backend/*` requests too.

Responsibilities, in order:

1. **Public routes** — `/login`, `/register`, `/forgot-password`,
   `/reset-password`, `/verify-email`, plus the backend auth endpoints in
   `publicApiRoutes`. Bounce `/login` and `/register` to `/feed` only if
   `hasSession`.
2. **`/`** — no landing page; redirect to `/feed` or `/login`.
3. **No session** — redirect pages to `/login?redirect=...`, return a bare 401
   for `/api/*` (so a fetch never gets the login HTML as its "response").
4. **Expired access token** — one server-to-server `GET /auth/refresh` with the
   refresh cookie, then:
   - copy every `Set-Cookie` from that response onto its own response, so the
     browser's jar rotates;
   - set `x-internal-access-token` on the forwarded request so the *current*
     render uses the new token before the browser has stored it.
5. **`/admin/*` UX gate** — decode the JWT claims (`role`, `isModerator`) without
   verifying them. This only hides the admin shell; the backend's
   `AdminPermissionGuard` is the authority.
6. **Backend unreachable** — the refresh `fetch` is caught and the request is let
   through; the backend guard still rejects later. The proxy never turns a
   backend outage into a proxy outage.

`publicApiRoutes` is a security control, not just a convenience list: any backend
endpoint not listed requires a session *before the request reaches the backend*.
When adding a public endpoint (e.g. a webhook or a new login variant), add it
there or it will 401 at the Vercel edge.

The matcher excludes `_next/static`, `_next/image`, `favicon.ico` and `public/`.
Everything else — including every REST call — pays a proxy invocation.

---

## 3. The AWS side

Terraform in [infra/main.tf](../infra/main.tf) creates exactly:

| Resource | Purpose | Reuse note |
| --- | --- | --- |
| EC2 `t3.small`, AL2023, 20 GB gp3 | Runs Docker, Redis and the backend container | x86_64 so local builds need no emulation |
| Elastic IP | Stable CloudFront origin | Never changes while attached |
| Security group | Port 3000 open only to CloudFront's managed prefix list; no SSH | Optional SSH only if `ssh_cidr_blocks` is set |
| IAM role | SSM (shell without keys) + ECR read | — |
| ECR repo `echo-backend` | Backend images | Lifecycle: keep 10 |
| CloudFront distribution | Free HTTPS/WSS on `*.cloudfront.net` | Generated `X-Origin-Verify` header |
| `random_password.origin_verify` | Shared secret proving the request came through *your* distribution | Stored in Terraform state |

`user-data.sh` installs Docker + Compose, adds 2 GB swap, and creates
`/opt/echo`. `deploy/aws/compose.yml` runs Redis + the backend with
`WS_DISTRIBUTED=false` (single instance).

### 3.1 CloudFront behavior

| Setting | Value | Consequence |
| --- | --- | --- |
| Origin | Elastic IP public DNS, HTTP port 3000 | No cert/domain on the origin |
| `origin_protocol_policy` | `http-only` | **CloudFront → EC2 is plaintext** |
| Cache policy | `Managed-CachingDisabled` | DB/Redis own caching; no edge cache |
| Origin request policy | `Managed-AllViewer` | Forwards `Origin`, `Cookie`, `Authorization`, `Sec-WebSocket-*` |
| Allowed methods | GET/HEAD/OPTIONS/PUT/POST/PATCH/DELETE | Socket.IO + REST |
| Viewer protocol | `redirect-to-https` | `wss://` works without a redirect |
| Certificate | `cloudfront_default_certificate` | Free `*.cloudfront.net`; pins TLSv1 minimum |

`AllViewer` matters for two reasons: dropping `Origin` breaks CORS, and dropping
`Sec-WebSocket-Key` / `Sec-WebSocket-Version` breaks the upgrade.

### 3.2 Origin verification

[main.ts](../apps/backend/src/main.ts#L59-L75) installs middleware that rejects
every request whose `X-Origin-Verify` header does not equal
`ORIGIN_VERIFY_SECRET`, except `/health`.

- The secret is generated by `random_password.origin_verify` and read by
  `deploy.sh` from Terraform state. It is never copied by hand.
- CloudFront stamps it on every origin request. A stranger's CloudFront
  distribution pointing at the same EIP gets a 403.
- The security group only proves the caller is *some* CloudFront edge; the header
  proves it is *your* distribution.
- `/health` is exempt because the container's own healthcheck calls
  `127.0.0.1:3000` and never travels through CloudFront.
- **If `ORIGIN_VERIFY_SECRET` is unset, the check is skipped entirely.** A deploy
  run without Terraform state prints a warning and silently ships an unprotected
  origin. Treat that warning as a failure in any non-toy deployment.
- Socket.IO upgrades bypass Express middleware, so this header does **not**
  protect the WebSocket path; see §5 for what does.

### 3.3 Backend delivery

```text
deploy/aws/deploy.sh
  ├─ docker buildx build --platform linux/amd64 -f apps/backend/Dockerfile --push
  │     → ECR :<short-commit-sha>
  ├─ base64(deploy/aws/.env + ORIGIN_VERIFY_SECRET) → SSM RunShellScript
  ├─ on EC2: write /opt/echo/.env and compose.yml
  │            docker compose pull backend
  │            docker compose up -d --remove-orphans --force-recreate backend
  └─ curl <cloudfront>/health until 200 (20 × 5 s)
```

- Secrets are base64 inside the SSM command and therefore visible in SSM command
  history. Fine for a personal project; not fine for a real one (move to SSM
  Parameter Store / Secrets Manager).
- The script builds from the **working tree**, but tags the image with
  `git rev-parse --short HEAD`. Uncommitted changes are deployed under a tag that
  claims to be the last commit.
- Passing an old tag (`./deploy/aws/deploy.sh <old-sha>`) rebuilds the current
  code with that tag — it is not a rollback. ECR keeps 10 images, but the script
  has no "deploy an existing image without building" path.
- `terraform output` is read from local state. No remote backend is configured, so
  CI or a second laptop cannot run the script correctly.

---

## 4. Cookies across two domains

### 4.1 The trick in one picture

```text
 Browser                     Vercel                       CloudFront            EC2 / Nest
    │                          │                              │                     │
    │ POST /api/backend/       │                              │                     │
    │      auth/login          │                              │                     │
    ├─────────────────────────►│  rewrite (proxy)             │                     │
    │  Cookie: (none)          ├─────────────────────────────►│  + X-Origin-Verify  │
    │  Origin: app.vercel.app  │  Cookie: (none)              ├────────────────────►│
    │                          │                              │                     │  verify,
    │                          │                              │                     │  set tokens
    │                          │                              │  200 + Set-Cookie   │
    │                          │◄─────────────────────────────┤◄────────────────────┤
    │  200 + Set-Cookie        │  passes Set-Cookie through   │                     │
    │◄─────────────────────────┤                              │                     │
    │                          │                              │                     │
    │  browser stores them for app.vercel.app (host-only)     │                     │
    │                          │                              │                     │
    │ GET /api/backend/feed    │                              │                     │
    │  Cookie: access_token=…  │                              │                     │
    ├─────────────────────────►├─────────────────────────────►├────────────────────►│
    │                          │                              │   reads cookie      │
```

The cookie is **never sent to CloudFront by the browser**. It is sent to Vercel,
and Vercel's proxy copies the header to CloudFront. As far as the browser is
concerned everything is first-party on one origin, so there is no third-party
cookie policy to fight and no `Domain` attribute anywhere.

### 4.2 Login / signup sequence

1. `POST /api/backend/auth/login` (raw axios, deliberately **not** the shared
   `api` instance, so a 401 means bad credentials and does not trigger the
   refresh interceptor — see [login/page.tsx](../apps/web/src/app/(public)/login/page.tsx)).
2. `proxy.ts` sees a public API route and passes it through.
3. Next's rewrite proxies to CloudFront → backend.
4. `AuthController.login` sets:
   - `refresh_token` — 7 days, `HttpOnly`, `Secure`, `SameSite=Strict`, path `/`;
   - `access_token` — 15 minutes, `HttpOnly`, `Secure`, `SameSite=None`, path `/`.
5. Both `Set-Cookie` headers pass back through CloudFront and the Vercel
   rewrite. The browser attributes them to `https://app.vercel.app` — **no
   domain, so host-only**.
6. `router.push("/feed")`; the feed request carries the cookies to Vercel, which
   forwards them.

### 4.3 Three refresh paths

This is the most intricate part of the auth design. There are three code paths
that can refresh, and they do not coordinate.

| Path | Trigger | What it does | Cookie effect |
| --- | --- | --- | --- |
| `proxy.ts` | A page/RSC/API request with an expired access token | Server-side `GET /auth/refresh` with the refresh cookie; injects `x-internal-access-token`; copies `Set-Cookie` to its response | Browser jar rotates |
| `axios.ts` interceptor | Any XHR returning 401 or 403 | Single-flight per tab: one `/auth/refresh`, concurrent failures queue, then retry | Browser jar rotates |
| `serverApi` | SSR/RSC fetch | **Never refreshes.** Uses the cookie, or the `x-internal-access-token` header if the proxy just refreshed | none |

Refresh token mechanics
([token.service.ts](../apps/backend/src/modules/auth/token.service.ts)):

- The cookie value is `tokenId.plain`; only an argon2 hash of `plain` is stored.
- Each refresh **revokes the old row and inserts a new one** (rotation).
- Using a revoked token is treated as theft: **all of that user's refresh tokens
  are revoked** and the request gets a 403 ("This token has been used.").

That last rule is why the three refreshers are a risk, not just an inefficiency.
See §9.4.

### 4.4 Cookie attributes

| Attribute | `access_token` | `refresh_token` | Notes |
| --- | --- | --- | --- |
| TTL | 15 min | 7 days | access is a JWT; refresh is a DB row |
| `HttpOnly` | yes | yes | client JS never sees either |
| `Secure` | production only | production only | `NODE_ENV` decides, not `req.protocol` |
| `SameSite` (prod) | `None` | `Strict` | dev forces `Lax` for both |
| `Path` | `/` | `/` | sent on every same-origin request |
| `Domain` | — | — | host-only to the Vercel hostname |

Why these values:

- **`Secure` in production is required** because `SameSite=None` is rejected
  without it. It is safe because the browser sees HTTPS at Vercel even though
  CloudFront → EC2 is HTTP.
- **Dev is `Lax` and not `Secure`** because the app is served over plain HTTP.
  Browsers treat `http://localhost` as trustworthy, but a phone hitting
  `http://192.168.x.x:3001` is not. That is why LAN testing used to "log in" and
  immediately lose the session.
- **`SameSite=None` on the access token is not needed by this architecture.**
  Every browser request is same-origin through the BFF. `None` only widens the
  cases in which another site can cause the browser to attach the cookie to a
  request *to the Vercel host* (CSRF surface). `Lax` would work for REST, proxy
  refresh and SSR. The one thing `None` does **not** buy is sending the cookie to
  CloudFront — the cookie belongs to the Vercel host, so it never goes there.
- **`SameSite=Strict` on the refresh token** has a UX consequence: a top-level
  navigation from an external site (an email deep link, a link from another app)
  can arrive at the proxy without the refresh cookie. If the access token is also
  expired, the proxy sees no session and redirects to `/login`, even though the
  session is valid. The user lands on the login page and, after any same-site
  request, the session is fine again. If deep links matter, `Lax` is the safer
  choice for a fully BFF-proxied app.
- **Logout** clears both with `{ httpOnly: true, path: "/" }` and no
  `sameSite`/`secure`. Deletion matches on name + domain + path; repeating
  `SameSite=None` without `Secure` on an HTTP origin makes the browser reject the
  whole `Set-Cookie` and leaves the token behind.

### 4.5 Cookie boundaries (what will bite a new app)

- **Host-only means per exact hostname.** `app.vercel.app` and
  `app-git-branch.vercel.app` have separate jars. Adding a custom domain
  (`echo.app`) creates a new jar; every user signs in again. Apex + `www` are two
  jars. If two apps share one hostname and path-based routing, the cookie names
  `access_token` / `refresh_token` collide — use per-app names or separate hosts.
- **Preview deployments are separate origins.** They work only if the
  `NEXT_PUBLIC_*` build-time vars are set for the Preview environment too.
  Otherwise `rewrites()` returns `[]` and the WS URL falls back to
  `http://localhost:3000`.
- **Cookies ignore ports.** On localhost, the web app on `:3001` and the API on
  `:3000` share a jar; that is why the local setup works even before thinking
  about the rewrite.
- **The refresh path from Vercel is server-to-server**, so `SameSite` is not
  enforced on it at all. `proxy.ts` sets the `Cookie` header manually.
- **The WebSocket does not use cookies.** Do not add cookie auth to it "for
  consistency"; the cookie is on the wrong host by construction.

---

## 5. WebSockets across two domains

### 5.1 Why direct to CloudFront

Vercel Functions cannot host a long-lived Socket.IO server, and rewrites do not
proxy WebSocket upgrades. So the browser connects straight to CloudFront:

```text
io(NEXT_PUBLIC_WS_URL)          → default namespace  → notifications gateway
io(`${NEXT_PUBLIC_WS_URL}/chat`) → /chat namespace    → chat gateway
```

Both clients force `transports: ["websocket"]`
([socket.ts](../apps/web/src/lib/websocket/socket.ts#L30-L42),
[chat-socket.ts](../apps/web/src/lib/websocket/chat-socket.ts#L39-L51)). There
is no polling fallback in the browser, which also means no sticky-session
requirement while there is only one backend instance.

### 5.2 Ticket handshake

```text
 Browser                       Vercel rewrite                CloudFront            EC2
    │ GET /api/backend/auth/ws-ticket                                  │              │
    ├──────────────────────────►│───────────────────────────────────►│─────────────►│ JwtAuthGuard
    │   Cookie: access_token    │   Cookie forwarded                │              │ randomUUID()
    │◄──────────────────────────┤◄───────────────────────────────────┤◄─────────────┤ Redis SET ticket:<uuid>
    │   { ticket }              │                                   │              │   EX 45
    │                                                                                │
    │ wss://<dist>.cloudfront.net/socket.io  { auth: { ticket } }                    │
    ├────────────────────────────────────────────────────────────────►│─────────────►│ handshake middleware
    │                                                                                │ GETDEL ticket:<uuid>
    │                                                                                │ → userId
    │◄───────────────────────────────────────────────────────────────────────────────┤ connect
```

- The ticket is a random UUID stored in Redis for **45 seconds**, consumed with
  `GETDEL` (single use, never replayable) by the gateway's `server.use()`
  handshake middleware, before `connect` fires.
- The raw JWT never reaches client JS; the axios call that mints the ticket is
  authenticated by the httpOnly cookie through the BFF.
- `auth` is a function, so **every connect and reconnect fetches a fresh ticket**
  ([ticket.ts](../apps/web/src/lib/websocket/ticket.ts)). If the access token has
  expired, the axios interceptor refreshes it first.
- Minting is throttled at 10 requests / 10 s per IP
  ([auth.controller.ts](../apps/backend/src/modules/auth/auth.controller.ts#L420-L423)).
  Each tab opens **two** sockets, so a reload storm or many tabs can hit this.
  The chat-socket singleton comment documents a past incident where duplicate
  clients flooded `/auth/ws-ticket`.

### 5.3 Gateway configuration

| | Notifications | Chat |
| --- | --- | --- |
| File | [notifications.gateway.ts](../apps/backend/src/modules/notifications/gateway/notifications.gateway.ts) | [chat.gateway.ts](../apps/backend/src/modules/chat/gateway/chat.gateway.ts) |
| Namespace | `/` (default) | `/chat` |
| Server transports | `['websocket', 'polling']` | default (both) |
| Client transports | `['websocket']` | `['websocket']` |
| CORS | `getCorsOrigins()`, credentials | same |
| Handshake auth | `server.use()` + `consumeTicket()` | same |
| On connect | presence, `user:<id>` room, 30-min lifetime cap, initial unread count, sound settings | presence, `user:<id>` room, 30-min cap, `connected` |
| Rooms | `user:<userId>` | `user:<userId>`, `conversation:<id>` |
| Presence | Redis, 45 s TTL, 20 s heartbeat | same |

Both gateways:

- compute CORS at **module import time** (`getCorsOrigins()` in the decorator),
  which works because `main.ts` imports `dotenv/config` first;
- cap the socket lifetime at **30 minutes** (`MAX_SOCKET_LIFETIME_MS`) so a
  revoked user cannot hold a connection forever;
- store presence in Redis, so a second instance would see the same online state;
- use `server.fetchSockets()` rather than a local room map, which is correct on
  both the in-memory and Redis adapters.

### 5.4 CloudFront specifics

- WebSocket support is **automatic** for every CloudFront distribution. There is
  no toggle. The origin request policy must forward `Sec-WebSocket-Key` and
  `Sec-WebSocket-Version`; `Managed-AllViewer` does.
- CloudFront only supports WebSockets over **HTTP/1.1**, not HTTP/2.
- CloudFront has a **non-adjustable 10-minute idle timeout**. If no bytes flow
  from the origin to the client for 10 minutes, the connection is closed.
  Socket.IO's Engine.IO heartbeat (25 s ping / 20 s pong by default) keeps it
  alive. If you raise `pingInterval` above 10 minutes, or disable the heartbeat,
  expect disconnections exactly at 10 minutes.
- The 30 s origin response timeout applies to the handshake request, not to the
  upgraded connection.
- The origin is `http-only`; upgraded frames are plaintext between CloudFront and
  EC2. Only the viewer→CloudFront leg is TLS.
- `X-Origin-Verify` is an Express middleware check, so it does **not** apply to
  the WebSocket upgrade (Socket.IO intercepts the upgrade before Express). The
  ticket is the gate.

### 5.5 What actually authorizes a socket

Not CORS. The browser does not apply CORS to a raw WebSocket handshake, and
Engine.IO does not allow-list the `Origin` header for upgrades — it only rejects
malformed origin values. The `cors` block in `@WebSocketGateway` becomes
load-bearing only if you enable HTTP long-polling, where the `cors` package runs
on the polling requests.

So the security model is:

1. CloudFront + security group limit who can reach the port.
2. The single-use ticket proves the connection was authorized by the API.
3. The API is protected by cookie auth and (for HTTP) the origin secret.

A third-party page *can* open a WebSocket to your CloudFront URL (the browser
will send its own `Origin`), but it cannot mint a ticket without a session
cookie on your Vercel host. If you want a hard origin allow-list as well, use
Socket.IO's engine-level `allowRequest` and compare the `Origin` header against
`CORS_ORIGINS` — do not assume the `cors` option does it.

### 5.6 Reconnect behavior and the 30-minute cap

Client settings: `reconnection: true`, `reconnectionAttempts: 5`,
`reconnectionDelay: 1000` (well under a minute of retrying with Socket.IO's
backoff).

The server calls `socket.disconnect()` after 30 minutes. In Socket.IO, that
reaches the client as reason `"io server disconnect"`, and the client's
`ondisconnect()` calls `destroy()`, which explicitly unsubscribes from further
reconnections. **Neither client reconnects after the 30-minute cap.** The result:
REST keeps working, but notifications and chat stop updating until a page reload.
This is a current behavioral gap, not a configuration option — see §9.3.

Other disconnect facts:

- An established socket is authenticated only at handshake. Its ticket cannot be
  reused; a reconnect always mints a new one.
- If the access token expires while the socket is up, the socket stays valid
  until the 30-minute cap. If the user's session is revoked, the socket also
  stays until then.
- After 5 failed reconnect attempts the client gives up; a backend redeploy that
  lasts longer than the backoff window can leave a tab with dead sockets until
  reload.
- Presence self-heals: the Redis socket key has a 45 s TTL refreshed every 20 s,
  and reads prune expired ids, so a killed instance disappears within 45 s.

### 5.7 Scaling to more than one backend

The current deployment is deliberately one instance:

- `WS_DISTRIBUTED` is `false` in [compose.yml](aws/compose.yml), so Socket.IO
  uses its in-memory adapter.
- Redis is present for presence, tickets, cache and BullMQ, but not for
  broadcasts.

To scale:

1. Set `WS_DISTRIBUTED=true`; [redis-io.adapter.ts](../apps/backend/src/common/redis/redis-io.adapter.ts)
   then installs the Redis adapter on every namespace. Broadcasts and rooms cross
   instances.
2. Put something in front that can load-balance. CloudFront has one origin per
   cache behavior and no round-robin; use an ALB as the origin (or keep
   CloudFront → ALB → N instances).
3. If you ever allow polling, enable ALB sticky sessions; Socket.IO's HTTP
   long-polling requires affinity. With `transports: ['websocket']` only,
   stickiness is not needed.
4. `@Cron` tasks in [cleanup.task.ts](../apps/backend/src/common/tasks/cleanup.task.ts)
   and [flush-view-counts.task.ts](../apps/backend/src/common/tasks/flush-view-counts.task.ts)
   run **per instance** with no distributed lock. They must be made idempotent or
   leader-elected before scaling.
5. The throttler is in-memory per process; N instances means N× the limit unless
   you add a shared storage.
6. The WS ticket and presence are already Redis-backed, so they scale as-is.

---

## 6. Auth module inventory

Config to replicate (or deliberately change) in another app:

| Piece | File | Setting | If you change it |
| --- | --- | --- | --- |
| JWT signing | [auth.module.ts](../apps/backend/src/modules/auth/auth.module.ts) | `JWT_SECRET`, `expiresIn: 7d` (overridden per token) | New secret invalidates every session |
| Access token | [token.service.ts](../apps/backend/src/modules/auth/token.service.ts) | `sub`, `role`, `isBanned`, `isModerator`, 15 min | Payload is decoded by `proxy.ts` for the admin UX gate |
| Refresh token | same | 7 days, argon2 hash, rotation, reuse ⇒ revoke all | See the race in §9.4 |
| Cookie flags | [auth.controller.ts](../apps/backend/src/modules/auth/auth.controller.ts#L61-L73) | `httpOnly`, `secure` in prod, `sameSite`, `maxAge`, `path` | A wrong flag silently drops the session |
| Cookie names | same | `access_token`, `refresh_token` | Rename if another app shares the hostname |
| JWT extraction | [jwt.strategy.ts](../apps/backend/src/modules/auth/strategies/jwt.strategy.ts) | `access_token` cookie **then** bearer header | Bearer fallback lets non-browser clients use the API |
| Banned check | same | `validate()` throws 403 | Existing sockets are not re-checked |
| Guards | [jwt-auth.guard.ts](../apps/backend/src/modules/auth/guards/jwt-auth.guard.ts) | Passport `jwt` | — |
| WS ticket | [auth.controller.ts](../apps/backend/src/modules/auth/auth.controller.ts#L405-L431) | UUID, Redis `ticket:<uuid>`, 45 s, `GETDEL` | Key prefix and TTL are part of the socket contract |
| Rate limits | [main.ts](../apps/backend/src/main.ts) + controller | Global 10 / 6 s; login 3 / 6 s; ws-ticket 10 / 10 s | `@nestjs/throttler` v6 TTLs are **milliseconds**; the Swagger text saying "10 minutes" is stale |
| CORS | [cors-origins.ts](../apps/backend/src/common/config/cors-origins.ts) | `CORS_ORIGINS`, fallback `FRONTEND_URL`, comma-separated | `*` is invalid with credentials |
| Email links | [mail.service.ts](../apps/backend/src/common/mailer/mail.service.ts) | `FRONTEND_URL` | Must be the public web origin, not the API |

`APP_BASE_URL` appears in env examples but **is not read by the code**; only
`FRONTEND_URL` is. Set both for clarity, but do not expect `APP_BASE_URL` to
change email links.

---

## 7. WebSocket module inventory

| Piece | File | Setting | Reuse note |
| --- | --- | --- | --- |
| Adapter | [main.ts](../apps/backend/src/main.ts#L77-L85), [redis-io.adapter.ts](../apps/backend/src/common/redis/redis-io.adapter.ts) | `WS_DISTRIBUTED` gate | Off by default on one box |
| Notifications | [notifications.gateway.ts](../apps/backend/src/modules/notifications/gateway/notifications.gateway.ts) | `/`, both transports server-side, `cors: getCorsOrigins()` | Client forces WS |
| Chat | [chat.gateway.ts](../apps/backend/src/modules/chat/gateway/chat.gateway.ts) | `/chat`, `cors: getCorsOrigins()` | Room join is client-driven and replayed on reconnect |
| Handshake | both gateways | `server.use()` consumes a ticket with `GETDEL` | Must run here, not in `handleConnection`, or a fast client can emit first |
| Lifetime | both gateways | 30 min forced disconnect | Client does not auto-reconnect (§5.6) |
| Presence | [presence.service.ts](../apps/backend/src/common/redis/presence.service.ts) | `presence:socket:*` (45 s TTL), `presence:user:*`, `presence:online-users` | Key names are global to the Redis instance |
| Redis clients | [redis.module.ts](../apps/backend/src/common/redis/redis.module.ts) | one command client + pub/sub pair | Pub/sub pair only used by the distributed adapter |
| Queues | [queue.module.ts](../apps/backend/src/common/queue/queue.module.ts) | `notifications`, `audit`, `media-cleanup` | Queue names are global to the Redis instance |
| Client ticket | [ticket.ts](../apps/web/src/lib/websocket/ticket.ts) | `GET /auth/ws-ticket` through the BFF | Keep this call on the Vercel origin |
| Client sockets | [socket.ts](../apps/web/src/lib/websocket/socket.ts), [chat-socket.ts](../apps/web/src/lib/websocket/chat-socket.ts) | singleton, WS-only, 5 reconnect attempts | Do not gate initialization on `.connected` (past bug) |

---

## 8. Putting another app on this stack

### 8.1 First decide: separate or shared

| Approach | When | Cost / risk |
| --- | --- | --- |
| Separate everything (own VPC resources, EIP, distribution, Redis, DB, Vercel project) | Default for a new product | ~$15–18/month per app; zero cross-app coupling |
| Share the EC2 box, separate containers/ports | Two small apps, one operator | Must redo CloudFront routing and namespace Redis |
| Share Redis/CloudFront | Only with explicit namespacing | Highest risk of silent cross-app leakage (§8.4) |

The current Terraform is per-app by construction: `project_name` prefixes every
resource, but the remote state is a single local `tfstate` in `infra/`. For a
second app, copy `infra/` to its own directory/state (or use Terraform
workspaces with a remote backend) before applying.

### 8.2 Per-app checklist

#### AWS

- [ ] New `project_name`, region/instance size as needed.
- [ ] Separate Terraform state (copying `infra/` is fine; `tfstate` is gitignored).
- [ ] ECR repo per app; `deploy/aws/deploy.sh` hardcodes `REPO_NAME="echo-backend"`.
- [ ] New `random_password.origin_verify` (or a deliberate shared secret if one
      distribution fronts multiple origins — usually not worth it).
- [ ] Record `api_url`; it becomes both Vercel env values.
- [ ] Confirm the default VPC exists in the region (`data.aws_vpc.default`).
- [ ] Wait for the CloudFront distribution to be `Deployed`
      (`aws cloudfront wait distribution-deployed --id ...`) before the first
      `deploy.sh`; `wait_for_deployment = false` returns early.

#### Backend

- [ ] New `JWT_SECRET` (`openssl rand -base64 48`).
- [ ] New `DATABASE_URL` — **non-pooled** if `synchronize: true`; PgBouncer
      breaks TypeORM's prepared statements at boot.
- [ ] `REDIS_URL` — a dedicated Redis, or a different logical DB, or namespaced
      keys (§8.4).
- [ ] `CORS_ORIGINS` and `FRONTEND_URL` = the exact Vercel origin
      (`https://…`, no trailing slash, no wildcard).
- [ ] `ORIGIN_VERIFY_SECRET` injected by `deploy.sh`, never by hand.
- [ ] `TRUST_PROXY_HOPS=2` if the chain is browser → Vercel → CloudFront → EC2.
- [ ] Cookie names/flags if the app shares a hostname with another app.
- [ ] `CLOUDINARY_*` — prefixes are `echo/...` in
      [uploads.service.ts](../apps/backend/src/modules/uploads/services/uploads.service.ts);
      change the folder prefix for the new app.
- [ ] `SENTRY_DNS` (note the spelling — it is not `SENTRY_DSN`).
- [ ] SMTP/`EMAIL_FROM`/`SUPPORT_EMAIL`.
- [ ] Remove/guard the development-only controllers before exposing the origin
      (§9.7).

#### Web

- [ ] New Vercel project, Root Directory `apps/web`, include-outside-root on.
- [ ] `NEXT_PUBLIC_API_URL_PRODUCTION` and `NEXT_PUBLIC_WS_URL` set for
      **Production and Preview** (or "All environments").
- [ ] `next.config.ts` rewrite prefix (`/api/backend`) — change it if the Next app
      fronts more than one backend, or keep one prefix per backend.
- [ ] `proxy.ts` `publicApiRoutes` — add every new unauthenticated endpoint.
- [ ] `WS_URL` fallbacks (`http://localhost:3000`) are dev-only; leave them.
- [ ] If the backend has a global route prefix, update the rewrite, `axios`
      baseURL, `serverApi` paths and `publicApiRoutes` together.

#### Order of operations

1. `terraform apply`; wait for the instance `Online` and CloudFront `Deployed`.
2. Fill `deploy/aws/.env`; run `deploy.sh` once with a placeholder Vercel origin.
3. Create the Vercel project; set both `NEXT_PUBLIC_*` values; deploy.
4. Put the real Vercel origin into `CORS_ORIGINS` and `FRONTEND_URL`;
   `deploy.sh` again. The script force-recreates the container, so env changes
   always apply.
5. Verify with §10.4.

Forgetting step 4 gives the classic symptom: REST works (same-origin proxy, so
the browser never enforces CORS on it), but any direct API/polling socket call
fails CORS. A WS-only client still connects, because it does not use CORS.

### 8.3 Env matrix

| Variable | Backend (EC2 `.env`) | Vercel | Docker compose |
| --- | --- | --- | --- |
| `DATABASE_URL` | ✅ non-pooled | — | overridden to the `postgres` service |
| `REDIS_URL` | ✅ `redis://redis:6379` | — | set by compose |
| `JWT_SECRET` | ✅ | — | from `apps/backend/.env` |
| `CORS_ORIGINS` | ✅ Vercel origin(s) | — | must include `http://localhost:8080` |
| `FRONTEND_URL` | ✅ public web origin | — | `http://localhost:8080` |
| `ORIGIN_VERIFY_SECRET` | ✅ injected by `deploy.sh` | — | unset (local) |
| `TRUST_PROXY_HOPS` | ✅ `2` | — | `0` |
| `WS_DISTRIBUTED` | `false` on one box | — | `false` |
| `NEXT_PUBLIC_API_URL_PRODUCTION` | — | ✅ CloudFront URL | `http://nginx/backend` |
| `NEXT_PUBLIC_WS_URL` | — | ✅ CloudFront URL | browser-visible entrypoint only |
| `NEXT_PUBLIC_API_URL_DEVELOPMENT` | — | not used | build arg, if any |
| `CLOUDINARY_*`, `SMTP_*`, `SENTRY_DNS` | ✅ | — | ✅ |

> The root `docker-compose.yml` sets `NEXT_PUBLIC_WS_URL: http://nginx`, which is
> baked into browser JS and cannot resolve outside the compose network. If that
> stack is meant to be opened in a browser, it must be the public entrypoint
> (e.g. `http://localhost:8080`). The AWS/Vercel path does not have this problem.

### 8.4 If you share infrastructure, namespace these

All of these are global to the Redis instance today:

| Thing | Current value | Collision effect |
| --- | --- | --- |
| WS tickets | `ticket:<uuid>` | App A's ticket could be consumed by app B's gateway |
| Presence | `presence:socket:*`, `presence:user:*`, `presence:online-users` | Online lists merge across apps |
| BullMQ queues | `notifications`, `audit`, `media-cleanup` | App B's worker consumes app A's jobs |
| Socket.IO adapter channel | library default (`socket.io`) | Broadcasts/rooms cross between apps if `WS_DISTRIBUTED=true` both |
| Cookies | `access_token`, `refresh_token` | If both apps are on one hostname/path, sessions overwrite each other |
| JWT | one `JWT_SECRET` | Token from app A accepted by app B (same key) |
| Cloudinary folder | `echo/posts/<userId>` | Media from both apps mixes; cleanup jobs may delete the wrong asset |
| CloudFront origin secret | one per distribution | Sharing a distribution with two origins needs one secret per origin behavior |
| ECR repo / image tag | `echo-backend:<sha>` | Different apps overwrite each other's tags |

Cheapest safe options, in order:

1. Separate Redis instance/container per app (what the current compose does).
2. A separate Redis logical DB (`redis://host/1`) plus app-prefixed queue and
   channel names. BullMQ supports a `prefix`; the Redis adapter supports `key`.
3. At minimum, change the hardcoded key prefixes and queue names in code.

The cookie/JWT collisions are **not** fixed by Redis namespacing; use separate
hostnames and secrets.

### 8.5 Custom domain

If you add one:

- ACM certificate must be in **us-east-1** for CloudFront, and the distribution
  needs `aliases` + `viewer_certificate.acm_certificate_arn`.
- Every Vercel env var changes; redeploy the web app (build-time).
- `CORS_ORIGINS` and `FRONTEND_URL` change; redeploy the backend.
- The new host has a **new cookie jar**; everyone signs in again. Apex vs `www`
  are separate.
- You can finally switch the CloudFront origin to HTTPS (`origin_protocol_policy
  = "https-only"`) with a certificate on the origin or an ALB. Until then, the
  session cookies and the origin secret cross the public internet in plaintext
  between CloudFront and EC2.
- The free `*.cloudfront.net` certificate pins `minimum_protocol_version =
  "TLSv1"`. A custom certificate is the only way to raise it.

### 8.6 Preview deployments

- Set both `NEXT_PUBLIC_*` vars for Preview. Without them the rewrite manifest is
  empty and SSR/socket code falls back to localhost.
- Cookies are host-only to the preview hostname; they work independently.
- REST through the rewrite still works without CORS (same-origin from the
  browser's point of view).
- Add the preview origin to `CORS_ORIGINS` only if you enable polling/direct API
  calls. Vercel preview hostnames are per-deployment, so an exact-match list is
  impractical; use a stable preview domain or accept WS-only behavior.
- If Vercel Deployment Protection is on, the browser must pass Vercel auth before
  the app (and therefore the sockets) can load.

### 8.7 Multiple apps on one hostname

Path-based multi-app routing (`/app-a`, `/app-b`) is the worst fit for this stack:

- cookies are `path=/` and named generically;
- the Next rewrite prefix is fixed;
- `proxy.ts` gating and `publicApiRoutes` are global;
- the websocket path `/socket.io` and `/chat` is fixed.

Prefer one hostname per app (a subdomain per app is enough). If you must share,
rename cookies per app, prefix every route, and use a distinct websocket path per
app.

---

## 9. Hardening and known gaps

Ordered roughly by impact. Each is current code, not hypothetical.

### 9.1 Miss a CORS origin and preview/direct calls fail (medium)

`CORS_ORIGINS` is read once at module import for the gateways and at bootstrap
for Express. A missing origin does not affect same-origin REST through the
rewrite, which is why "REST works but the socket doesn't" is the usual symptom.
Keep a wildcard out of the list; `credentials: true` with `*` is invalid.

### 9.2 `ORIGIN_VERIFY_SECRET` is fail-open (high)

[main.ts](../apps/backend/src/main.ts#L59-L75) only installs the check when the
env var is present. A deploy without Terraform state prints a warning and then
serves an unauthenticated origin. For production, make the process exit when
`NODE_ENV=production` and the secret is missing.

### 9.3 Sockets die permanently after 30 minutes (high, UX)

Both gateways call `socket.disconnect()` at 30 minutes. Socket.IO delivers that
as `"io server disconnect"`, and the client's `destroy()` prevents automatic
reconnection. Both stores only flip `isConnected: false`. Result: live updates
stop until reload. Fix options: listen for
`disconnect(reason === "io server disconnect")` and call `socket.connect()`, or
replace the server-side disconnect with a re-auth handshake, or reconnect on a
timer client-side.

### 9.4 Refresh rotation can revoke every session (high)

Three refreshers (proxy, axios, SSR header) plus rotation + reuse detection plus
**no cross-request lock**:

- two RSC requests, two tabs, or a navigation and an XHR can all send the same
  refresh token `R1`;
- the first rotates `R1 → R2`;
- the second sees `R1` already revoked and
  [revokeAllForUser](../apps/backend/src/modules/auth/token.service.ts) fires,
  logging the user out everywhere.

Suggested fixes: a short idempotency window in `rotateRefreshToken` (a revoked
token used within N seconds returns the current session's new pair instead of
triggering theft handling), a Redis `SET NX` lock per token with waiters
retrying, or a single refresher (client-only) with the proxy relying on the
cookie. Do not ship a second app on this stack without deciding which one you
want.

Related, smaller: for `/api/backend/*` requests the proxy refreshes and forwards
the **old** `Cookie` header to the backend (it only adds
`x-internal-access-token`, which the backend ignores). The XHR gets a 401 and
the axios interceptor refreshes a second time. It usually works, but it is a
needless rotation and another chance to hit the race above.

### 9.5 Vercel's 4.5 MB body limit vs the avatar route (medium)

Vercel enforces a ~4.5 MB request-body ceiling on Function/rewrite-proxied
traffic. Post/chat media avoids it by uploading directly to Cloudinary, but
`PATCH /users/me` still accepts a multipart avatar through the rewrite and
[file-validation.pipe.ts](../apps/backend/src/common/pipes/file-validation.pipe.ts)
allows 10 MB. Anything over the Vercel ceiling fails before the backend sees it.
For a new app, route avatars through the signed direct upload too, or keep the
limit below 4.5 MB.

### 9.6 `/health` depends on the public internet (medium)

[healthcare.controller.ts](../apps/backend/src/common/controllers/healthcare.controller.ts)
pings `https://docs.nestjs.com` on every health check. If that site is slow or
down, the container is marked unhealthy and `deploy.sh` fails its 100-second
retry even though the app is fine. A liveness endpoint should check local
dependencies only. The memory thresholds (300 MB) are also tight on a 2 GB box
under load.

### 9.7 Development endpoints are publicly reachable through CloudFront (medium)

Origin verification passes every request that came through your distribution,
including:

- `GET /email/test?to=...` — sends mail through your SMTP with no auth;
- `GET /health/debug-sentry` — throws an error to burn Sentry quota;
- Swagger at `/api` — full API docs.

Remove or guard these in production before pointing a public domain at it.

### 9.8 SameSite=None widens the CSRF surface (low–medium)

Every browser request is same-origin through the BFF, so the access token does
not need `None`. `Lax` would keep the same functionality and withhold the cookie
on cross-site requests. If you keep `None`, the backend has no CSRF token; it
relies on CORS (which does not stop simple form posts) and JSON content types.
For a new app, use `Lax` unless you have a concrete cross-site client.

### 9.9 `x-internal-access-token` is trusted from the incoming request (low)

`proxy.ts` sets the header when it refreshes but does not strip a client-supplied
one. `serverApi` will use any value it finds to build the `Cookie` header. The
backend still verifies the JWT signature, so this is not an auth bypass — but it
is an unnecessary trust path. Strip/overwrite the header unconditionally at the
top of the proxy.

### 9.10 Rate limits are in-memory and the TTL unit is milliseconds (low)

`@nestjs/throttler` v6 `ttl` is ms. Global = 10 requests / 6 s; login = 3 / 6 s;
ws-ticket = 10 / 10 s. In-memory storage resets on deploy and is per instance.
With multiple instances the effective limits multiply. `TRUST_PROXY_HOPS=2` is
what makes `req.ip` the real client rather than Vercel's egress IP; verify the
chain with a temporary log before trusting per-IP limits (CloudFront appends the
viewer IP to the incoming `X-Forwarded-For`).

### 9.11 CloudFront changes are asynchronous (medium)

`wait_for_deployment = false` means `terraform apply` returns before the
distribution is live. On a fresh apply, `deploy.sh` can health-check a
distribution that is not ready yet; on a secret rotation, `deploy.sh` ships the
new `ORIGIN_VERIFY_SECRET` while CloudFront still sends the old value → 403s
until propagation finishes. Set `wait_for_deployment = true` or wait explicitly
before deploying.

### 9.12 Deployment and rollback caveats (medium)

- The image is built from the working tree but tagged with `HEAD`.
- `deploy.sh <tag>` rebuilds; it does not deploy an existing ECR image.
- No remote Terraform backend; state (and therefore the instance id and origin
  secret) is local to the machine that applied it.
- Env values are base64 in SSM command history.

### 9.13 Redis life is tied to the EC2 instance (medium)

`user_data_replace_on_change = true` replaces the instance when user-data
changes, and the Redis volume lives on that instance's Docker volume. Instance
replacement wipes presence, tickets, BullMQ queues and the Redis cache. The DB is
external, so this is survivable, but in-flight jobs are lost.

### 9.14 TLS and plaintext origin (high for confidentiality)

The free `*.cloudfront.net` certificate requires `origin_protocol_policy =
"http-only"`. Session cookies, the origin secret and all API traffic cross the
public internet unencrypted between CloudFront and EC2. The security group
limits who can connect, not who can read. Add a custom domain + ACM certificate
(origin HTTPS) before handling real user data.

### 9.15 Sentry / config nits (low)

- `SENTRY_DNS` (not `SENTRY_DSN`); a new app will silently run with Sentry
  disabled if it sets the standard name.
- `sendDefaultPii: true`.
- `APP_BASE_URL` is unused; `FRONTEND_URL` is the one that matters.
- The DB connection sets `ssl: { rejectUnauthorized: false }`; tighten with a CA
  if the provider supports it.

---

## 10. Runbook

### 10.1 First deploy

```bash
# 1. Infrastructure
cd infra
terraform init
terraform plan -out tfplan
terraform apply tfplan
aws cloudfront wait distribution-deployed \
  --id "$(terraform output -raw cloudfront_domain | cut -d. -f1)"
aws ssm describe-instance-information   # wait for Online

# 2. Backend env
cp deploy/aws/.env.example deploy/aws/.env   # fill in real values
./deploy/aws/deploy.sh

# 3. Vercel: import the repo, root apps/web, include files outside root
#    Set NEXT_PUBLIC_API_URL_PRODUCTION and NEXT_PUBLIC_WS_URL for Production
#    and Preview. Deploy.

# 4. Close the loop with the real Vercel origin
#    edit CORS_ORIGINS / FRONTEND_URL in deploy/aws/.env
./deploy/aws/deploy.sh

# 5. Verify
curl -fsS "$(terraform -chdir=infra output -raw api_url)/health"
```

### 10.2 Redeploying

- Backend: `./deploy/aws/deploy.sh` (builds current tree, tags `HEAD`).
- Web: push to the connected branch, or redeploy after changing env.
- Changing `NEXT_PUBLIC_*` always needs a Vercel redeploy.
- Changing backend env can be applied with `deploy.sh`; it force-recreates.

### 10.3 Rollback

- Web: Vercel → Deployments → promote a previous deployment.
- Backend: there is no first-class rollback. Either run the SSM compose block
  manually with an older `BACKEND_IMAGE` tag (the image is still in ECR for the
  last 10 builds), or add a `--no-build` mode to `deploy.sh` before you need it.
  `./deploy/aws/deploy.sh <old-sha>` will **not** roll back.

### 10.4 Verification

| Check | Expected |
| --- | --- |
| `curl <cloudfront>/health` | 200 JSON, all indicators up |
| DevTools → Application → Cookies | `access_token`, `refresh_token` on `app.vercel.app`, HttpOnly, Secure, correct SameSite |
| DevTools → Network → login | 200 from `/api/backend/auth/login`; response has two `Set-Cookie` |
| DevTools → Network → WS | `wss://<dist>.cloudfront.net/socket.io/?EIO=4&transport=websocket` (and `/chat/`) |
| DevTools → Network → REST | requests only to the Vercel origin, never CloudFront |
| SSR page source | user-specific markup present before hydration |
| Backend logs | connection/handshake lines after login |
| After 15 min idle | next request refreshes; cookie `access_token` changes |

### 10.5 Troubleshooting

| Symptom | Likely cause | Check |
| --- | --- | --- |
| Login returns 200 but the session is gone immediately | cookie dropped: `Secure` over plain HTTP, or wrong `NODE_ENV` | DevTools cookie jar; `NODE_ENV` |
| REST works, socket fails | wrong `NEXT_PUBLIC_WS_URL`, CORS_ORIGINS, or ticket 401 | Network tab; `/auth/ws-ticket` response |
| Every backend request is 403 | `X-Origin-Verify` mismatch / missing `ORIGIN_VERIFY_SECRET` / CloudFront not propagated | backend logs; `terraform output origin_verify_secret` vs `/opt/echo/.env` |
| 502/504 from CloudFront | container still booting (synchronize + Nest) | `docker compose logs`; deploy retries 100 s |
| SSR page renders empty but client fills in | SSR couldn't reach CloudFront, or 5 s timeout | Vercel function logs; `NEXT_PUBLIC_API_URL_PRODUCTION` |
| Preview deploy calls localhost | `NEXT_PUBLIC_*` not set for Preview | Vercel env scopes; rebuild |
| Users randomly logged out | refresh race / reuse detection | §9.4; backend audit `SUSPICIOUS_ACTIVITY` / `REUSED_REFRESH_TOKEN` |
| 429 on login / ws-ticket | throttler (3 / 6 s login; 10 / 10 s ticket) | per-tab socket count; `TRUST_PROXY_HOPS` |
| Live updates stop after ~30 min | server-forced socket disconnect | §9.3 |

---

## 11. File map

| Concern | File |
| --- | --- |
| Rewrite to CloudFront | [apps/web/next.config.ts](../apps/web/next.config.ts) |
| Session gate, refresh, admin gate | [apps/web/src/proxy.ts](../apps/web/src/proxy.ts) |
| Browser REST client | [apps/web/src/lib/api/axios.ts](../apps/web/src/lib/api/axios.ts) |
| API base URL (SSR/rewrite) | [apps/web/src/lib/api/base-url.ts](../apps/web/src/lib/api/base-url.ts) |
| SSR fetch + cookie copy | [apps/web/src/lib/server/api.ts](../apps/web/src/lib/server/api.ts) |
| SSR user / role | [apps/web/src/lib/server/user.ts](../apps/web/src/lib/server/user.ts), [role.ts](../apps/web/src/lib/server/role.ts) |
| SSR prefetch | [apps/web/src/lib/server/prefetch.ts](../apps/web/src/lib/server/prefetch.ts) |
| Socket clients + ticket | [apps/web/src/lib/websocket/](../apps/web/src/lib/websocket/) |
| Auth cookies / ws-ticket | [apps/backend/src/modules/auth/auth.controller.ts](../apps/backend/src/modules/auth/auth.controller.ts) |
| Rotation / reuse detection | [apps/backend/src/modules/auth/token.service.ts](../apps/backend/src/modules/auth/token.service.ts) |
| JWT extraction | [apps/backend/src/modules/auth/strategies/jwt.strategy.ts](../apps/backend/src/modules/auth/strategies/jwt.strategy.ts) |
| CORS / origin verify / adapter | [apps/backend/src/main.ts](../apps/backend/src/main.ts) |
| CORS list | [apps/backend/src/common/config/cors-origins.ts](../apps/backend/src/common/config/cors-origins.ts) |
| Chat gateway | [apps/backend/src/modules/chat/gateway/chat.gateway.ts](../apps/backend/src/modules/chat/gateway/chat.gateway.ts) |
| Notifications gateway | [apps/backend/src/modules/notifications/gateway/notifications.gateway.ts](../apps/backend/src/modules/notifications/gateway/notifications.gateway.ts) |
| Redis adapter / presence | [apps/backend/src/common/redis/](../apps/backend/src/common/redis/) |
| Infrastructure | [infra/main.tf](../infra/main.tf), [user-data.sh](../infra/user-data.sh) |
| Image build + SSM deploy | [deploy/aws/deploy.sh](aws/deploy.sh) |
| EC2 compose | [deploy/aws/compose.yml](aws/compose.yml) |

---

## Appendix: every request path at a glance

| Path | Browser sees | Goes through | Auth | Cookies |
| --- | --- | --- | --- | --- |
| Login / signup | `app.vercel.app/api/backend/auth/*` | Vercel rewrite → CloudFront → EC2 | credentials | set here, stored on Vercel |
| Any REST call | `app.vercel.app/api/backend/*` | Vercel rewrite → CloudFront → EC2 | `access_token` cookie | forwarded by Vercel |
| SSR / RSC fetch | server-side, not visible | Vercel function → CloudFront → EC2 | copied `Cookie` (+ refreshed header) | server-side only |
| Token refresh (page) | `app.vercel.app/...` | `proxy.ts` → CloudFront → EC2 | `refresh_token` cookie | rotated via proxy response |
| Token refresh (XHR) | `app.vercel.app/api/backend/auth/refresh` | Vercel rewrite → CloudFront → EC2 | `refresh_token` cookie | rotated via rewrite response |
| Socket ticket | `app.vercel.app/api/backend/auth/ws-ticket` | Vercel rewrite → CloudFront → EC2 | `access_token` cookie | forwarded by Vercel |
| Socket connect | `wss://<dist>.cloudfront.net/socket.io` | CloudFront → EC2 | **ticket** (Redis, single use) | none |
| Media upload | `api.cloudinary.com` | direct | signature | none |
| Media read | `res.cloudinary.com` | direct/CDN | none | none |
| Email link | `app.vercel.app/verify-email?...` | Vercel | token in query | — |

## References

External behavior that this doc relies on:

- [CloudFront WebSocket idle timeout (10 min, not adjustable) — AWS re:Post](https://repost.aws/questions/QU05nkjxdfRC2E67FGICmP3g/how-to-increase-cloudfront-websockets-idle-timeout)
- [Use WebSockets with CloudFront distributions — AWS docs](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/distribution-working-with.websockets.html)
- [CloudFront X-Forwarded-For behavior — AWS docs](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html)
- [Next.js 16: middleware.ts renamed to proxy.ts (Node.js runtime)](https://nextjs.org/docs/messages/middleware-to-proxy)
- [Vercel 4.5 MB request/response body limit](https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions)
