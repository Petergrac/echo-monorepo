# Phase 5 — Posts, Feed & Missing Features

**Goal:** finish the missing/weak product functionality and make the read paths data-intensive-
correct: wire **update post** end-to-end, switch feeds/history to **keyset pagination**, fix
the feed scoring/pagination bugs, kill N+1s, and make view counts a batched async path.

**Principles (DDIA):** keyset over offset; no N+1; hot writes are batched/async; caches are
invalidated deliberately. Pragmatic: crash-early on bad viewer state; make the code say what
it means.

**Fixes:** POST-1, POST-2, FEED-1..FEED-10, and consumes Phase 3's direct-upload media.

---

## Missing feature: update post (POST-1, POST-2)

- [x] **Web edit UI.** Added an "Edit" affordance on the author's own `PostCard`
      (`PostAction`/menu) opening `TweetComposerDialog` prefilled; submits `PATCH /posts/:id`
      with changed content/visibility/media (Phase 3 flow).
- [x] **Partial media edit (POST-2).** `updatePost` now diffs `keepMediaIds[]` +
      `addMedia: {publicId, editSpec?}[]` — only removes media not in `keepMediaIds`, only
      verifies/creates `addMedia`. `mediaCount` derives from the final set.
      Optimistic concurrency now goes through `save()` (not `update()`) so the existing
      `@VersionColumn` actually throws `OptimisticLockVersionMismatchError` on a stale
      concurrent edit, mapped to a 409.
- [x] **Cache invalidation (FEED-9).** Switched to a single viewer-independent `post:{id}`
      cache key; viewer status is always computed live (never cached). `updatePost`/
      `deletePost` do one `cacheManager.del`, true invalidation, no per-viewer guesswork.
- [x] **Anonymous viewer (FEED-10).** Removed the `viewerId!` assertions; `getPostsStatus` now
      has the same anonymous-default guard `getPostStatus` already had. Routes remain behind
      `JwtAuthGuard` (fixing the internal bug only — opening routes to logged-out browsing was
      scoped out as a separate auth decision).

## Feeds — correctness & scale

- [x] **Keyset pagination (FEED-8).** `getUserPosts`, discover/following feeds, and message
      history now use a `(createdAt, id)` composite cursor via
      `common/pagination/apply-cursor.ts`; endpoints accept `?cursor=` and return
      `@echo/shared` `CursorPage<T>`. `limit` clamped to 100 via `CursorPaginationDto`.
- [x] **Trending actually trends (FEED-3, FEED-4).** Score is now a SQL expression
      (`TRENDING_SCORE_EXPR`), computed and ordered by in Postgres over a bounded recent
      window, not fetched-by-recency-then-rescored-in-JS. Paginated via a cursor on
      **`(score, id)`** rather than `(createdAt, id)` — documented deviation, since a decaying
      score isn't a stable recency cursor (see inline comment on `getTrendingFeed`).
- [x] **Algorithmic feed (FEED-1).** Bounded candidate window (200 posts across 4 sources),
      scored once, ranked id list cached in Redis (`algofeed:{userId}`, 60s TTL), and paginated
      by keyset-over-the-cached-list (index-based opaque cursor) — not
      fetch-all-then-score-all-then-slice per page.
- [x] **Kill the N+1 (FEED-2).** `calculateRelationshipScore` no longer queries per post;
      `batchRelationshipScores` loads the viewer↔candidate-authors follow sets in two batched
      queries once per request, scored in memory after.
- [x] **View counts (FEED-5, FEED-6).** Impressions buffer via `RedisService.incrby` +
      a `viewbuf:dirty` set; `FlushViewCountsTask` (`@Cron('*/1 * * * *')`) flushes all buffered
      posts in **one bulk `UPDATE ... FROM (VALUES ...)`** statement. Self-views (author viewing
      their own appearance) are skipped. No per-request DB write remains on any feed/getPost path.

## Engagement idempotency

- [x] Likes/bookmarks/reposts/follows already had the unique constraints from Phase 2; the
      service layer previously did a check-then-act race with no handling for a lost insert.
      `toggleLike`/`toggleBookmark`/`createRepost`/`toggleFollow` now catch a unique-violation
      (`isUniqueViolation`, SQLSTATE 23505) and resolve to the same idempotent result instead of
      a raw 500.

## Acceptance criteria

- A user can edit their own post (content, visibility, add/remove individual media) from the
  web; other users cannot; edits are concurrency-safe.
- Editing a post does not wipe unrelated media; `mediaCount` stays correct.
- Deep pagination (page far into a feed / old message history) uses a cursor and stays fast;
  results don't skip/duplicate under concurrent posting.
- The trending feed is ordered by trend score across the candidate set, not just within a page.
- No feed method runs a per-post query; view counting issues no per-impression `UPDATE`.
- Stale-read after edit is gone (cache invalidated).

## Notes

- Keyset pagination changes the response shape (cursor, not page number). This is why the
  `Paginated<T>`/`Cursor` types live in `@echo/shared` (Phase 1) — update both sides together.
- The feed ranking can stay simple; the requirement is that it's **correct and bounded**, not
  that it's a production recommender. Document whatever ranking you keep.
