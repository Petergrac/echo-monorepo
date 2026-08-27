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

- [ ] **Web edit UI.** Add an "Edit" affordance on the author's own `PostCard`
      (`PostAction`/menu) opening the composer prefilled; submit `PATCH /posts/:id` with
      changed content/visibility and media as `publicId`s (Phase 3 flow).
- [ ] **Partial media edit (POST-2).** Stop deleting all media when any file is sent. Model the
      update as: `keepMediaIds[]` + `addMedia: {publicId}[]` (+ optional order). Only remove
      media not in `keepMediaIds`; only add the new ones. Update `mediaCount` from the final
      set. Use `@VersionColumn` for optimistic concurrency.
- [ ] **Cache invalidation (FEED-9).** On update/delete, evict `post:{id}:viewer:*` (or switch
      to a single `post:{id}` cache + separate per-viewer status) so reads aren't stale.
- [ ] **Anonymous viewer (FEED-10).** Remove the `viewerId!` non-null assertions; handle
      `undefined` viewer explicitly (public posts viewable logged-out; status flags default
      false).

## Feeds — correctness & scale

- [ ] **Keyset pagination (FEED-8).** Replace `skip/offset` with cursor pagination keyed on
      `(createdAt, id)` for `getUserPosts`, following/discover/trending feeds, and message
      history. Endpoints accept `?cursor=` and return `@echo/shared` `Paginated<T>` with a
      `nextCursor`. Clamp `limit` (max 100).
- [ ] **Trending actually trends (FEED-3, FEED-4).** Compute the trending score **in SQL**
      (or over a bounded candidate window) and order by it there — not "paginate chronologically
      then reorder the page." Fix pagination math to `Math.ceil` and real `hasNextPage`.
- [ ] **Algorithmic feed (FEED-1).** Don't fetch-all-then-score-all-then-slice for every page.
      Options, pick one and document the trade-off:
      - materialize a per-user ranked feed (fan-out-on-write or a periodic job) and keyset over
        it; or
      - bound the candidate set (recent window), score once, cache the ranked ids per user for
        a short TTL, and keyset over the cached ids. `totalItems` must not lie.
- [ ] **Kill the N+1 (FEED-2).** `calculateRelationshipScore` must not query per post. Batch:
      load the viewer's following/mutual set **once**, score in memory against that set.
- [ ] **View counts (FEED-5, FEED-6).** Stop issuing one `UPDATE` per post per impression and
      stop the floating unawaited promises. Buffer increments in Redis
      (`INCRBY viewbuf:{postId}`) and flush to Postgres periodically (extend `cleanup.task` or a
      scheduled flusher). Don't count the author viewing their own list. Views become an
      async, batched, idempotent-per-window write.

## Engagement idempotency

- [ ] Likes/bookmarks/reposts/follows use the unique constraints from Phase 2 as idempotency
      keys; toggling is safe under retries (DDIA reliability). Verify the engagement service
      relies on the constraint, not a read-then-write race.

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
