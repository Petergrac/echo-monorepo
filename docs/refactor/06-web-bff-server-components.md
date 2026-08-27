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

- [ ] **Remove `next-auth`** (FE-6) — unused. Keep NestJS as the auth authority.
- [ ] **Server fetch wrapper** (`lib/server/api.ts`, server-only, `import 'server-only'`) —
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
- [ ] **Edge middleware** (`src/middleware.ts`) — mirrors the reference `proxy`:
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
- [ ] **BFF route handlers / server actions** (`app/api/bff/*` or actions) for login, logout,
      refresh, and any mutation that must Set-Cookie — tokens stay server-side; responses carry
      only user/data, never tokens.
- [ ] **CSRF:** if the backend issues a CSRF token (as the reference does), fetch it via a public
      BFF route and attach it on mutating requests; keep it out of the token path.
- [ ] **WebSocket auth:** the socket can no longer use a client-held token — it uses the
      **one-time ticket** minted server-side (see [Phase 4 → WebSocket auth v2](04-realtime-scale.md#websocket-auth-v2-ticket-based--no-client-held-token)).
- [ ] **Convert high-value read pages to Server Components** (incremental — see strategy):
      feed, `[username]` profile, `posts/[postId]`, bookmarks, explore, notifications list,
      hashtag. Fetch initial data server-side; hydrate islands with TanStack Query.
- [ ] **Keep interactivity as client islands:** composer/edit, like/bookmark/repost buttons,
      infinite-scroll trigger, chat, follow button — hydrated from server `initialData`.
- [ ] **Client axios wrapper** stays only for island calls; point it at the auth-aware BFF, keep
      its single-flight refresh, and stop stashing the access token in Zustand stores
      (`setAccessToken`/`setChatAccessToken`) — sockets authenticate via the cookie/BFF, not a
      JS-held token (removes FE-7's client-held token). For the WS handshake, mint a short-lived
      socket ticket via a BFF endpoint if a bearer is truly needed, rather than exposing the JWT.

## Complete the missing auth pages

The backend has the endpoints, but the web has **orphan components with no `page.tsx`** (so they
aren't routable) and some pages don't exist at all. Wire them as real routes (they're in the
middleware public-route list) using BFF route handlers to the backend:

| Route | Backend endpoint | Status today |
|---|---|---|
| `/forgot-password` | `POST /auth/request-password-reset` | component `forgot-password.tsx` exists, **no `page.tsx`** |
| `/reset-password?token=` | `POST /auth/reset-password` | **missing entirely** |
| `/verify-email?token=` | `GET /auth/verify-email?token=` | component `verify/VerifyEmail.tsx` exists, **no `page.tsx`** |

- [ ] Wire `/forgot-password` and `/verify-email` as routable `page.tsx` (reuse the existing
      components), and create `/reset-password` (reads the token from the query, posts new
      password). Validate inputs with the shared `@echo/shared` schemas.
- [ ] Route these through **public** BFF handlers (no session required) — they're in the
      middleware public-API list so a logged-out user isn't bounced to `/login`.
- [ ] Handle the success/expired-token/used-token states with clear UX; on verify/reset success,
      send the user to login or straight into a session.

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
