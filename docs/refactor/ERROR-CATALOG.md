# Error Catalog

Concrete logical errors, dead code, and rule violations found during the audit. Each item
has an ID, the file(s) involved, what's wrong, and the phase that fixes it. Line numbers are
as-of the audit and may shift — treat them as pointers.

Severity: **H** = correctness/security/scale bug · **M** = design/maintainability · **L** = hygiene.

---

## Config & bootstrap

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| CFG-1 | M | `apps/backend/src/main.ts` (~40) | ~~Hardcoded LAN IP `http://10.40.28.54:3001` in CORS origins.~~ **Fixed in Phase 0**: origins now come from `CORS_ORIGINS` (falls back to `FRONTEND_URL`). | 0 ✅ |
| CFG-2 | H | `main.ts` (~41) | `process.env.SENTRY_DNS ? 'https://sentry.io' : ''` — env name looks like a typo of `SENTRY_DSN`, and when unset it pushes an empty-string `''` into the CORS origin array. | 9 |
| CFG-3 | H | `app.module.ts` (33–34) | ~~`migrations: ['src/migrations/*.ts']` but migrations live in `database/`. In prod `migrationsRun:true` finds nothing → schema never applied.~~ **Fixed in Phase 2**: migrations removed entirely (project owner decision — `synchronize: true`, no migration files; see CLAUDE.md §6.3). | 2 ✅ |
| CFG-4 | H | `app.module.ts` (32) | ~~`synchronize: NODE_ENV === 'development'` fights migration-based schema → drift. Must be off everywhere.~~ **Fixed in Phase 2**: `synchronize: true` unconditionally, single `SnakeNamingStrategy` across all connections (runtime + seed script) so they can't disagree. | 2 ✅ |
| CFG-5 | M | `app.module.ts` | `NotificationsModule` not in root imports though `PostsService` uses `NotificationsService`; relies on brittle transitive wiring. Verify/repair. | 9 |
| CFG-6 | L | `app.module.ts` (48–52) | Arcjet comment says "10 second window / max 7" but code is `window:'60s', max:30`. Comment lies. | 9 |

## WebSocket / real-time

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| WS-1 | H | `chat.gateway.ts` (37–42) | `cors: { origin:'*', credentials:true }` is an invalid combination (browsers reject wildcard + credentials). | 4 |
| WS-2 | H | `chat.gateway.ts` (49–50, utils) | Presence in per-process `Map`s (`userSockets`, `socketUsers`) → wrong across instances; breaks multi-instance. | 4 |
| WS-3 | H | `chat.gateway.ts` (361–365) | `isSocketInRoom` reads local `server.adapter.rooms` only; distributed rooms (Redis adapter) make this answer wrong. | 4 |
| WS-4 | M | `chat.gateway.ts` (178–197) | `send_message` echoes `new_message` to the sender with no dedupe contract; `unreadCount:1` hardcoded. | 4 |
| WS-5 | H | gateway + `message.service` | Socket send carries no media; big media only works via the byte-proxying HTTP path → the "socket times out on big media" symptom. | 3 / 4 |
| WS-6 | M | `chat.gateway.ts` | No per-event ack; client can't distinguish "slow" from "failed" → premature "failed" state. | 4 |

## Media & uploads

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| MEDIA-1 | H | `posts.service.ts` (69–79), `message.service.ts` (105–116) | File bytes proxied **through** NestJS to Cloudinary (server-side `upload_stream`). Latency, memory, timeouts. Replace with signed direct upload. | 3 |
| MEDIA-2 | H | `posts/entities/media.entity.ts` | No `width/height/duration/bytes/format` columns; Cloudinary returns them but `posts.service` discards them. | 2 / 3 |
| MEDIA-3 | H | `media-response.dto.ts`, `web/src/types/post.ts`, `MediaItem.tsx`, `MediaGrid.tsx` | Dimensions never reach the client → hardcoded `aspect-square/aspect-video` → layout shift, wrong crops. | 3 |
| MEDIA-4 | H | `send-message.dto.ts` (52–61), `message.service.ts` (104) | Client-supplied `media` object (url/publicId/dims) accepted verbatim → arbitrary URL/metadata injection. Server must verify with Cloudinary. | 3 |
| MEDIA-5 | L | `cloudinary.service.ts` (158–167) | Constructs `err` Error then ignores it, rejecting a generic message. Dead code. | 9 |
| MEDIA-6 | M | `cloudinary.service.ts` (113–124) | `deleteFile` resolves on `'already deleted'` without `return`; falls through and can settle the promise twice. | 9 |
| MEDIA-7 | L | `MediaItem.tsx` (37) | `poster={mediaUrl + '?thumbnail'}` is not a real Cloudinary transformation → broken poster / duplicate fetch. | 3 |

## Posts, feed & data-intensive concerns

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| FEED-1 | H | `feed.service.ts` (33–115) | `getAlgorithmicFeed` scores **all** fetched posts in memory then `.slice()` per page; `totalItems` counts only the window. O(n) per page, not scalable. | 5 |
| FEED-2 | H | `feed.service.ts` (625–654) | `calculateRelationshipScore` issues a DB query **per post** → N+1. | 5 |
| FEED-3 | H | `feed.service.ts` (131–159) | `getTrendingFeed` paginates by `createdAt` in SQL, then sorts by trending score in JS → only reorders within a page; not actually trending. | 5 |
| FEED-4 | M | `feed.service.ts` (198, 266, 392, 199) | `totalPages = length/limit` (no `ceil`, fractional); `getTrendingFeed` hardcodes `hasNextPage:false`. | 5 |
| FEED-5 | H | `feed.service.ts` (all feeds), `posts.service.ts` (432) | One `UPDATE` per post on every impression → write amplification + inflated/own-view counts. Batch via Redis. | 5 |
| FEED-6 | M | `posts.service.ts` (432) | `postsInfo.map(async …)` produces floating, unawaited promises. | 5 |
| FEED-7 | H | `feed.service.ts` (539–574) | ~~Raw SQL uses `"like"`, `"reply"`, `"post"`, `"follows"` — inconsistent table names; try/catch returns `[]` so mismatches fail **silently**.~~ **Fixed in Phase 2**: identifiers updated to snake_case (`SnakeNamingStrategy`, now applied consistently); `console.error` replaced with injected `Logger`. Catch→`[]` fallback kept deliberately. | 2 / 5 ✅ |
| FEED-8 | H | `getUserPosts`, all feeds, message history | `OFFSET/skip` pagination everywhere — O(n), drifts under writes. Move to keyset/cursor. | 5 |
| FEED-9 | M | `posts.service.ts` (188–239) | Per-viewer post cache (60s) never invalidated on update/delete → stale reads. | 5 |
| FEED-10 | M | `posts.service.ts` (227–231) | `getPostStatus(postId, viewerId!, …)` non-null asserts an optional viewer (anonymous). | 5 |

## Post update / missing feature

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| POST-1 | H | web (no edit UI) | Backend `PATCH /posts/:id` exists but the web never surfaces post editing → "update post" is missing to the user. Wire end-to-end. | 5 |
| POST-2 | M | `posts.service.ts` (261–287) | Any file upload on update **deletes all** existing media (no per-item add/remove/reorder) and re-proxies bytes. | 3 / 5 |
| POST-3 | M | entity vs `posts.controller.ts` Swagger | ~~Visibility values disagree: enum `public/followers/private` vs documented `PUBLIC/FOLLOWERS_ONLY/PRIVATE`.~~ **Fixed in Phase 2**: Swagger `@ApiBody` enum/example blocks updated to the real lowercase values. | 1 / 2 ✅ |

## Frontend

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| FE-1 | M | `web/package.json` | Depends on **both** `@tanstack/react-query` v5 and `react-query` v3. Remove v3. | 1 / 9 |
| FE-2 | H | `web/src/types/*` | Hand-mirrored DTOs already drifted from backend (missing media dims, etc.). Move to `@echo/shared`. | 1 |
| FE-3 | L | `MessageInput.tsx` (11–19) | `editMessage: string \| null` vs `setEditMessage` expecting `{content,messageId}\|null` — inconsistent edit-state model. | 4 / 5 |
| FE-4 | M | `chat-socket.ts` (119–128), `useChat.ts` (95–104) | Two divergent send paths (socket text vs HTTP file) with different reliability semantics, no unified failed/retry. | 3 / 4 |

## Notifications

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| NOTIF-1 | H | `notifications.service.deleteNotification` (~382) | Looks up `findOne({ where: { recipientId: userId } })` — **any** of the user's notifications — instead of by `notificationId`, then soft-deletes by `notificationId`. Ownership check validates the wrong row; can `NotFound` wrongly or delete under a mismatched check. | 9 |
| NOTIF-2 | M | `notifications.service.createBatchNotifications` (~432) | Opens a `queryRunner` transaction but the inner `createNotification` uses the **default repo**, so the batch is **not** atomic and the transaction is pure overhead. (Perf side → OPT-7.) | 7 |
| NOTIF-3 | L | `notifications.service.deleteAll` / `deleteNotification` | `console.log(error)` and swallow; `deleteAll` returns `undefined` on error silently. | 9 |

## Admin

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| ADMIN-1 | H | `admin.controller.ts` (`@Query() filters: AdminFilters`) + `admin.service.ts` (`orderBy(\`user.${sortBy}\`, sortOrder)`) | `AdminFilters` is an **interface**, so `@Query()` is **unvalidated**; `sortBy`/`sortOrder` are interpolated straight into `ORDER BY` → **SQL injection / arbitrary-column sort**. Add a validated DTO + column allow-list. | 8 |
| ADMIN-2 | M | `admin.service.getAllUsers` (~223) | `leftJoinAndSelect('user.posts')` then paginate — loads **every** post of every user for a user-list row and distorts pagination. Drop the join; use counts; keyset. | 8 |
| ADMIN-3 | H | `admin.service.deletePostAsAdmin` (~681) vs `restorePost` (~741) | Admin delete is a **hard** `manager.delete`, but `restorePost` only `restore`s a **soft**-deleted row → admin-deleted posts can never be restored. Make default a soft moderation-hide; hard-purge separate & explicit. | 8 |
| ADMIN-4 | H | `admin.guard.ts` + `jwt.strategy.ts` | `AdminGuard` grants **moderators the same power as admins** (ban, role-change, hard-delete), **and** the JWT payload carries `role` but **not** `isModerator`, so the moderator branch is dead. Unify the role in the JWT and split permissions (RBAC). | 8 |
| ADMIN-5 | L | `admin.controller.getSystemHealth` (~139) | Returns `database: 'connected'` **hardcoded** — lies. Wire to Terminus. | 8 |

## Web architecture (BFF)

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| FE-5 | H | `web` (all of `src/app`) | Web is **not a BFF**: `next.config` `rewrites()` is a transparent proxy, ~94/151 files are `"use client"`, and there is **no server-side data fetching** → client waterfalls, no SSR/SEO, Server Components can't render authenticated data. | 6 |
| FE-6 | M | `web/package.json` | `next-auth@5.0.0-beta.30` installed but imported **nowhere** — dead dependency. NestJS is the sole auth authority. | 6 / 9 |
| FE-7 | M | `web/src/lib/api/axios.ts` | Token refresh lives **only** in the browser axios interceptor and stashes the access token in Zustand (`setAccessToken`); server rendering can't refresh/authenticate, and the token is exposed to client JS. | 6 |
| FE-8 | M | `web/src/app/(public)/*` | Auth pages are **not routable**: `forgot-password.tsx` and `verify/VerifyEmail.tsx` are orphan components with **no `page.tsx`**, and `/reset-password` doesn't exist — though the backend endpoints (`request-password-reset`, `reset-password`, `verify-email`) do. | 6 |
| FE-9 | M | `login/page.tsx` (~42), `register/page.tsx` (~105), `create-post/Carousel.tsx` (53, 66), `ui/carousel.tsx` (98), `ui/sidebar.tsx` (612), `lib/hooks/use-mobile.ts` (14) | `react-hooks/set-state-in-effect` — six call sites set state synchronously inside `useEffect`, causing cascading renders. Found when Phase 0 wired up `pnpm lint` at the root; pre-existing, not introduced by the monorepo move. | 9 |

## Entities, types & hygiene

| ID | Sev | Where | Problem | Fix in |
|---|---|---|---|---|
| DB-1 | M | `message.entity.ts` (91) | ~~`deletedForUserAt` is `timestamp` while `CoreEntity` uses `timestamptz`. Mixed time types.~~ **Fixed in Phase 2**: this and every other bare `timestamp` column across all entities converted to `timestamptz`. | 2 ✅ |
| DB-2 | M | `message.entity.ts` (88), `user.entity.ts` (73) | ~~`metadata: any` / `adminMetadata: any` untyped jsonb.~~ **Fixed in Phase 2**: real interfaces on fields with a known shape; documented `Record<string, any>` (not bare `any`) kept only where TypeORM's `QueryDeepPartialEntity` requires it on genuinely-unused fields. | 2 ✅ |
| DB-3 | — | `database/*` | ~~10 incremental migrations replaced by one fresh init; fix `dataSource.ts` + scripts.~~ **Fixed in Phase 2, differently than planned**: project owner decided against migrations entirely — the 10 files and `dataSource.ts` are deleted, `synchronize: true` drives the schema (see CLAUDE.md §6.3). | 2 ✅ |
| DB-4 | M | all entities + raw SQL | ~~Inconsistent table naming (`users` custom, `post/like/reply` default, `follows` in SQL). Adopt one strategy.~~ **Fixed in Phase 2**: `SnakeNamingStrategy` applied to the one remaining runtime connection and the seed script (the CLI/migration connection that previously used it alone is gone). | 2 ✅ |
| HY-1 | L | `modules/admin/services/*.spec.ts` | Spec files misplaced under `services/` instead of next to targets. | 9 |
| HY-2 | L | `common/services/heathcare.service.ts` | Filename typo `heathcare`; "healthcare" naming for health checks is misleading. | 9 |
| HY-3 | L | services throughout | Decorative `//TODO====` / numbered banner comments add noise, some are stale/untrue. | ongoing |
| HY-4 | L | `posts.service`, `feed.service`, `chat.gateway`, `message.service` | `console.log/error` left in code; use `Logger`. | ongoing |
| HY-5 | L | `common/services/cache.service.ts` | File is **empty** and referenced nowhere — dead. Delete (cache work moves to the ioredis RedisModule). | 7/9 |
| HY-6 | L | `auth.controller.ts` (~460) | `GET /auth/test` (`sendTest`) is a debug/email test endpoint left in the API surface. Remove. | 9 |
| HY-7 | M | `modules/chat/chat.controller.spec.ts` | Imports `./chat.controller`, which no longer exists at that path (controller lives under `controllers/`) — the spec doesn't typecheck and fails `tsc --noEmit`/lint. Dead/stale test. Found when Phase 0 wired up root `typecheck`/`lint`; pre-existing. | 9 |
| HY-8 | L | `apps/backend/tsconfig.json` `include`, `test/app.e2e-spec.ts` | `tsconfig.json` only includes `src/**/*`, so `test/` is outside the TS project — ESLint's `projectService` can't parse `app.e2e-spec.ts` ("was not found by the project service"). Found alongside HY-7; pre-existing. | 9 |
| DB-5 | H | `follow.entity.ts`, `post.entity.ts`, `media.entity.ts`, `hashtag.entity.ts` (`PostHashtag`), `conversation.entity.ts`, `notification-preferences.entity.ts` (9 relations) | ~~`typeorm-naming-strategy`'s `columnName()` returns an explicit `@JoinColumn({ name: 'xId' })` verbatim (un-snake-cased) while the paired plain `@Column() xId` gets snake-cased — silently creating **two physical columns** per FK; the relation writes to the never-read camelCase one, the snake_case one the rest of the app reads stays `NULL` forever. Found by actually booting the app with `synchronize: true` and seeding (undetectable by typecheck/lint).~~ **Fixed in Phase 2**: dropped the explicit `name:` from every affected `@JoinColumn`. | 2 ✅ |
| DB-6 | H | `packages/shared/package.json` | ~~`"type": "module"` while `apps/backend` runs CJS ts-node — `require()`-ing anything importing `@echo/shared` crashed with `ERR_REQUIRE_ESM`.~~ **Fixed in Phase 2**: `"type": "commonjs"` (framework-free types+zod, no ESM-specific feature) and dropped `.js` extensions from its internal relative imports. | 2 ✅ |
| DB-7 | H | `packages/shared` (no build script) | ~~`main`/`types` pointed straight at unbuilt `.ts`; `nest start`/`nest start --watch`/`node dist/main.js` all resolve `@echo/shared` via plain Node/npm resolution and found only raw TypeScript — the backend server could not boot at all, in any mode.~~ **Fixed in Phase 2**: added `tsconfig.build.json` (plain `tsc`, CJS output) + a `build` script; `main`/`types` point at `./dist`. | 2 ✅ |

---

### How to use this file

- When you start a phase, filter this table by the "Fix in" column.
- When you fix an item, note it in the phase doc's checklist (reference the ID) and, if
  helpful, strike it here. Don't delete rows silently — traceability matters.
- If you discover a **new** issue mid-refactor, add a row here with the next ID in its group
  so the catalog stays the single source of truth for "what's broken."
