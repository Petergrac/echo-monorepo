# Echo Refactor — Phase Plan

This directory is the execution plan for turning Echo into a clean, multi-instance monorepo.
It is governed by [`/CLAUDE.md`](../../CLAUDE.md). Read that first.

## Decisions locked

| Decision | Choice |
|---|---|
| Monorepo tooling | **pnpm workspaces + Turborepo** |
| Shared code | **hand-written `@echo/shared`** (types, enums, zod schemas) |
| Database / ORM | **keep PostgreSQL + TypeORM**, full schema rewrite (no data migration) |
| Schema management | **`synchronize: true`, no migration files** — explicit project owner override; see [CLAUDE.md §6.3](../../CLAUDE.md) |
| Media uploads | **signed direct-to-Cloudinary** from the browser; backend issues signature + verifies |
| Image dimensions | **come from the backend** (stored on media, returned in DTO) |
| Real-time | **Socket.IO Redis adapter** + **Redis-backed presence** for N instances |
| Web architecture | **BFF**: Server Components fetch via a cookie-forwarding server wrapper; edge middleware gates + single-flight refresh; tokens stay server-bound |
| Auth authority | **NestJS** (JWT + refresh + HttpOnly cookies). `next-auth` is unused and removed |
| WebSocket auth | **Short-lived, single-use ticket** minted server-side; the JWT never reaches client JS |
| Background work | **BullMQ** on Redis: notification fan-out, audit logging, view-count flush run off the request path |
| Image editing | Non-destructive Cloudinary transforms (crop / rotate / adjust); original always preserved |
| Audit trail | One global **`AuditTrailInterceptor`** auto-captures mutating requests (success + failure), **enqueued** to BullMQ; `@Audit()` decorator for semantic actions. No scattered manual `createLog`. NestJS Observe is **not** used |
| Admin | Production-grade: harden the existing admin **backend** (RBAC, fix SQL-injection/`sortBy`, delete↔restore, metrics) and build the admin **frontend** + audit viewer |
| Redis client | Single **`ioredis` `RedisModule`** for cache, presence, WS tickets, view buffers, BullMQ, socket adapter; drop the per-instance in-memory cache tier |
| Containerization | **Docker Compose** — postgres/redis/mailhog in dev; full stack + LB + **≥2 backend replicas** to actually test multi-instance |

## Working assumptions (change here if wrong)

- `mobile/` is an empty scaffold → becomes an `apps/mobile` placeholder; not built out now.
- `apps/backend` and `apps/web` currently each have their own nested `.git`. These are
  removed and replaced by a single root repo. **No history is preserved** (the user said this
  is not a real app — full rewrite is fine).
- The database is dropped and recreated via `synchronize: true` (no migration files — see the
  "Schema management" decision above). No production data.
- Cloudinary stays the media provider; only the _flow_ changes (direct upload).
- Auth (Argon2, JWT, HttpOnly cookies) is kept and hardened, not replaced.
- The web is currently **not** a BFF: `next.config` `rewrites()` is a transparent proxy,
  ~94/151 files are `"use client"`, there is no server-side data fetching, refresh is
  browser-only, and `next-auth@5` is installed but **unused**. Phase 6 converts it to a real
  BFF with Server Components; `next-auth` is removed.

## Phase order

Phases are ordered by dependency. Do them top-to-bottom.

| # | Phase | Theme | Depends on |
|---|---|---|---|
| 0 | [Monorepo foundation](00-monorepo-foundation.md) | pnpm workspaces, Turborepo, move apps, shared tooling | — |
| 1 | [Shared contract package](01-shared-contract.md) | `@echo/shared` types/enums/zod; kill duplicated types | 0 |
| 2 | [Database rewrite](02-database-rewrite.md) | redesign schema, `synchronize: true` / no migrations, naming, indexes | 0,1 |
| 3 | [Media uploads](03-media-uploads.md) | signed direct upload, dimensions from backend, drop server proxy | 1,2 |
| 4 | [Real-time & multi-instance](04-realtime-scale.md) | Redis adapter, Redis presence, big-media messaging, CORS | 1,2 |
| 5 | [Posts, feed & missing features](05-posts-feed-features.md) | update-post e2e, keyset pagination, feed correctness, view-count batching | 2,3 |
| 6 | [Web BFF & Server Components](06-web-bff-server-components.md) | server-component rendering, cookie-forwarding BFF, edge middleware, single-flight refresh, **WS ticket auth** | 1,3,5 |
| 7 | [Performance & Scale](07-performance-scale.md) | job queue (BullMQ), async notification fan-out, **audit-trail interceptor**, caching redesign, hot-path optimization | 2,5 |
| 8 | [Admin (production-grade)](08-admin.md) | harden the admin **backend** (RBAC, SQL-injection, delete/restore, metrics) + build the admin **UI** & audit viewer | 6,7 |
| 9 | [Cleanup, correctness & hardening](09-cleanup-hardening.md) | dead code, security, config, dependency hygiene, tests | all |

Cross-cutting references:
- **[ERROR-CATALOG.md](ERROR-CATALOG.md)** — every concrete logical error / dead-code item found
  during the audit, with file references and the phase that fixes it.
- **[OPTIMIZATION-CATALOG.md](OPTIMIZATION-CATALOG.md)** — heavy-optimization opportunities
  (throughput/latency/scale), with impact and the phase that addresses each.
- **[INFRA-DOCKER.md](INFRA-DOCKER.md)** — containerization plan (dev compose → production images
  → multi-instance test rig); which phase adds which piece.

## Status legend

Each phase doc uses task checkboxes:

- `[ ]` not started `[~]` in progress `[x]` done

| Phase | Status |
|---|---|
| 0 Monorepo foundation | `[x]` |
| 1 Shared contract | `[x]` |
| 2 Database rewrite | `[x]` |
| 3 Media uploads | `[x]` (core signed-upload rework + non-destructive image editing MVP done; "apply permanently" and reply/video editing intentionally out of scope) |
| 4 Real-time & scale | `[x]` (live-verified against `docker compose up`: cross-instance delivery, idempotent retry, ticket auth, matching online-users, CORS — see phase doc's Implementation status) |
| 5 Posts, feed & features | `[~]` (implemented + typecheck/lint/build/unit tests pass; not yet live-verified against `docker compose up` — see phase doc) |
| 6 Web BFF & Server Components | `[x]` (live-verified against `docker compose up`: SSR auth + prefetch, middleware single-flight refresh with rotated cookies, protected-route gating, new auth pages — see phase doc's Implementation status) |
| 7 Performance & Scale | `[~]` (BullMQ + async notification fan-out, global enqueued audit interceptor, full version-invalidated caching layer incl. trending/discover/following feeds, fan-out query-count regression test, and live verification against the running dev stack all done, `pnpm build`/`lint`/targeted tests clean; not verified against a fresh multi-instance `docker compose up`, no before/after timing numbers captured, and §6 serialization/index hygiene untouched — see phase doc's Implementation status) |
| 8 Admin (production-grade) | `[~]` (backend hardening — RBAC propagation/per-route guard, sortBy/sortOrder allow-lists, keyset pagination, soft-hide vs hard-purge split + media-cleanup queue, admin DTOs, metrics/daily-stats caching + GROUP BY rewrite, real Terminus health check, last-admin/self-lockout guardrails, admin mutation rate limits — plus the full `/admin` frontend (dashboard, users, posts, audit viewer, role-gated middleware) all implemented; `pnpm build` and backend `pnpm lint`/unit tests pass, `pnpm lint` at the root still fails only on pre-existing, unrelated web errors (login/register/Carousel/use-mobile — predate this phase); **not** live-verified against a running `docker compose up` — see phase doc's Implementation status) |
| 9 Cleanup & hardening | `[ ]` |

Update this table as phases complete.
