# Phase 2 — Database Rewrite

**Goal:** a clean, explicit PostgreSQL schema (TypeORM) with one fresh initial migration,
`synchronize` off everywhere, one naming strategy, intentional indexes, correct column types,
and the columns Phase 3 needs (media dimensions). **No data migration** — drop and recreate.

**Principles (DDIA):** _maintainability_ (explicit schema, one naming strategy, typed
columns), _reliability_ (transactions/constraints protect invariants), _scalability_ (indexes
match query patterns; counters designed for concurrent writes).

**Fixes:** CFG-3, CFG-4, MEDIA-2, DB-1, DB-2, DB-3, DB-4, FEED-7 (naming), POST-3 (enum).

---

## Decisions

- **Keep TypeORM + Postgres.** Redesign entities; don't switch ORM.
- **Delete** the 10 files in `apps/backend/database/*-migrations.ts`. Generate **one** fresh
  `InitialSchema` migration from the redesigned entities.
- **`synchronize: false`** in all environments. Schema changes always go through a migration.
- **One naming strategy.** Adopt `typeorm-naming-strategy`'s `SnakeNamingStrategy` (already a
  dependency) applied consistently to entities **and** raw SQL, or pick explicit
  `@Entity('name')` on every table. Whichever — one rule, no exceptions. Raw SQL in
  `feed.service` must match (fixes FEED-7).

## Schema changes

- [ ] **`CoreEntity`:** keep uuid PK, `createdAt/updatedAt/deletedAt` as `timestamptz`, and
      `@VersionColumn` (optimistic locking — now actually use it where concurrent edits matter,
      e.g. post/message edit). Make **all** datetime columns `timestamptz` (fixes DB-1:
      `message.deletedForUserAt`).
- [ ] **`media` table:** add `width int null`, `height int null`, `durationMs int null`,
      `bytes int null`, `format varchar null`. Constrain `resourceType` to the shared
      `MediaResourceType` enum. Add index on `(postId)` and `(replyId)`. (Enables MEDIA-2/3.)
- [ ] **Typed JSON:** replace `metadata: any` (message) and `adminMetadata: any` (user) with
      typed interfaces from `@echo/shared` (or a backend-local interface if not on the wire).
      Column stays `jsonb`; the TS type is real (fixes DB-2).
- [ ] **Message media:** the `jsonb media` on `Message` becomes the typed `MediaMeta` shape;
      server writes only verified values (Phase 3 enforces trust).
- [ ] **Visibility enum:** single source from `@echo/shared`; DB enum matches; Swagger matches
      (fixes POST-3).
- [ ] **Indexes — audit every one against a real query:**
      - Posts: `(authorId, visibility, createdAt)` for user timelines & following feed;
        `(visibility, createdAt)` for public/discover; keep for keyset ordering `(createdAt, id)`.
      - Messages: `(conversationId, createdAt, id)` for keyset history; `(senderId, createdAt)`.
      - Follows: unique `(followerId, followingId)`; index `(followingId)` for follower lookups.
      - Likes/Bookmarks/Reposts: unique `(userId, postId)` — these double as **idempotency**
        keys (DDIA reliability). Remove any index that no query uses.
- [ ] **Counters:** keep denormalized `likeCount/replyCount/repostCount/viewCount` on `post`
      and `messageCount/unreadCount` on chat, but document them as **derived** values updated
      transactionally with their source rows (Phase 5 fixes the write-amplification path for
      views). Add a note/seedable recompute for drift.
- [ ] **Foreign keys & cascades:** verify `onDelete` behaviour is deliberate (soft-delete vs
      cascade). Post soft-deletes; media cascades. Make it consistent and documented.
- [ ] **`dataSource.ts` + scripts:** point `migrations` glob at the real folder (fixes CFG-3),
      `migrationsRun` on in prod, `synchronize:false` (fixes CFG-4). Update `m:gen/m:run/m:rev`
      scripts and the seed script for the new schema (fixes DB-3).

## Tasks

- [ ] Redesign entities per the above; import enums/JSON types from `@echo/shared`.
- [ ] Delete old migrations; generate `InitialSchema`; verify it creates the full schema on an
      empty database.
- [ ] Rewrite `scripts/seed-database.ts` for the new schema (faker) so the app has demo data.
- [ ] Grep for raw SQL (`feed.service.getFrequentlyInteractedUserIds`, any `.query(`) and make
      table/column names match the chosen naming strategy (fixes FEED-7). Remove the silent
      `catch → []` that hid the mismatch, or keep it but log loudly.

## Acceptance criteria

- Fresh DB from one migration; `synchronize:false`; app boots and seed runs.
- No mixed `timestamp`/`timestamptz`; no `any` on jsonb columns.
- `media` has dimension columns; the media response DTO can now expose them (wired in Phase 3).
- Every raw SQL query references correct, consistent table names and runs (no silent `[]`).
- Every index maps to a query in the codebase; every hot query has an index.

## Notes

- Because there's no real data, prefer clarity over cleverness in the schema. Model reposts,
  replies (self-referential to post/reply), mentions, hashtags explicitly.
- The `@VersionColumn` gives cheap optimistic concurrency for edits — use it in `updatePost`
  and `editMessage` instead of last-write-wins.
