# Phase 7 — Performance & Scale

**Goal:** take the expensive work **off the request path**, replace per-item loops with bulk
operations, and put in a caching layer that's actually correct. This phase exists because the
app "was built without optimization in mind" — the hot paths (post create, feed, engagement,
messaging) do far more synchronous work than they need to.

**Principles (DDIA):** derived data is computed **asynchronously**; fan-out is a background
concern; batch over per-item; cache with deliberate invalidation; measure before and after.

**Fixes:** the [OPTIMIZATION-CATALOG](OPTIMIZATION-CATALOG.md) items OPT-1, OPT-2, OPT-3,
OPT-6, OPT-7, OPT-9, OPT-10, OPT-13, OPT-14 (OPT-4/5/8/11 land in Phases 5/2).

---

## 1. Job queue (BullMQ on the existing Redis) — the backbone

- [x] Add **BullMQ** (Redis already in the stack for cache + socket adapter). Queues added:
      `notifications`, `audit` (only the queues with a concrete job today — `feed`/
      `media-cleanup` deferred until a real job needs them; see `common/queue/queue.module.ts`).
      Own dedicated ioredis connection (`maxRetriesPerRequest: null`), separate from
      `RedisModule`'s general-purpose/pub-sub clients.
- [x] The request path's job is: **do the write, enqueue, return.** `createPost` and the
      like/reply/repost/follow paths enqueue and return without awaiting notification delivery.

## 2. Notification fan-out rewrite (OPT-1, OPT-2, OPT-7)

- [x] **Post create → enqueue one `fan-out` job** with `{ postId, authorId }`; return immediately.
      `NotificationsProcessor.handleFanOut` (`modules/notifications/queue/notifications.processor.ts`):
      - loads the author + post **once**,
      - fetches follower ids in **batches** (keyset over the follow table, 500/page),
      - **bulk-filters** by notification preferences in one query
        (`NotificationPreferenceService.filterAllowedRecipients`),
      - **bulk-inserts** notifications via `insert().values(...).orIgnore()`,
      - deduplicates via a non-null `dedupeKey` unique index instead of a per-row `findOne`
        window query (see `common/utils/notification-dedupe-key.ts` for why a unique constraint
        on the nullable FK columns wouldn't actually dedupe — NULL never equals NULL in Postgres),
      - emits over WebSocket per recipient (grouped, cheap no-op for offline users).
- [x] **Engagement notifications** (like/reply/repost/follow/mention) enqueue a single-notification
      job (`NotificationsService.enqueueSingle`) instead of `await`ing `createNotification` inline;
      standardized to enqueue **after** `commitTransaction()` everywhere (previously inconsistent).
- [x] **Delete the sham transaction** in `createBatchNotifications` — the method is deleted; the
      fan-out processor's bulk insert is the only batch path now.
- [x] Drop redundant existence checks in `createNotification` (OPT-13) — FKs + a validated
      boundary already guarantee them.

## 3. Audit trail — global interceptor, enqueued (OPT-3)

Replaced the manual `await auditService.createLog(...)` calls in mutating-request paths with one
global `AuditTrailInterceptor`.

- [x] **`AuditTrailInterceptor`** (registered as `APP_INTERCEPTOR` in `common/module/common.module.ts`):
      intercepts POST/PUT/PATCH/DELETE, resolves `actorType`/`userId` from `req.user`, `resource`/
      `resourceId`, `ip`, `userAgent`, and logs on both `tap` (success) and `catchError` (failure,
      then rethrow), with `durationMs`, `statusCode`, `severity`, `outcome`. Logs **`bodyKeys`, not
      body values**; `params`/`query` pass through a redaction deny-list
      (`common/interceptors/audit-trail.interceptor.ts`). Also logs `Logger.debug` timing for
      *every* request (not just mutations) — this is §7's measurement.
- [x] **`inferResource`/`inferAction` for Echo's routes**: a static `METHOD path` → `{resource,
      action}` map (`common/interceptors/audit-route-map.ts`) covering posts, engagement, follow,
      users, chat, notifications, auth, admin. Toggle routes (like/bookmark/repost/follow) resolve
      their action from the handler's own `{ status }` response field, no decorator needed.
- [x] **`@Audit()` decorator override** (`common/decorators/audit.decorator.ts`) used on
      `AuthController.login`/`refresh` where the outcome hinges on the thrown exception (banned vs
      bad-credentials both/either throw the same-shaped errors; REUSED_REFRESH_TOKEN vs
      SUSPICIOUS_ACTIVITY both throw a 403 — only the message disambiguates).
- [x] **Audit jobs enqueue, don't write inline.** `AuditProcessor`
      (`common/queue/audit.processor.ts`) buffers incoming jobs in memory and flushes with one
      bulk `INSERT` on a size/time threshold — the same buffer+flush shape as
      `FlushViewCountsTask`, not a new pattern.
- [x] **Expanded the `AuditLog` entity** with `requestId`, `actorType`, `httpMethod`, `path`,
      `resourceId`, `statusCode`, `success`, `severity`, `outcome`, `durationMs`, `errorCode`,
      `errorMessage`, `occurredAt`. Indexes on `(createdAt)`, `(userId, createdAt)`, `(action)`.
- [x] **Redaction deny-list** (password/token/secret/authorization keys) applied to logged
      params/query.
- [x] **Deleted the manual `auditService.createLog(...)` calls tied to mutating requests** across
      `auth.service.ts`, `token.service.ts`, `users.service.ts`, `follow.service.ts`,
      `posts.service.ts`, `engagement.service.ts`, `admin.service.ts` (31 call sites). **Kept
      manual**, deliberately: Arcjet guard's 4 calls (pre-handler risk signals, not a completed
      request's outcome) and 6 GET-triggered "viewed" calls (`PROFILE_VIEWED` x3,
      `POST_VIEWED` x2, `PROFILE_VIEWED_FOLLOWERS`) — the interceptor only covers mutating verbs,
      and these were never mutation audit to begin with.
- [ ] **Reliability nuance (deferred):** the interceptor fires after the handler resolves — fine
      for ~all audit here; no current action was flagged as needing the transactional outbox.

## 4. View-count buffering (OPT-4, shared with Phase 5)

- [x] Already implemented in Phase 5 — `RedisService.incrby` + `viewbuf:dirty` set,
      `FlushViewCountsTask` bulk-flushes every minute. Nothing to redo here.

## 5. Caching layer redesign (OPT-6, OPT-10, OPT-14, OPT-15)

- [x] **Migrated the cache onto the single `ioredis` `RedisModule`.** `CacheService`
      (`common/services/cache.service.ts`, previously the empty placeholder file) wraps
      `RedisService` with `get`/`set`/`del`/`delMany`. `@nestjs/cache-manager` + Keyv +
      `CacheableMemory` + `@keyv/redis` removed from `app.module.ts` and uninstalled entirely —
      no more per-instance in-memory tier that other instances couldn't invalidate (OPT-15).
- [x] **L1 decision: Redis-only**, documented in `CacheService`'s doc comment — nothing in this
      app's access patterns needs an in-memory L1; add pub/sub invalidation later only if
      profiling shows Redis round-trips are actually hot.
- [x] **Multi-key invalidation via one pipelined round trip**: `RedisService.delMany` /
      `CacheService.delMany`, used on post edit/delete instead of sequential
      `cacheManager.del(...)` calls. (No generic tag-registry was built — nothing today needs
      grouping beyond the 1-2 keys already invalidated per write; would be overengineering ahead
      of a real access pattern.)
- [x] **Fixed the stale invalidation keys** found in `engagement.service.ts`
      (`post:${postId}:viewer:${userId}` never matched what `posts.service.ts` actually caches,
      `post:${postId}`) — corrected to the real key. The `userposts:${username}:viewer:${userId}`
      invalidation calls were dead code (no `.set()` anywhere ever wrote that key) — deleted.
- [x] **Version-invalidated caching added across every list/detail read path** with a
      single-key write-side trigger: `CacheService.getOrSetVersioned`/`bumpVersion` (a write
      bumps a per-entity counter instead of enumerating/deleting keys; reads key off
      `base:v{version}`, so a bump just makes the old versioned key unreachable — it ages out via
      its own TTL). Covers post-scoped lists (likes/reposts/replies/reply-replies), user-scoped
      "my X" lists (liked posts/reposts/bookmarks/mentions), notifications (list + unread count,
      one version key covers both), and followers/following (cached as the target-scoped shared
      part only — list + each member's own counts — with viewer-relative fields
      `viewerFollows`/`followsViewer`/`isMutual` always computed live on top, same pattern
      `posts.service.ts` already used for post viewer-status).
- [x] **Trending feed cached** (`feed.service.ts::getTrendingFeed`) — the query has no
      viewer-specific filter at all, so it's cached **globally** (`trending:{timeframe}:{cursor}:
      l{limit}`, no `userId` in the key) with a short flat TTL (30s), not a version key: the score
      is time-decaying regardless of writes, so TTL is the correct invalidation mechanism, not an
      event-driven bump.
- [x] **Discover feed cached** (`getDiscoverFeed`) — per-viewer (excludes own posts + followed
      authors), so no global cache and no version key (a new public post from anyone would need
      to bump every other user's version — worse than any follower fan-out). Cached per
      `(userId, cursor, limit)` with a short flat TTL (60s); discover staleness is low-stakes.
- [x] **Following feed cached** (`getFollowingFeed`) — version-invalidated
      (`following_feed:v:{userId}`), bumped for free inside the notification fan-out job's
      existing per-follower loop (`NotificationsProcessor.handleFanOut` — already iterating a
      post's followers to insert notifications, no new fan-out mechanism) and by `toggleFollow`
      for the acting user's own following-feed composition change.
- [x] **Correctness rule applied to all three feed caches**: none embed per-viewer status
      (`hasLiked`/`hasBookmarked`/etc.) in the cached payload — trending is shared across viewers
      (embedding would leak one viewer's like state into another's response) and
      discover/following would go stale on the viewer's own actions with no bump watching for it.
      All three cache the query result *minus* status fields (`FeedService.buildPlainCursorPage`)
      and merge live status + run view-count buffering on every serve, cached or not
      (`FeedService.withLiveStatus`).
- [x] Algo ("for you") feed was already cached correctly (ranked id list, 60s TTL) — left as-is.

## 6. Serialization & query hygiene (OPT-9, OPT-13)

- [ ] Not done this pass — `plainToInstance` profiling and column-selection tightening on hot
      lists is deferred.
- [ ] Composite index coverage from Phase 2 not re-audited in this pass.

## 7. Measurement (do this first and last)

- [x] `AuditTrailInterceptor` logs `Logger.debug` timing (method, path, status, durationMs) for
      **every** request, mutating or not — covers feed/post-view GETs as well as mutations.
- [x] **Query-count regression test added**: `modules/notifications/queue/
      notifications.processor.spec.ts` asserts the fan-out job issues exactly one bulk `INSERT`
      per 500-follower batch (not one per follower) and exactly one `SELECT` per batch —
      proven with a 5-follower case and a 600-follower/2-batch case. Required adding a Jest
      `moduleNameMapper` stub for `@nestjs/bullmq` (`src/test/mocks/nestjs-bullmq.mock.ts`) —
      that package ships pure ESM (`"type": "module"`) with no CJS build, which Jest's default
      CJS transform can't `require()`; the stub unblocked this spec and, as a side effect,
      several previously-crashing suites that only failed on the same import (their own
      pre-existing zero-mock scaffolding is a separate, still-open issue).
- [x] **Live-verified against the running dev stack** (Postgres + Redis + `pnpm dev`, not a fresh
      `docker compose up` — see Notes): signup/login, post create (returned in <400ms, fan-out job
      completed asynchronously per `bull:notifications:completed`), like/unlike (audit rows show
      `POST_LIKED`/`POST_UNLIKED` correctly resolved from the same route via the `@Audit()`
      response-status resolver; `post_likes:v:{postId}` bumped 1→2 across the toggle, the old
      versioned key aged out untouched, the new one served a correctly-empty list), notifications
      list caching, and both trending (shared global key, no `userId`) and discover (per-viewer
      key) feed caching populating as designed. Test fixtures (post, user) cleaned up after.

## Acceptance criteria

- Creating a post by a user with many followers returns in roughly constant time regardless of
  follower count (fan-out is enqueued, not awaited); the worker inserts notifications in **bulk**
  (query count does not grow linearly per follower).
- A like/reply/repost response no longer waits on notification or audit writes.
- Under concurrent viewers, a like updates the count everyone sees (no stale shared-count cache),
  and cache keys don't multiply per viewer for shared data.
- The hot endpoints have before/after timings recorded; feed and post-view query counts are
  bounded and documented.

## Notes

- BullMQ workers need their own Redis connection settings (separate from the socket adapter's
  pub/sub pair and the cache client).
- Fan-out-on-write vs fan-out-on-read (the classic Twitter timeline trade-off): default to
  **write-time fan-out via the queue** for notifications, but for the *feed* prefer the bounded-
  candidate + cached-ranking approach from Phase 5 (fan-out-on-read) — celebrity accounts make
  pure write-time feed fan-out expensive. Document whichever you land on.
