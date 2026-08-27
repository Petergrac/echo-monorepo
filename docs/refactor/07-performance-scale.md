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

- [ ] Add **BullMQ** (Redis already in the stack for cache + socket adapter). Define queues:
      `notifications`, `audit`, `feed`, `media-cleanup`. Register processors as Nest providers;
      run workers in-process for dev and as separate worker processes in prod (they scale
      independently of the API — a DDIA "separation of concerns for load" win).
- [ ] The request path's job is: **do the write, enqueue, return.** Nothing that can be deferred
      blocks the user's response.

## 2. Notification fan-out rewrite (OPT-1, OPT-2, OPT-7)

- [ ] **Post create → enqueue one `fan-out` job** with `{ postId, authorId }`; return immediately.
      The worker:
      - loads the author + post **once**,
      - fetches follower ids in **batches** (keyset over the follow table),
      - **bulk-filters** by notification preferences in one query (not per recipient),
      - **bulk-inserts** notifications (`insert … values (…)` in chunks),
      - deduplicates via a unique partial index instead of a per-row `findOne`,
      - batch-emits over WebSocket (grouped per user).
- [ ] **Engagement notifications** (like/reply/repost) enqueue a single-notification job instead
      of `await`ing `createNotification` inside the transaction.
- [ ] **Delete the sham transaction** in `createBatchNotifications`; the worker owns batching.
- [ ] Drop redundant existence checks in `createNotification` (OPT-13) — FKs + a validated
      boundary already guarantee them.

## 3. Audit trail — global interceptor, enqueued (OPT-3)

Replace the ~20 scattered, synchronous `await auditService.createLog(...)` calls with **one global
`AuditTrailInterceptor`** (we have a proven reference implementation to adapt). The interceptor
auto-captures every mutating request; nothing is logged by hand in a service again.

- [ ] **Adopt the reference `AuditTrailInterceptor`** (register global): it intercepts
      POST/PUT/PATCH/DELETE, resolves `requestId`/correlation id, `actorType`
      (USER/API_KEY/ANONYMOUS/SYSTEM), `resource`, `resourceId`, `ip`, `userAgent`, and logs on
      **both** success (`tap`) and failure (`catchError` → status, `errorCode`, `errorMessage`,
      then rethrow), with `durationMs`, `statusCode`, `severity`, `outcome`. Logs **`bodyKeys`,
      not body values** (no secret leakage).
- [ ] **Rewrite `inferResource`/`inferAction` for Echo's routes** (posts, replies, likes,
      bookmarks, reposts, follows, messages, conversations, users, auth, admin) — the reference's
      maps are its own domain (api-keys/mpesa/payments).
- [ ] **`createLog` enqueues, doesn't write inline.** The interceptor's `void createLog(...)`
      stays, but `AuditLogService.createLog` pushes to the **BullMQ `audit` queue**; a worker
      **bulk-inserts**. This is what takes audit fully off the request path (the reference still
      writes one row per request inline — Echo shouldn't).
- [ ] **`@Audit()` decorator override** for semantic/toggle actions the generic inference can't
      name (LIKE vs UNLIKE, FOLLOW vs UNFOLLOW): the decorator declares `{ resource, action }` or
      an `action(res)` resolver that reads the handler's `{ status }` response. Auto-inference is
      the default; the decorator is the precision escape hatch.
- [ ] **Expand the `AuditLog` entity** with the richer columns (`requestId`, `actorType`,
      `httpMethod`, `path`, `resourceId`, `statusCode`, `success`, `severity`, `outcome`,
      `durationMs`, `errorCode`, `errorMessage`, `occurredAt`) — trivial under `synchronize:true`.
      Index `(createdAt)`, `(userId, createdAt)`, `(action)` for the admin viewer's filters.
- [ ] **Redaction allow/deny list** so no reset/verify tokens or secrets land in `metadata`
      (params/query are logged — scrub sensitive keys).
- [ ] **Delete** every manual `auditService.createLog(...)` from services (posts, engagement,
      admin, auth). Admin actions (ban/role/delete) are still audited — now automatically, with
      the acting admin as actor.
- [ ] **Reliability nuance:** the interceptor fires after the handler resolves (post-commit) —
      correct for ~all audit. For the few must-never-lose security actions, use the transactional
      **outbox** (§6.1) instead so the record can't be lost on a crash between commit and enqueue.

## 4. View-count buffering (OPT-4, shared with Phase 5)

- [ ] Impressions do `INCRBY viewbuf:{postId}` in Redis; a scheduled flusher applies the buffered
      deltas to Postgres in one batched update per window. No per-impression `UPDATE`. Don't count
      an author viewing their own list.

## 5. Caching layer redesign (OPT-6, OPT-10, OPT-14, OPT-15)

- [ ] **Migrate the cache onto the single `ioredis` `RedisModule`** (from Phase 4) and retire the
      `cache-manager`+Keyv setup. Today's cache has a **per-instance in-memory tier**
      (`CacheableMemory`) that other instances can't invalidate — a write on instance A leaves
      instance B's in-memory copy stale for its TTL (OPT-15). Also delete the empty, unused
      `common/services/cache.service.ts`.
- [ ] **L1 decision (document it):** default to **Redis-only** for cross-instance coherence
      (simplest, correct). If profiling shows Redis round-trips are hot, add a small in-memory L1
      **with pub/sub invalidation** — on any write, publish an invalidation so every instance
      evicts its L1. Never keep an L1 without cross-node invalidation.
- [ ] `ioredis` unlocks the primitives the rest of the plan needs: `INCRBY` (view buffers),
      `GETDEL` (WS tickets), pipelines/Lua (atomic multi-key), sorted sets (feeds/trending),
      pub/sub (adapter + L1 invalidation). One Redis abstraction across the app.
- [ ] **Split the cache:**
      - **Shared, immutable-ish:** post body + counts, user profile, ranked feed ids, trending —
        keyed **without** viewer, invalidated by **tag** on any write that changes them.
      - **Per-viewer overlay:** `hasLiked/hasBookmarked/…` via the cheap bulk `getPostsStatus`,
        or a short TTL. Never bake shared counters into a per-viewer cache entry (the current
        bug where a like leaves every other viewer stale).
- [ ] **Invalidate by tag, in one round trip** on writes (like/reply/repost/edit/delete) instead
      of several sequential `cacheManager.del` calls; drop the extra post re-fetch (OPT-14).
- [ ] Cache feeds and trending (short TTL) and profiles (invalidate on profile/follow change).

## 6. Serialization & query hygiene (OPT-9, OPT-13)

- [ ] Profile `plainToInstance` on the hottest lists; select only needed columns; consider a
      lighter mapper or cached class-transformer metadata where it measurably matters.
- [ ] Ensure every hot read is covered by the composite indexes added in Phase 2 (OPT-11).

## 7. Measurement (do this first and last)

- [ ] Add lightweight timing on the hot endpoints (feed, post view, engagement, send message) and
      a query-count assertion in tests for the fan-out path. Capture **before** numbers, then
      prove the **after**. No optimization ships without a number behind it.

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
