# CLAUDE.md — Echo Monorepo Engineering Rules

This file is the **constitution** for the Echo project. Every change — by a human or by
Claude — must obey it. When a rule here conflicts with an old pattern already in the code,
the rule wins and the old pattern is a bug to be fixed (see _No Broken Windows_).

The rules are drawn from two sources and adapted to this codebase:

- **The Pragmatic Programmer** (Hunt & Thomas) — how we write and organise code.
- **Designing Data-Intensive Applications** (Kleppmann) — how we treat data, state, and scale.

> If you are an AI agent working in this repo: read this file first, then the relevant
> phase doc under [`docs/refactor/`](docs/refactor/README.md). Do not invent structure —
> follow the layout below.

---

## 1. Repository shape (non-negotiable)

This is a **pnpm workspaces + Turborepo** monorepo. One git repo at the root.

```
echo-app/
├── apps/
│   ├── backend/          # NestJS API + WebSocket gateways
│   ├── web/              # Next.js app
│   └── mobile/           # placeholder (future Expo/RN)
├── packages/
│   ├── shared/           # @echo/shared — the ONE source of truth for the API contract
│   │                     # (types, enums, zod schemas shared by backend + web)
│   └── config/           # @echo/config — shared tsconfig / eslint / prettier bases
├── docs/
│   └── refactor/         # the phased refactor plan + error catalog
├── pnpm-workspace.yaml
├── turbo.json
├── package.json          # root: scripts orchestrate via turbo
└── CLAUDE.md             # this file
```

Rules:

- **Package manager is `pnpm` only.** Never introduce `npm`/`yarn` lockfiles. Node ≥ 20.
- Cross-app code lives in `packages/*`. **Nothing** in `apps/web` may import from
  `apps/backend` or vice-versa — they communicate only through `@echo/shared` and HTTP/WS.
- Every workspace package has a stable name: `backend`, `web`, `@echo/shared`, `@echo/config`.
- Run tasks through Turborepo from the root: `pnpm dev`, `pnpm build`, `pnpm lint`,
  `pnpm test`. Do not add ad-hoc cross-package scripts that bypass turbo.
- **Containerized.** Postgres/Redis/mail run via Docker Compose in dev; backend and web build to
  multi-stage, non-root images. The full stack (incl. **≥2 backend replicas behind a LB**) runs
  in compose so multi-instance behavior is actually testable. See
  [`docs/refactor/INFRA-DOCKER.md`](docs/refactor/INFRA-DOCKER.md).

---

## 2. The contract lives in one place (DRY)

_The Pragmatic Programmer: "Every piece of knowledge must have a single, unambiguous,
authoritative representation within a system."_

- The **shape of the API** (request DTOs, response DTOs, enums, socket event payloads,
  upload contracts) is defined **once** in `@echo/shared` and imported by both backend and
  web. Hand-copying a type from a backend DTO into `apps/web/src/types` is a **bug**.
- Enums like `PostVisibility`, `MessageType`, `MessageStatus`, `NotificationType` are
  declared in `@echo/shared` and re-exported by backend entities. There must be exactly one
  definition of each.
- Validation lives with the contract: use **zod** schemas in `@echo/shared`. The backend
  derives class-validator/DTO behaviour or validates against the zod schema; the web derives
  form validation from the same schema. One schema, both sides.
- When a field is added to an entity that the client renders (e.g. media `width`/`height`),
  it must flow: **entity → response DTO → `@echo/shared` type → web** in the same change. No
  half-wired fields.

---

## 3. Design for change (ETC — "Easier To Change")

- **Orthogonality / decoupling.** Controllers are thin: they parse the request and delegate.
  Business logic lives in services. Data access lives in repositories/query builders inside
  services — never in controllers or gateways.
- **Law of Demeter.** Don't reach through objects (`a.b.c.d`). Pass what a function needs,
  not the world it lives in.
- **No global mutable singletons for domain state.** In-process `Map`s that hold
  cross-request/cross-instance state (e.g. socket presence) are forbidden — that state goes
  to Redis (see §7). Module-level singletons are only acceptable for stateless clients.
- **Configuration, not constants.** URLs, origins, limits, secrets come from
  `ConfigService`/env — never hardcoded (no `10.40.28.54` in source, ever).
- **Tracer bullets.** Build a thin end-to-end slice first (one working path through all
  layers), then flesh it out. Prefer this over big-bang, all-at-once rewrites of a feature.

---

## 4. Code health (No Broken Windows)

- **No dead code.** Unused variables, unreachable branches, commented-out blocks, and
  functions no one calls are deleted, not left "just in case." Git is our history.
- **No `console.log`/`console.error` in committed code.** Use the Nest `Logger` (backend) or
  a proper logger/telemetry (web). Silent `catch {}` that swallows errors is banned unless
  the swallow is deliberate and commented with _why_.
- **No `any`.** If a type is genuinely dynamic, model it (`unknown` + a zod parse, or a real
  interface). `jsonb` columns get a typed interface, not `any`.
- **`TODO`/decorative comment banners** (`//TODO====`) are not documentation. Replace them
  with real doc comments or delete them. A comment must say _why_, not restate the code.
- **Crash early / fail fast.** Validate inputs at the boundary and throw. Don't let a bad
  value travel three layers before failing. A `viewerId!` non-null assertion that can
  actually be null is a bug — handle the null.
- **Design by contract.** Every service method states its preconditions (guards/validation
  up front) and postconditions (what it guarantees). If a precondition is violated, throw a
  typed exception — don't return a half-built object.

---

## 5. Errors and resources

- Use NestJS typed exceptions (`NotFoundException`, `ForbiddenException`,
  `BadRequestException`, …). Map them to the standard error envelope in the global filter.
- **Finish what you start.** Every `queryRunner` is released in `finally`. Every external
  resource (Cloudinary asset uploaded during a transaction that then fails) is cleaned up.
  This pattern already exists in `createPost` — apply it everywhere, including message send.
- **Don't program by coincidence.** If you don't know why something works, stop and find out.
  Don't paste a query builder you don't understand.

---

## 6. Data rules (DDIA) — reliability, scalability, maintainability

Every data-touching change is judged on Kleppmann's three properties.

### 6.1 Reliability
- **Transactions for invariants.** Anything that must be all-or-nothing (post + its media,
  message + counter updates) runs in one DB transaction. Counters and their source rows must
  not drift.
- **Idempotency.** Mutations that a client may retry (send message, like, follow) must be
  safe to apply twice. Prefer natural idempotency keys / unique constraints over "hope it
  doesn't retry."
- **Outbox for cross-system side effects.** Notifications, emails, and fan-out that must
  happen _because_ a transaction committed are recorded in the same transaction (an outbox
  row) and dispatched asynchronously — not fired best-effort after `commit()` where a crash
  loses them.

### 6.2 Scalability
- **Keyset (cursor) pagination, not `OFFSET`.** `skip/offset` is O(n) and drifts under
  writes. Feeds and message history paginate by an indexed cursor (e.g. `(createdAt, id)`).
  Never sort or score a full result set in application memory and then slice it for a page.
- **No N+1.** If you loop and query per item, batch it (one query with `IN`, a join, or a
  map). `calculateRelationshipScore` per post is the anti-pattern to kill.
- **Hot-write paths are async/batched.** View-count increments on every feed impression are
  write amplification. Buffer in Redis and flush periodically; do not issue one `UPDATE` per
  post per view.
- **Bound everything.** Every list endpoint has a max `limit`. Every external call has a
  timeout. Large media never travels through a socket frame or a synchronous request body
  (see §8).
- **Expensive side effects run off the request path.** Fan-out (notifying a user's followers),
  audit logging, and view-count writes go to a **job queue** (BullMQ on Redis) and are done in
  **bulk** — never a synchronous per-item `await` loop in the handler. A request does the write
  + enqueue, then returns. A post by a 100k-follower user must not issue 100k queries inline.
- **Bulk over per-item.** Never loop and query/insert per element when one `IN`/bulk statement
  does it (the `getPostsStatus` bulk-load is the pattern; extend it everywhere).
- **Measure the hot paths.** Feed, post view, engagement, and send-message carry timing/telemetry;
  optimizations are justified by numbers, not vibes (Pragmatic: don't program by coincidence).

### 6.3 Maintainability
- **`synchronize: true`, no migration files.** By explicit project owner decision (overrides
  the general "versioned migrations" convention some teams use), TypeORM's `synchronize` stays
  **on** and the schema is driven directly from entities. Do **not** generate, hand-write, or
  commit migration files, and do not add `migrationsRun`/migrations globs back to the TypeORM
  connection config. One consistent naming strategy (`SnakeNamingStrategy`) for tables/columns
  across entities _and_ raw SQL, applied to every `DataSource`/`TypeOrmModule` connection
  (runtime, CLI, seed script) so they never disagree with each other.
- **Indexes are intentional.** Every query pattern used by a feed/search/history has a
  supporting index. Every declared index maps to a real query.
- **Types over time.** `timestamptz` everywhere (never mix `timestamp` and `timestamptz`).
  Money/counts are integers. JSON columns have interfaces.

---

## 7. Real-time & multi-instance

The app **must run as N interchangeable instances** behind a load balancer.

- Socket.IO uses the **Redis adapter** so rooms/broadcasts work across instances.
- **Presence** (who is online, which sockets a user has) lives in **Redis**, never in a
  per-process `Map`. Any gateway that answers "is user X online?" reads shared state.
- **Socket auth uses a short-lived, single-use ticket**, not a client-held JWT. Because the
  token never reaches client JS (§10), the client fetches a ticket from a server endpoint (which
  reads the httpOnly cookie), and the gateway consumes it at the handshake (Redis `GETDEL`) and
  attaches a typed `user`. Reconnect = new ticket. No JWT in `localStorage`/Zustand/query string.
- **CORS:** a WebSocket/HTTP server that sends credentials must use an explicit origin
  allow-list. `origin: '*'` together with `credentials: true` is invalid and is a bug.
- **One Redis client (`ioredis`), one `RedisModule`.** The same layer backs cache, presence, WS
  tickets, view-count buffers, BullMQ, and the socket adapter — not two competing abstractions.
- Caches are **coherent across instances**: cache in Redis (or an in-memory L1 **with pub/sub
  invalidation**). A per-instance in-memory cache with no cross-node invalidation is a bug — a
  write on one instance must not leave another serving stale data.

---

## 8. Media & uploads

- **No server-proxied uploads.** The browser uploads directly to Cloudinary using a
  **short-lived signature** obtained from the backend. Bytes never stream through NestJS.
  This removes the timeout/back-pressure failure on large media.
- The backend is the authority on stored metadata. After a direct upload, the server
  **verifies** the asset (by `public_id`/signature or a trusted upload notification) and
  reads the authoritative `width`, `height`, `duration`, `bytes`, `resource_type`,
  `format` from Cloudinary — it does **not** trust client-supplied dimensions/URLs.
- **Image/video dimensions come from the backend.** `width`/`height` are stored on the media
  row and returned in the response DTO so the web can reserve layout space (no CLS, no
  guessing aspect ratios on the client).
- Uploads are constrained (allowed types, max size) at the signature-issuing step, and the
  UI shows real progress from the direct upload.
- **Image edits are non-destructive.** Editing (crop/rotate/adjust) stores an edit spec (a
  Cloudinary transformation) or a derived asset and **preserves the original**; edits are
  reversible. Transformation parameters are validated against an allow-list — never a raw
  client-supplied transformation string.

---

## 9. Backend conventions (NestJS)

- Feature module layout: `entities/ dto/ controllers/ services/ gateway/ pipes/ guards/`.
- One responsibility per service. `posts.service` orchestrates; hashtags/mentions/status
  each own their concern.
- DTOs are validated (`class-validator` or zod) and typed from `@echo/shared`.
- Response shaping uses `plainToInstance(Dto, …, { excludeExtraneousValues: true })`.
- Every controller method that can be paginated accepts a cursor, returns a typed
  `Paginated<T>` from `@echo/shared`, and clamps `limit`.
- No business logic in gateways — they validate, call a service, and emit typed events.
- **Audit is automatic, not hand-written.** A single global `AuditTrailInterceptor` captures every
  mutating request (success and failure) and **enqueues** the record (BullMQ → bulk insert). Do
  not sprinkle `auditService.createLog(...)` through services; use the `@Audit()` decorator only
  to name a semantic action the generic inference can't (LIKE vs UNLIKE). Never log body values
  (log `bodyKeys`); redact tokens/secrets.

## 10. Frontend conventions (Next.js) — BFF, not a thin client

The web tier is a **Backend-for-Frontend**. It renders on the server, holds the tokens, and
talks to NestJS on the server side. The browser never sees a token and never calls NestJS
directly with credentials it can read.

- **Default to Server Components.** Pages fetch their initial data on the server via the
  shared **server fetch wrapper** (reads the HttpOnly cookies from `next/headers` `cookies()`
  and forwards them to NestJS). Client Components are **islands** for interactivity only
  (composer, buttons, infinite scroll, chat), hydrated with TanStack Query `initialData` /
  `HydrationBoundary`. `"use client"` is a deliberate choice, not the default.
- **Tokens are server-bound.** No auth token is ever placed in client-readable JS/state.
  HttpOnly cookies only. Response bodies from BFF route handlers never contain tokens.
- **Middleware is the coarse gate, not the authority.** Edge middleware may *decode* the JWT
  payload (base64url / `atob`) to read `exp` and gate/redirect — it must **never treat decoded
  claims as verified** (decoding ≠ verifying). NestJS (which owns the secret) is the authority;
  use `jose` if real edge verification is ever needed. Node's `jsonwebtoken`/`crypto` do **not**
  run in the edge runtime.
- **Refresh happens where cookies can be set** — middleware, Route Handlers, or Server Actions
  — **never** during a Server Component render (Server Components can read cookies but cannot
  set them). Refresh must be **single-flight**: concurrent requests share one in-flight refresh
  so rotation doesn't invalidate the token for everyone (the parallel-refresh race → mass
  logout is a known bug; design it out).
- **One** data-fetching library: **TanStack Query**. `react-query` v3 is removed. `next-auth`
  is removed unless it becomes the actual session layer (today it's unused).
- Server state = TanStack Query; ephemeral UI/client state = Zustand. Don't duplicate server
  state into Zustand.
- All API/socket payload types come from `@echo/shared`. No hand-written mirror types.
- Optimistic updates for send-message/like must reconcile with the server echo (dedupe by
  id) and roll back on failure.
- Media is rendered from backend-provided dimensions.

See [`docs/refactor/06-web-bff-server-components.md`](docs/refactor/06-web-bff-server-components.md).

## 11. Testing, commits, tooling

- Business logic changes ship with unit tests (Jest). Spec files sit next to the file under
  test, not in a sibling folder.
- Lint and typecheck must pass (`pnpm lint`, `pnpm build`) before a change is "done."
- Commits are small and scoped to one phase/concern. Commit messages describe intent.
- Do **not** commit or push unless the user asks. When you do, end commit messages with the
  required `Co-Authored-By` trailer.

## 12. Security baseline

- Argon2 password hashing, HttpOnly cookies for tokens — keep as-is, don't regress.
- Never trust client-supplied identity/ownership/URLs; the server re-verifies.
- Secrets only via env/`ConfigService`. No secrets, no internal IPs in source.
- Rate limiting (Arcjet/Throttler) stays on; new endpoints declare their limits.
- **Least privilege at privileged boundaries.** Moderators ≠ admins — permissions are granular,
  not one all-or-nothing guard. Admin/list query params are **validated DTOs** with an
  **allow-list** for sortable columns (never interpolate `sortBy` into SQL). The edge middleware
  role gate is UX only; the backend guard is the authority.

---

## 13. How to work through the refactor

1. Read [`docs/refactor/README.md`](docs/refactor/README.md) for the phase order and status.
2. Work **one phase at a time**, top to bottom. Each phase doc lists the concrete errors it
   fixes (cross-referenced to [`docs/refactor/ERROR-CATALOG.md`](docs/refactor/ERROR-CATALOG.md)).
3. A phase is "done" only when: code compiles, lint/tests pass, the phase's checklist is
   ticked, and no rule in this file is violated by the new code.
4. Update the phase doc's status and check off items as you go. Leave no broken windows.
