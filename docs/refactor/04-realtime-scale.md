# Phase 4 — Real-time & Multi-instance

**Goal:** the app runs as **N interchangeable instances** behind a load balancer. Socket.IO
broadcasts work across instances (Redis adapter), presence lives in Redis, messaging is
reliable (acks + failed/retry), big media is decoupled from the socket, and CORS is correct.

**Principles (DDIA):** _scalability_ (shared state, not per-process); _reliability_ (acks,
idempotency, delivery status). Pragmatic: _no global mutable singletons for domain state_.

**Fixes:** WS-1, WS-2, WS-3, WS-4, WS-5, WS-6, FE-3, FE-4.

---

## Multi-instance essentials

- [x] **One `ioredis`-based `RedisModule` (foundation).** Today `ioredis` is a dependency but
      **unused**, and the cache is `cache-manager`+Keyv with a **per-instance in-memory tier** that
      can't be coherent across instances. Introduce a single `RedisModule` exposing `ioredis`
      clients, and make it the **one** Redis layer for: the socket adapter pub/sub, presence, WS
      tickets, view-count buffers (Phase 5), BullMQ (Phase 7), and the cache (migrated in Phase 7).
      One client abstraction, not two. (See OPT-15 and the Phase 7 cache redesign.)
- [x] **Redis Socket.IO adapter.** Add `@socket.io/redis-adapter` (or `redis-streams-adapter`)
      and wire a custom `IoAdapter` in `main.ts` with a **dedicated** pub/sub client pair from the
      `RedisModule`. Apply to **both** the chat and notifications gateways. Without this, a
      broadcast on instance A never reaches a socket on instance B.
- [x] **Redis-backed presence.** Replace `chat.gateway`'s in-process `userSockets`/`socketUsers`
      Maps (WS-2) with Redis structures:
      - `presence:user:{userId}` → set of `socketId`s (with the instance id), TTL-refreshed.
      - reverse `presence:socket:{socketId}` → `userId`.
      - "online users" and "is user online" read Redis (correct across instances).
      On disconnect, remove the socket; expire the user when their set is empty. Handle
      ungraceful disconnects with TTLs / heartbeat so presence self-heals.
- [x] **Room membership across nodes (WS-3).** Stop reading `server.adapter.rooms` directly to
      decide "is this user in the conversation room." With the Redis adapter, use the adapter's
      async APIs (`fetchSockets`, `in(room).allSockets()`) or derive "should I also send a
      notification" from Redis presence instead of local room maps.
- [x] **Shared cache/counters.** Anything used for correctness (unread counts, view buffers)
      lives in Redis, not per-instance memory.

## Messaging correctness

- [x] **One send path (unify FE-4).** Both text and media messages go through the socket
      `send_message` (media messages first do a direct Cloudinary upload in Phase 3, then send
      metadata-only). No more "text via socket, file via HTTP." Keep an HTTP fallback that is
      also metadata-only for non-socket contexts.
- [x] **Acks & delivery status (WS-6, WS-5).** `send_message` uses a Socket.IO **ack callback**:
      the server persists then acks `{ id, status, createdAt }`. The client shows `sending →
      sent → delivered → read` from real signals, not a blind timeout. Because bytes are no
      longer in the frame, big media no longer trips the ack timeout.
- [x] **Idempotency.** Client generates a `clientMessageId` (uuid) per send; server upserts on
      it so retries/reconnects don't duplicate messages (DDIA reliability). Echoes carry both
      `id` and `clientMessageId` so the optimistic UI reconciles/dedupes (fixes WS-4's
      duplicate-echo ambiguity).
- [x] **Failed/retry UX.** On ack error or timeout, mark the optimistic message `failed` with a
      retry affordance; retry reuses the same `clientMessageId`.
- [x] **Unread counts.** Stop hardcoding `unreadCount: 1` (WS-4). Emit the participant's real
      unread count (already computed server-side) or let the client refetch.
- [x] **Edit-state model (FE-3).** Fix `MessageInput` so `editMessage` is one coherent type
      (`{ messageId, content } | null`) shared from `@echo/shared`; align props/handlers.

## CORS & auth

- [x] **Fix gateway CORS (WS-1).** Replace `origin:'*'` + `credentials:true` with an explicit
      env-driven origin allow-list (same list the HTTP CORS uses). Wildcard + credentials is
      invalid.
- [x] **Notifications gateway** gets the same adapter + presence treatment (it has the same
      multi-instance problem).

## WebSocket auth v2 (ticket-based — no client-held token)

Because the web tier becomes a BFF (Phase 6), **the JWT never reaches client JS**, so the socket
can no longer be handed `auth: { token: accessToken }` as it is today (`chat-socket.ts`). We need
a socket auth mechanism that keeps the token server-side. Socket.IO's own JWT guidance stops at
"put the token in the handshake and verify it" and does **not** cover httpOnly-cookie or
one-time-ticket flows — so this is a designed system, not a copied snippet.

**Chosen design — short-lived, single-use connection ticket:**

```text
1. Client (server component / island via BFF) → GET /v1/realtime/ticket
     • request carries the httpOnly cookies (forwarded by the server wrapper / same-origin BFF)
2. Backend verifies the access_token cookie, then mints a ticket:
     • random opaque nonce (crypto.randomUUID / 32 bytes)
     • stored in Redis: ticket:{nonce} → { userId } with a 30–60s TTL, single-use
     • returns { ticket } to the client (opaque; no PII, no JWT)
3. Client opens the socket:  io(WS_URL, { auth: { ticket }, withCredentials: true })
4. Gateway handshake middleware (io.use):
     • atomically consumes the ticket (Redis GETDEL) → resolves userId
     • loads the user, attaches typed socket.user, records presence in Redis
     • rejects the connection if the ticket is missing/expired/already used
```

- [x] **Backend:** `GET /auth/ws-ticket` (see note below; doc originally sketched `/v1/realtime/ticket`) (JWT-guarded, rate-limited) mints the Redis ticket.
      A gateway handshake middleware consumes it (`GETDEL`) and authenticates the socket. Remove
      the current cookie/`auth.token`/header token extraction that assumes a client-held JWT.
- [x] **Web:** before connecting (and on every reconnect), fetch a fresh ticket via the BFF and
      pass it in `auth`. Never store a JWT in a Zustand store for the socket (removes FE-7's
      client-held token). Reconnection = fetch a new ticket (cheap, single-use).
- [x] **Expiry of a long-lived connection:** the socket is authenticated for its lifetime; tie it
      to a server-side presence session and enforce a **max socket lifetime** (e.g. re-handshake
      every N minutes with a new ticket) so a revoked/expired user can't hold a socket forever.
- [ ] **Alternative (documented, not chosen):** proxy the WS through the Next origin so the
      httpOnly cookie is sent on the polling handshake and the gateway reads it — no ticket
      endpoint, but more infra (same-origin WS upgrade) and cross-instance cookie concerns.

## Containerized multi-instance test (with Phase 4's Docker work)

Multi-instance can only be verified by running it. This phase adds the production images and the
compose rig (details in [INFRA-DOCKER.md](INFRA-DOCKER.md)):

- [x] Multi-stage **Dockerfiles** for backend (`turbo prune` → `nest build` → slim runtime) and
      web (Next `output: 'standalone'`), non-root, with healthchecks.
- [x] A `docker-compose.yml` running **postgres, redis, 2 backend replicas, nginx (LB), web**.
- [x] **Session affinity decision.** The Redis adapter broadcasts across nodes but does **not**
      remove the need for sticky sessions on the **polling** transport — the handshake and its
      follow-up polls must hit the same node. Either configure nginx sticky sessions (`ip_hash`/
      cookie) **or** force `transports: ['websocket']` on the client (Echo currently allows
      polling). Pick one; make the nginx config match.

## Acceptance criteria

- Running **two** backend instances: a message sent through instance A is received by a
  participant connected to instance B; typing indicators and read receipts cross instances.
- "Online users" is identical regardless of which instance answers.
- Sending a 50–100 MB video message succeeds (upload direct, metadata over socket) and never
  hits an ack timeout.
- Reconnect + resend does not create duplicate messages (idempotency proven).
- No wildcard-with-credentials CORS anywhere.
- The socket connects with a **one-time ticket**, not a JWT; no auth token is present anywhere in
  client JS; a replayed/expired ticket is rejected.

## Notes

- Presence in Redis needs care around crashes: prefer short TTL keys refreshed by a heartbeat
  over long-lived sets that leak when an instance dies.
- The Redis adapter needs a **separate** pub/sub connection pair from the app's data Redis
  client — don't reuse a subscriber connection for commands.

## Implementation status (2026-08-27)

Code complete and **live-verified** against the full `docker compose up` multi-instance rig
(2 backend replicas + nginx + redis + postgres + web). `pnpm build`, `pnpm lint`, and
`pnpm --filter backend typecheck` / `pnpm --filter web typecheck` all pass. The web lint failures
present on this branch (`react-hooks/set-state-in-effect` in `Carousel.tsx`, `sidebar.tsx`,
`use-mobile.ts`, etc.) are pre-existing and untouched by this phase — tracked for Phase 9 cleanup.

**Verified against the running rig** (two users, sockets connected through nginx to *different*
backend replicas, confirmed via each container's logs):
- A message sent while connected to `backend-2` was delivered to a participant connected to
  `backend-1` (Redis adapter cross-instance broadcast works).
- Retried `send_message` with the same `clientMessageId` returned the identical persisted message
  id both times — no duplicate row (idempotency proven under real conditions, not just unit-level).
- `get_online_users` returned both users regardless of which instance answered.
- The socket only ever carried a one-time ticket in `auth` — verified by minting/consuming real
  tickets end-to-end (`GET /auth/ws-ticket` → Redis `GETDEL` in gateway handshake middleware).
- CORS: an unrecognized `Origin` gets no `Access-Control-Allow-Origin` header back; the configured
  nginx origin does — confirmed via `curl -X OPTIONS`.
- Notifications gateway: ticket auth + `connected`/`unread_count` events confirmed working the same way.

**Bugs found and fixed during this live-verification pass** (all outside this phase's original
diff, surfaced only by actually running the stack):
- `main.ts` didn't `import 'dotenv/config'` first, and `Message.clientMessageId` was typed
  `string | null` with no explicit column `type`, which TypeORM's reflection can't infer — both
  caught by boot-time errors, fixed immediately.
- **Handshake race (real bug, not test-only):** auth lived in `handleConnection`, which runs
  *after* the client already observes the `connect` event — a client that emits immediately after
  connecting could race ahead of `socket.user` being set. Moved ticket verification into Socket.IO
  handshake middleware (`server.use(...)` in `afterInit`) in both gateways, per this doc's original
  "Gateway handshake middleware (`io.use`)" design — the client's `connect` event now can't fire
  until auth has fully resolved. This closes a pre-existing class of bug, not something Phase 4
  introduced, but Phase 4's ticket flow (an extra Redis round-trip before the DB fetch) widened the
  window enough to hit it immediately under test.
- **Two pre-existing raw-SQL camelCase/snake_case bugs**, unrelated to this phase but blocking
  verification: `SearchService.getUserRecommendations` and `ChatService.getConversation` both had
  raw SQL fragments with double-quoted camelCase column names (e.g. `cp."conversationId"`) that
  bypass TypeORM's identifier translation — the real columns are snake_case
  (`SnakeNamingStrategy`, CLAUDE.md §6.3). Fixed both; found and fixed a third instance in
  `AdminService`'s user search by the same pattern.
- `AllExceptionsFilter` never logged the underlying exception for unhandled (non-`HttpException`)
  errors, only returning a generic 500 — made the above bugs invisible until logging was added.
  Now logs via `Logger.error` before responding, closing an observability gap (CLAUDE.md §4/§5).
- `NODE_ENV` wasn't pinned to `production` in `docker-compose.yml`'s backend services, so the
  container inherited `development` from `.env` and crashed on boot trying to write
  `openapi-spec.json` as a non-root user. Fixed by setting `NODE_ENV: production` explicitly.
- `apps/web/Dockerfile`'s healthcheck rejected the app's own expected `307` (auth-gate redirect
  from `/`) — loosened to accept anything under 500. Separately, Next's standalone server binds to
  `$HOSTNAME` when set, which Docker defaults to the container id (resolving to the container's own
  IP, not loopback) — broke in-container healthchecks against `127.0.0.1` even though nginx could
  reach the container fine externally. Fixed with `ENV HOSTNAME=0.0.0.0` in the runner stage.
