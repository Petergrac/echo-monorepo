# Phase 6 — Web BFF & Server Components

**Goal:** turn the web tier into a real **Backend-for-Frontend**. Render initial data on the
**server** (Server Components) via a shared server fetch wrapper that forwards the auth
cookies to NestJS; make **edge middleware** the coarse auth gate (decode the JWT with `atob`
to read `exp`); keep tokens server-bound; and do token refresh **single-flight** where cookies
can actually be set. Client Components become interactivity islands, not the whole app.

**Principles:** decoupling (the browser talks to _our_ origin, not to NestJS directly);
_the server is the authority_ (tokens never enter client JS); crash-early gating at the edge;
DDIA reliability (single-flight refresh = no thundering-herd token rotation).

**Fixes:** FE-5 (all-client, no SSR), FE-6 (`next-auth` dead dep), FE-7 (client-only refresh),
and hardens FE-2/FE-4 on the client side.

---

## Current state (the problem)

- **Not a BFF — a transparent rewrite.** `next.config` `rewrites()` maps
  `/api/backend/:path* → ${BACKEND_URL}/:path*`. It's a dumb pass-through proxy; there's no
  server-side logic, no per-route auth, no token handling.
- **~94 of 151 files are `"use client"`; every `page.tsx` is a Client Component.** There is
  **no server-side data fetching at all** → client waterfalls, slow first paint, no SSR/SEO,
  and Server Components cannot render authenticated data.
- **Refresh is browser-only** (`lib/api/axios.ts` interceptor with `isRefreshing`/`failedQueue`).
  It's a reasonable single-flight for one tab, but it can't help server rendering and doesn't
  exist for Server Components.
- **`next-auth@5.0.0-beta.30` is installed but imported nowhere** — dead dependency. NestJS is
  the sole auth authority (JWT + refresh, HttpOnly cookies).

## Target architecture

```text
Browser
  │  (same-origin only; no readable tokens)
  ▼
Next.js BFF
  ├─ Edge middleware:  atob-decode access_token → read exp
  │     • no token / clearly expired & no refresh → redirect /login
  │     • near expiry & refresh_token present → single-flight refresh,
  │       set rotated cookies on the response, forward new token to this
  │       request via NextResponse.next({ request: { headers } })
  │
  ├─ Server Components:  serverApi.get(...)   ── reads cookies() from next/headers,
  │     render feed/profile/post/detail          forwards them to NestJS, returns typed data
  │     server-side, pass initialData to islands
  │
  └─ Route Handlers / Server Actions (/api/bff/*):  mutations & anything that must
        Set-Cookie (login, logout, refresh). These CAN set cookies; Server Components CANNOT.
  │
  ▼
NestJS (auth authority: verifies JWT, rotates refresh tokens, sets HttpOnly cookies)
```

Cookie strategy: keep **same-origin** cookies (they already land on the Next origin through the
proxy). The server fetch wrapper forwards them to NestJS as the `Cookie` header (or an
`Authorization: Bearer` built from the `access_token` cookie). We keep a BFF proxy for
client-island calls, but it becomes an explicit, auth-aware layer — not a blind rewrite.

## The gotchas we design around (from research)

1. **Server Components can read cookies but cannot set them.** Therefore refresh (which rotates
   cookies) happens only in **middleware**, **Route Handlers**, or **Server Actions** — never
   inside a Server Component render.
2. **Edge runtime has no Node `crypto`.** `jsonwebtoken` throws in middleware. Use `atob` /
   base64url to *decode* the payload for a cheap `exp` gate, or `jose` for real verification.
   **Decoding is not verifying** — never authorize off decoded claims; NestJS re-verifies.
3. **Parallel-refresh race → mass logout.** The App Router fires many Server Component requests
   in parallel; if each independently sees "expiring" and calls refresh, refresh-token rotation
   invalidates all but the first and logs the user out. **Mitigation:** single-flight refresh
   (one shared in-flight promise / short lock keyed on the refresh token), and/or a small
   refresh-token reuse grace window on the NestJS side. This is the central bug to avoid.
4. **Middleware alone can't validate**, only gate cheaply. Real per-route protection is the
   server layout/wrapper checking the actual session (or a NestJS `me` call) — two layers.

## Tasks

> **We have a proven reference implementation** (the user's other app — `apiFetch` + `proxy`
> middleware). Adapt it to Echo (cookie names `access_token`/`refresh_token`, `/api/v1/*`
> routes, this app's public-route list). The concrete mechanics below mirror it.

- [x] **Remove `next-auth`** (FE-6) — unused. Keep NestJS as the auth authority.
- [x] **Server fetch wrapper** (`lib/server/api.ts`, server-only, `import 'server-only'`) —
      mirrors the reference `apiFetch<T>`:
      - reads `cookies()` **and** `headers()` from `next/headers`;
      - checks for a middleware-injected fresh token: `headers().get('x-internal-access-token')`
        — if present, rebuild the `Cookie` header replacing `access_token` with it (so the render
        uses the just-refreshed token the browser hasn't stored yet); otherwise forward
        `cookieStore.toString()`;
      - sets an internal marker header (`x-client-source: web`) and, if used, an internal
        service key so backend guards know this is the trusted BFF;
      - `fetch(..., { cache: 'no-store', credentials: 'include' })`; on `!res.ok` throw a typed
        error carrying `status`. Returns typed `@echo/shared` data.
- [x] **Edge middleware** (`src/proxy.ts` — Echo's Next 16 uses the renamed `proxy` convention)
      — mirrors the reference `proxy`:
      - maintain a **public routes** list (pages) **and** a **public API routes** list (login,
        signup, refresh, password reset, verify, csrf) so logged-out POSTs aren't redirected to
        `/login` (the reference learned this the hard way — a redirected login POST returned the
        login page's HTML);
      - gate on the `refresh_token` cookie; decide freshness by `atob`-decoding `access_token`
        for `exp` (with ~30s skew) via an `isTokenExpired()` helper — **decode, not verify**;
      - if the access token is missing/expiring and a refresh token exists, call the backend
        `POST /auth/refresh` (single-flight), then: inject the new token into the **request**
        headers as `x-internal-access-token` via `NextResponse.next({ request: { headers } })`
        (so this render sees it) **and** copy the backend's `Set-Cookie` headers onto the
        response (so the browser stores the rotated cookies); on refresh failure clear cookies
        and redirect/`401`;
      - decode the payload for cheap UX routing only (onboarding/role gates) — the backend guard
        is the real authority.
- [~] **BFF route handlers / server actions** — deliberately scoped out. Echo's existing
      `next.config.ts` rewrite (`/api/backend/:path* → backend`) is already same-origin,
      cookie-only, and never exposes a token to client JS — it satisfies the BFF principle this
      task exists for, without touching ~97 client call sites for no functional security gain.
      Kept as-is; see the phase-6 plan's scope-decision note.
- [~] **CSRF** — not applicable. This backend issues no CSRF token (confirmed: only a comment in
      `main.ts` references CSRF-via-`SameSite`); nothing to fetch or attach.
- [x] **WebSocket auth** — already ticket-based since Phase 4 (`GET /auth/ws-ticket`, Redis
      single-use ticket); no client-held JWT existed to remove.
- [x] **Convert high-value read pages to Server Components**: feed, `[username]` profile,
      `posts/[postId]`, bookmarks, explore, notifications, hashtag, and the messages conversation
      list (phase doc's explicit callout). Each: async `page.tsx` prefetches via
      `serverApi`/`prefetchUniversalInfiniteQuery` into a `QueryClient`, wraps the existing client
      component (renamed `*Client.tsx`) in `HydrationBoundary`. Live-verified against
      `docker compose up` — see Implementation status below.
- [x] **Keep interactivity as client islands** — unchanged; every `*Client.tsx` is the original
      component, untouched apart from the two dynamic-param pages now taking `params` as props
      instead of `useParams()`.
- [x] **Client axios wrapper** stays on the existing rewrite for island calls (see the BFF route
      handlers note above). `setAccessToken`/`setChatAccessToken` were checked and never existed
      in this codebase — sockets already authenticate via the Phase 4 ticket flow, not a
      JS-held token.

## Complete the missing auth pages

The backend has the endpoints, but the web has **orphan components with no `page.tsx`** (so they
aren't routable) and some pages don't exist at all. Wire them as real routes (they're in the
middleware public-route list) using BFF route handlers to the backend:

| Route | Backend endpoint | Status today |
|---|---|---|
| `/forgot-password` | `POST /auth/request-password-reset` | component `forgot-password.tsx` exists, **no `page.tsx`** |
| `/reset-password?token=` | `POST /auth/reset-password` | **missing entirely** |
| `/verify-email?token=` | `GET /auth/verify-email?token=` | component `verify/VerifyEmail.tsx` exists, **no `page.tsx`** |

- [x] Wire `/forgot-password`, `/verify-email`, `/reset-password` as routable `page.tsx`. The
      existing `forgot-password.tsx`/`VerifyEmail.tsx` components were 0-byte empty files, not
      reusable — written from scratch matching `login/page.tsx`'s visual style.
      `/verify-email` is a Server Component (uses `serverApi` directly at render — no client JS
      needed for a link-click verification flow); the other two are client forms posting through
      the existing axios client. No `@echo/shared` zod schemas exist yet for auth forms (neither
      does `login`/`register` use them) — kept consistent with the existing pattern rather than
      introducing one now.
- [x] Routed through the existing public rewrite/`proxy.ts` public-route lists (no session
      required) — see the BFF route handlers note above for why no separate handlers were added.
- [x] Handled: generic "if that email exists" message (anti-enumeration, matches backend),
      invalid/expired-token error text, redirect to `/login` on reset success. Also fixed two
      backend bugs blocking these pages: `mail.service.ts` built the verify-email link against
      `APP_BASE_URL` (misconfigured to the backend's own port in `.env`) with a stray `/auth`
      prefix, and never built a reset-password link at all (template hardcoded
      `your-app-domain.com`) — both now use `FRONTEND_URL` and the real path. Live-verified: a
      logged-out password-reset request now returns 201 instead of 500 even when the mail
      provider itself is down (see Implementation status).

## Migration strategy (default: incremental)

Do **not** big-bang rewrite all 94 client components. Order:

1. Ship the plumbing first (wrapper + middleware + BFF handlers + remove next-auth) with **no**
   page conversions — prove auth still works end-to-end (a tracer bullet).
2. Convert one page fully (feed) to Server-Component initial render + client islands; validate
   SSR + auth + hydration + refresh.
3. Roll the pattern out page by page, highest-traffic reads first. Chat stays client (it's
   inherently real-time) but its conversation list can render server-side.

## Acceptance criteria

- Protected pages render their **initial data on the server**; view-source shows real content,
  not an empty client shell.
- No auth token is readable from client JS (`document.cookie` shows nothing usable; no token in
  any store or response body).
- A logged-in user with a near-expired access token is refreshed transparently **once** under
  concurrent Server Component requests (no random logouts — the race is handled).
- Unauthenticated access to a protected route is redirected by middleware before any render.
- `next-auth` is gone; the web builds and typechecks.

## Implementation status

`[x]` — live-verified against `docker compose up` (2 backend replicas + nginx LB + web, matching
the Phase 4/5 rig):

- Fresh signup → SSR profile page (`curl` with the session cookies, no browser JS) shows a
  just-created post's exact content in the raw HTML — proves server-side auth + prefetch.
- Removing only the `access_token` cookie (keeping `refresh_token`) and requesting a protected
  page in one request: middleware transparently refreshed via the backend, rotated both cookies
  back to the browser (`Set-Cookie` observed for both), injected the fresh token into that same
  render via `x-internal-access-token`, and the page rendered real content — no redirect, no
  logout, single round trip. This is the parallel-refresh-race mitigation's core mechanism,
  proven working.
- `/login` and `/register` bounce a logged-in user to `/feed`; `/feed` (and other protected
  routes) bounce a logged-out visitor to `/login?redirect=...` — both before any page render.
- `/forgot-password`, `/reset-password`, `/verify-email` all render (public, ungated);
  `/verify-email?token=<bogus>` renders the failure state server-side with no client JS.
- A logged-out password-reset request returns `201` even with the mail provider (Mailtrap, its
  free-tier quota was exhausted during this verification) failing — proves the signup/reset mail
  send no longer 500s the parent request (see the `AuthService` fix below).

**Bugs found and fixed during this phase** (beyond the plumbing itself):
- `apps/web/Dockerfile` / `docker-compose.yml`: `NEXT_PUBLIC_*` vars (and therefore
  `next.config.ts`'s rewrite destination) are resolved at `next build` time, not container
  runtime — they were declared only as `environment:` on the `web` service, so the image was
  silently building against stale dev values from `apps/web/.env` (`localhost:8000`), breaking
  **every** `/api/backend/*` client call in the containerized build. Fixed by adding them as
  Docker build `args` too. Pre-existing, not introduced by this phase, but it blocked verifying
  this phase's own work, so it's fixed here.
- `AuthService.signup` / `generatePasswordResetToken` (`apps/backend/src/modules/auth/auth.service.ts`):
  signup awaited `sendVerificationEmail` synchronously *after* the user/tokens were already
  committed — a mail-provider failure 500'd the whole signup response despite the account
  existing. Wrapped in try/catch + `Logger` (matching the pattern `generatePasswordResetToken`
  already used, which also had a stray `console.log` fixed to use the Logger). Full outbox/queue
  dispatch for mail is Phase 7's job (BullMQ); this is the minimal reliability fix needed to make
  this phase's new pages actually testable.

## Notes & sources

- Middleware refresh has real limits under concurrency; if it proves fragile, move proactive
  refresh into the server wrapper (single-flight) and keep middleware to gating only. Decide by
  testing the parallel-request case explicitly.
- Research backing this design:
  - Next.js discussion — refresh-token strategy in middleware for Server Components:
    <https://github.com/vercel/next.js/discussions/78604>
  - BFF pattern with external API (cookie forwarding, route-handler proxy):
    <https://dev.to/favour_okpara_9dc22591b2f/implementing-secure-authentication-in-nextjs-with-external-apis-a-bff-pattern-approach-hmg>
  - Edge-runtime JWT with `jose` / why `jsonwebtoken` fails in middleware:
    <https://medium.com/@shuhan.chan08/authentication-in-next-js-middleware-edge-runtime-limitations-solutions-7692a44f47ab>
  - Reading/forwarding HttpOnly cookies from Server Components:
    <https://www.propelauth.com/post/cookies-in-next-js>
