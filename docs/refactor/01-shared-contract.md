# Phase 1 — Shared Contract (`@echo/shared`)

**Goal:** one authoritative definition of the API contract, consumed by backend and web.
Kill the hand-mirrored types in `apps/web/src/types/*` that have already drifted from the
backend DTOs.

**Principle:** _DRY — every piece of knowledge has a single authoritative representation_
(Pragmatic Programmer). The contract is knowledge; it lives in exactly one package.

**Fixes:** FE-2 (drifted mirror types), FE-1 (surfaces the react-query duplication),
POST-3 (single visibility enum), and prevents MEDIA-3 from ever recurring.

---

## What goes into `@echo/shared`

```
packages/shared/src/
├── enums.ts            # PostVisibility, MessageType, MessageStatus, NotificationType, UserRole, MediaResourceType
├── pagination.ts       # Cursor, Paginated<T>, PageMeta
├── upload.ts           # UploadSignature, UploadTarget, MediaMeta (url, publicId, width, height, duration, bytes, format, resourceType)
├── contracts/
│   ├── user.ts         # UserSummary, UserProfile
│   ├── post.ts         # PostDto, MediaDto (incl. width/height), CreatePost, UpdatePost
│   ├── chat.ts         # ConversationDto, MessageDto, SendMessage, socket event map
│   └── notification.ts
├── schemas/            # zod schemas mirroring the contracts (single validation source)
└── index.ts            # barrel export
```

Rules:
- **Types + zod together.** Where input needs validation (create post, send message, upload
  request), define a zod schema and derive the TS type from it (`z.infer`). One schema, used
  by the backend to validate and by the web to validate forms.
- **Enums are declared here**, then re-exported/imported by backend entities and web
  components. There must be exactly one `PostVisibility`, one `MessageType`, etc.
- The **socket event map** (client→server and server→client payloads) is typed here and used
  by both the gateway and the web socket client — so an added event or field can't silently
  desync (fixes the class of bug behind WS-4/FE-4).

## Tasks

- [ ] Scaffold `packages/shared` (tsup or plain tsc build; `main`/`types`/`exports` set;
      `"@echo/shared"` name). Add `zod` as its dependency.
- [ ] Move/define **enums** here. Replace duplicate enum declarations in backend entities and
      web with imports. (Backend entities keep their `@Column({ enum })` but reference the
      shared enum values.)
- [ ] Define **`MediaMeta`** with `width`, `height`, `duration?`, `bytes`, `format`,
      `resourceType`, `url`, `publicId` — the shape Cloudinary returns and the shape the web
      renders. This is the anchor for Phase 3.
- [ ] Define **`Paginated<T>`** and a **`Cursor`** type (keyset). All list endpoints will
      return this (Phase 5 makes them keyset).
- [ ] Define **post**, **chat**, **user**, **notification** contract types + zod schemas.
      Reconcile visibility to a single enum (fixes POST-3).
- [ ] **Backend:** make response DTOs implement/return the shared types; validate request DTOs
      against the shared zod schemas (either via a zod validation pipe or by keeping
      class-validator DTOs that structurally match — pick one and be consistent).
- [ ] **Web:** delete `apps/web/src/types/{post,chat,notification,user-type,reply,pagination-meta}.ts`
      that duplicate the contract; import from `@echo/shared`. Fix all resulting type errors
      (these errors are the drift being paid down).
- [ ] Remove **`react-query` v3** from web `package.json`; standardize on `@tanstack/react-query`
      (FE-1). Fix imports.

## Acceptance criteria

- `apps/web` has **no** hand-written type that mirrors a backend DTO; all such types come from
  `@echo/shared`.
- One definition each of `PostVisibility`, `MessageType`, `MessageStatus`, `NotificationType`.
- Adding a field to a contract type causes **both** apps to typecheck against it (proven by
  temporarily adding a field and seeing both sides need updating).
- Web builds with a single query library.

## Notes

- Keep `@echo/shared` **framework-free** — no Nest, no React, no TypeORM imports. Pure types +
  zod. That's what lets both sides depend on it without coupling (orthogonality).
- Backend entities are **not** moved into shared. Entities are persistence detail; the
  contract is the wire shape. They may differ (e.g. entity has `passwordHash`, DTO never does).
