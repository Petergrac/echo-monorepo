# Optimization Catalog

Heavy-optimization opportunities found during the audit — the "built without optimization in
mind" debt the refactor must pay down. This is separate from [ERROR-CATALOG.md](ERROR-CATALOG.md)
(correctness bugs); items here are about **throughput, latency, and scale**, judged against
_Designing Data-Intensive Applications_.

Impact: **H** = changes the scaling ceiling / request latency materially · **M** = meaningful ·
**L** = nice-to-have. Effort is rough.

---

## Request-path fan-out & side effects (the big wins)

| ID | Impact | Where | Problem | Fix | Phase |
|---|---|---|---|---|---|
| OPT-1 | H | `notifications.service.createBatchNotifications` + `posts.service.createPost` | Post-create fans out to followers **synchronously** and **sequentially**: a `for` loop `await`s `createNotification` per follower, and each call re-fetches the **same** actor & post, runs a preference check and a duplicate check, then a single insert. A 10k-follower post ≈ tens of thousands of sequential queries **in the request path**. | Move fan-out **off the request path** to a **job queue (BullMQ/Redis)**. In the worker: load actor/post **once**, bulk-filter preferences, **bulk-insert** notifications, dedupe via a unique index, then batch-emit over WS. | 7 |
| OPT-2 | H | `engagement.service` (like/reply/repost) | Each engagement `await`s the heavy `createNotification` **inside the DB transaction/request path**. | Enqueue a notification job and return; don't block the mutation on notification work. | 7 |
| OPT-3 | H | `audit.service.createLog` called from every service action | Synchronous audit-row write on **every** action (incl. views/likes) → doubles writes on the hottest paths and adds latency. | Emit an event / enqueue; write audit logs **async** and **batched** (bulk insert). | 7 |
| OPT-4 | H | all feeds + `posts.getUserPosts` | One `UPDATE … viewCount+1` per post **per impression** → write amplification, lock churn, inflated counts. | Buffer increments in Redis (`INCRBY viewbuf:{postId}`), flush to Postgres periodically. | 5/7 |

## Reads: feeds, status, serialization

| ID | Impact | Where | Problem | Fix | Phase |
|---|---|---|---|---|---|
| OPT-5 | H | `feed.service.getAlgorithmicFeed` | Fetch-all-sources → score **every** post in memory → `.slice()` per page (O(n) per page); `calculateRelationshipScore` runs a **query per post** (N+1). | Bound the candidate set; batch the relationship data **once**; cache the ranked post-ids per user (short TTL) and keyset over them. | 5 |
| OPT-6 | H | `posts.getPost`, `engagement.service` cache keys | Posts cached **per viewer** (`post:{id}:viewer:{uid}`) though the cached body holds **shared** counters that change for everyone. A like invalidates only the actor's copy → other viewers see **stale counts**; per-viewer keys also explode cache cardinality. | Cache the **shared** post body+counts **once** (invalidate on any write to it); overlay **per-viewer** status via the cheap bulk `getPostsStatus` (or a short TTL). Cache feeds/trending/profiles with real invalidation. | 7 |
| OPT-15 | H | `app.module.ts` CacheModule (Keyv + `CacheableMemory`) | The cache has a **per-instance in-memory L1** tier; a write on instance A can't invalidate instance B's L1 → stale reads across instances for the TTL. `ioredis` is a dep but unused; `cache.service.ts` is empty/dead. | Consolidate on **one `ioredis` RedisModule**; cache Redis-only (or L1 + pub/sub invalidation). Retire `cache-manager`/Keyv; delete the dead file. | 4/7 |
| OPT-9 | M | every list endpoint | `plainToInstance` (class-transformer) runs per item on hot paths — measurable CPU. | Measure; select only needed columns; consider lighter mapping / cached transformers for the hottest lists. | 7 |
| OPT-10 | M | `post-status.service.getPostStatus` (single) | 5 queries per single-post view on every `getPost` cache miss. | With counters denormalized, only per-viewer flags need querying; fold into fewer queries or cache alongside OPT-6. | 7 |
| OPT-13 | M | `notifications.service.createNotification` | Re-validates recipient/actor/post existence with extra `findOneBy` calls that callers already guarantee (or FKs enforce). | Drop redundant existence checks; rely on FK constraints; validate once at the boundary. | 7 |

## Data layer

| ID | Impact | Where | Problem | Fix | Phase |
|---|---|---|---|---|---|
| OPT-7 | M | `createBatchNotifications` | Opens a `queryRunner` transaction but the inner `createNotification` uses the **default repo**, so nothing runs in that transaction — wasted overhead **and** non-atomic. | Remove the sham transaction; do one real bulk insert (also a correctness item → see ERROR-CATALOG NOTIF-1). | 7 |
| OPT-8 | M | likes/bookmarks/reposts/replies/notifications/feeds | `OFFSET/skip` pagination everywhere → O(n) deep pages, drifts under writes. | Keyset/cursor pagination (shared `Paginated<T>` from `@echo/shared`). | 5 |
| OPT-11 | M | like/bookmark/repost/follow tables | The hot `getPostsStatus` lookups and toggle checks need composite indexes. | Composite **unique** `(userId, postId)` on like/bookmark/repost and `(followerId, followingId)` on follow — back the status queries **and** serve as idempotency keys. | 2 |
| OPT-14 | L | engagement mutations | Each mutation issues several **sequential** `cacheManager.del` awaits + an extra post re-fetch. | Batch cache ops (one round trip / tag-based invalidation); avoid the extra read. | 7 |
| OPT-12 | L | `getPostReplies` | `loadRelationCountAndMap` issues a correlated subquery per row — fine at small N, watch at scale. | Revisit if reply lists get large (windowed count / denormalized `directDescendantsCount`). | later |
| OPT-16 | M | `admin.service.getSystemMetrics` | ~20 `count()` queries per dashboard load, every load. | Cache the metrics block in Redis (short TTL); consider maintained counters. | 8 |
| OPT-17 | M | `admin.service.getDailyStats` | 3 `count()` queries **per day** in a loop (N days → 3N queries). | Single `GROUP BY date` query per metric (or one CTE) over the window. | 8 |

---

## Cross-cutting strategy (what actually fixes most of this)

1. **A job queue (BullMQ on the existing Redis).** Notifications fan-out, audit logging, view-
   count flush, and feed materialization move to background workers. The request path does the
   minimum: the write + enqueue. This is the single highest-leverage change (OPT-1/2/3/4).
2. **Bulk over per-item.** Any time we loop and query/insert per element, replace with one
   `IN`/bulk query (the pattern `getPostsStatus` already demonstrates — extend it everywhere).
3. **A real caching layer.** Separate immutable/shared cache (post body, counts, profiles,
   ranked feed ids) from per-viewer overlays; invalidate by tag on write. Redis is already in
   the stack.
4. **Keyset pagination + intentional composite indexes** so deep reads stay O(log n).
5. **Measure.** Add timing/telemetry on the hot endpoints (feed, post view, send message) so
   optimizations are driven by numbers, not guesses (Pragmatic: "don't program by coincidence").

See [Phase 7 — Performance & Scale](07-performance-scale.md) for the execution plan.
