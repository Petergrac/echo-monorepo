# Phase 2 — Database Rewrite

**Goal:** a clean, explicit PostgreSQL schema (TypeORM) with one naming strategy, intentional
indexes, correct column types, and the columns Phase 3 needs (media dimensions). **No data
migration** — drop and recreate.

**Principles (DDIA):** _maintainability_ (explicit schema, one naming strategy, typed
columns), _reliability_ (transactions/constraints protect invariants), _scalability_ (indexes
match query patterns; counters designed for concurrent writes).

**Fixes:** CFG-3, CFG-4, MEDIA-2, DB-1, DB-2, DB-3, DB-4, FEED-7 (naming), POST-3 (enum).

---

## Decisions

- **Keep TypeORM + Postgres.** Redesign entities; don't switch ORM.
- **`synchronize: true`, no migration files — explicit project owner override.** The 10 old
  migration files under `apps/backend/database/*-migrations.ts` (and their `dataSource.ts`)
  are **deleted**, not replaced. No `InitialSchema` migration is generated; none should be
  going forward. This supersedes the general "explicit schema via versioned migrations"
  convention — see [CLAUDE.md §6.3](../../CLAUDE.md). Schema changes ship purely by editing
  entities; TypeORM syncs the live schema on boot.
- **One naming strategy.** `typeorm-naming-strategy`'s `SnakeNamingStrategy` (already a
  dependency), applied to the runtime `TypeOrmModule` connection **and** the seed script's
  `DataSource` — previously the two disagreed (this was the actual root cause of FEED-7 and
  the migration history's back-and-forth). Raw SQL in `feed.service` updated to match.

## Schema changes

- [x] **`CoreEntity`:** keep uuid PK, `createdAt/updatedAt/deletedAt` as `timestamptz`, and
      `@VersionColumn` (already in place). Made **all** other datetime columns `timestamptz`
      (fixes DB-1: `message.deletedForUserAt`, plus `EmailToken`/`RefreshToken`/
      `Conversation`/`ConversationParticipant`/`MessageReaction`/`MessageReadReceipt`/
      `Hashtag`/`User.bannedAt`).
- [x] **`media` table:** added `width`, `height`, `durationMs`, `bytes`, `format` (all nullable
      `int`/`varchar`). Added index on `(postId)` and `(replyId)`. `resourceType` **stays a
      plain string**, not the `MediaResourceType` enum — deliberate deviation: Cloudinary's
      real `resource_type` values (`raw`/`auto`, etc.) are broader than that enum, and
      `posts.service.ts`/`engagement.service.ts` already write the raw Cloudinary value into
      it in ~5 places. Narrowing it is Phase 3 (media uploads) work, once that phase owns
      Cloudinary verification. (Enables MEDIA-2/3.)
- [x] **Typed JSON:** replaced loose `any`/`Record<any,any>` jsonb fields with real interfaces
      next to their entity (`message.metadata`, `user.adminMetadata`, `conversation.metadata`,
      `conversation_participant.preferences`, `notification.metadata`). Note: fields with no
      fixed shape in use yet stayed `Record<string, any>` rather than `Record<string, unknown>`
      — TypeORM's `QueryDeepPartialEntity` can't structurally match an index-signature
      `unknown` value through `manager.update()`/`save()` on entities several relations deep
      (fixes DB-2).
- [x] **Message media:** `Message.media` is now a real interface (`MessageMediaDto` in
      `@echo/shared`), **not** `MediaMeta`. Deliberate deviation from the original plan: chat
      attachments include audio/PDF/doc uploads that `MediaMeta`'s `resourceType` enum
      (image/video/gif only, scoped to post/reply media) can't represent. `MessageMediaDto`
      carries a real `mimeType: string` instead, preserving `MessageBubble.tsx`'s existing
      image/video/audio/document rendering.
- [x] **Visibility enum:** already single-sourced from `@echo/shared` at the entity level
      (fixes POST-3).
- [x] **Indexes — audited against real queries:**
      - Posts: `(authorId, visibility, createdAt)` (pre-existing), added `(visibility, createdAt)`
        and `(createdAt, id)`.
      - Messages: added `(conversationId, createdAt, id)`; `(senderId, createdAt)` pre-existing.
      - Follows: unique `(followerId, followingId)` pre-existing; added standalone
        `(followingId)` for follower lookups.
      - Likes/Bookmarks: unique `(postId, userId)` pre-existing. Reposts: added unique
        `(userId, originalPostId)` — matches the existing toggle logic in
        `engagement.service.ts`'s `createRepost` (soft-delete/restore on the same row).
      - `RefreshToken.tokenId`: added an index — it's the refresh lookup key in
        `token.service.ts`.
- [x] **Counters:** left as denormalized columns on `post`/`conversation`; no behavior change
      in this phase (write-amplification path is Phase 5/7 scope).
- [x] **Foreign keys & cascades:** removed the no-op `onDelete` on `@OneToMany` inverse-side
      relations across `Post` (TypeORM only honors it on the owning `@ManyToOne` side). Added
      explicit `onDelete: 'SET NULL'` on nullable `ManyToOne`s that previously had none
      (`Message.replyTo`, `Conversation.createdBy`). `Conversation.lastMessageId` is now a real
      `ManyToOne → Message` relation (`SET NULL`) instead of an unlinked string column.
      `PostHashtag` no longer double-declares a primary key (`CoreEntity`'s uuid PK plus
      composite `@PrimaryColumn`s on `postId`/`hashtagId`) — it's now uuid-PK + unique
      composite index, matching how `Like`/`Bookmark` do it.
- [x] **`dataSource.ts` + scripts:** deleted — no longer applicable, see Decisions above.
      Runtime `TypeOrmModule` connection and the seed script's `DataSource` both now use
      `SnakeNamingStrategy` (fixes CFG-3/CFG-4 by removing the two-connections-disagree bug
      entirely, rather than patching its glob paths).

## Tasks

- [x] Redesign entities per the above; import enums/JSON types from `@echo/shared`.
- [x] Delete the 10 old migration files and `dataSource.ts`; no replacement migration is
      generated (see Decisions).
- [x] Update `scripts/seed-database.ts` for the new schema: `SnakeNamingStrategy`, all
      entities registered (so `clearDatabase()` covers chat/notification tables too), `Media`
      seeding populates the new dimension columns.
- [x] Fixed the raw SQL in `feed.service.getFrequentlyInteractedUserIds` and the raw fragment
      in `getDiscoverFeed` to snake_case identifiers (fixes FEED-7); replaced their
      `console.error` with the injected Nest `Logger`. The catch→`[]` fallback behavior itself
      is unchanged (kept per the doc's "or keep it but log loudly" option).

## Acceptance criteria

- `synchronize: true`; app boots against a clean database with no manual schema step; seed
  runs. **Verified**: dropped/recreated `echodb` locally, ran `pnpm seed` end-to-end (20 users,
  100 posts, follows, hashtags, media, likes/bookmarks/reposts/replies, all clean), then built
  and booted the real compiled server (`node dist/main.js`) against that seeded DB — routes
  mapped, `/health` reports `database: up`, and a sampled endpoint round-trips through TypeORM
  and returns the expected `401` (auth-gated) rather than a 500.
- No mixed `timestamp`/`timestamptz`; no bare `any` on jsonb columns (two deliberate,
  documented `Record<string, any>` exceptions for TypeORM's `QueryDeepPartialEntity` ergonomics
  on genuinely-unused fields).
- `media` has dimension columns; the media response DTO can now expose them (wired in Phase 3).
- The raw SQL in `feed.service` references correct, consistent (snake_case) identifiers.
- Every index maps to a query in the codebase; every hot query has an index.

## Notes

- Because there's no real data, prefer clarity over cleverness in the schema. Model reposts,
  replies (self-referential to post/reply), mentions, hashtags explicitly.
- The `@VersionColumn` gives cheap optimistic concurrency for edits — use it in `updatePost`
  and `editMessage` instead of last-write-wins.

## Bugs found during verification (not in the original catalog)

Boot/seed verification surfaced three real, previously-undetected bugs — undetectable by
typecheck/lint alone, since none of them are type errors:

- **`typeorm-naming-strategy`'s `columnName()` returns an explicit `name:` verbatim,
  un-snake-cased**, while a plain shadow `@Column()` of the same logical field gets
  snake-cased. Any entity that paired `@JoinColumn({ name: 'xId' })` with a separate plain
  `@Column() xId: string` (9 occurrences across `Follow`, `Post`, `Media`, `PostHashtag`,
  `Conversation`, `NotificationPreferences`) silently got **two physical columns** for one
  logical FK — the relation wrote to the literal camelCase one, the plain column (the snake_case
  one the rest of the app actually reads) stayed `NULL` forever. Fixed by dropping the explicit
  `name:` from every `@JoinColumn` so both sides derive the same snake_case name. This was
  invisible under the old `synchronize: true` (dev) / migrations (versioned) split because
  nothing had exercised `synchronize` against these entities end-to-end before.
- **`packages/shared` was pure ESM** (`"type": "module"`) while `apps/backend` runs CJS
  ts-node — `require()`-ing anything that imports `@echo/shared` crashed outright
  (`ERR_REQUIRE_ESM`). Fixed by making it `"type": "commonjs"` (it has no ESM-specific
  feature — framework-free types + zod) and dropping the `.js` extensions from its internal
  relative imports/exports (CJS TS convention).
- **`packages/shared` had no build step** — `main`/`types` pointed straight at unbuilt `.ts`.
  `ts-node`-based tooling (the seed script) tolerated this via its require hooks, but Nest's
  actual dev/build/prod paths (`nest start`, `nest start --watch`, `node dist/main.js`) all
  compile to plain `dist/*.js` and resolve `@echo/shared` through normal Node/npm resolution —
  which found only raw TypeScript and failed. **The backend could not boot at all**,
  independent of anything in this phase. Fixed by adding `packages/shared/tsconfig.build.json`
  (plain `tsc`, CommonJS output) and a `build` script; `main`/`types` now point at `./dist`.
  Turborepo's `dependsOn: ["^build"]` already builds it first automatically.
