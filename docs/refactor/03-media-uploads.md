# Phase 3 — Media Uploads (Signed Direct-to-Cloudinary)

**Goal:** the browser uploads media **directly** to Cloudinary using a short-lived signature
from the backend. Bytes never stream through NestJS. The backend then **verifies** the asset
and stores authoritative metadata, including `width`/`height`, which the web uses to render
without layout shift. This is the fix for both the "double upload / server proxy" concern and
the "big media times out" concern.

**Principles:** _don't proxy what you can hand off_ (decoupling / back-pressure, DDIA
bounded resources); _the server is the authority on stored state_ (never trust client
metadata — Pragmatic "don't assume it, prove it").

**Fixes:** MEDIA-1, MEDIA-2, MEDIA-3, MEDIA-4, MEDIA-5, MEDIA-6, MEDIA-7, POST-2 (partly),
WS-5/FE-4 (removes byte-proxy path), and consumes the Phase 2 dimension columns.

---

## The flow (both posts and chat)

```
1. Client asks backend:  POST /uploads/sign   { kind: 'post'|'chat'|'avatar', contentType, bytes }
      backend validates type & size limits, returns a SIGNED, short-lived Cloudinary payload
      (timestamp, signature, api_key, folder, allowed formats, eager transforms, public_id prefix)

2. Client uploads the file DIRECTLY to Cloudinary using that signature (with real progress UI).
      Cloudinary returns { public_id, secure_url, width, height, bytes, format, resource_type, duration }

3. Client tells backend the upload happened:  the create/update/send request carries only
      { publicId }  (NOT url/width/height — those are not trusted from the client).

4. Backend VERIFIES: calls Cloudinary Admin API (resource by public_id) or validates the
      returned signature, confirms the asset exists in the expected folder, and reads the
      AUTHORITATIVE width/height/bytes/format/duration. It stores those. Client-sent
      dimensions are ignored.
```

Why verify (step 4): step 1's signature authorizes an upload, but the client could still lie
about the resulting URL/size. Reading metadata back from Cloudinary by `public_id` makes the
server the source of truth and closes MEDIA-4.

## Tasks — backend

- [x] **Signing endpoint** (`common/cloudinary` or a new `uploads` module):
      `POST /v1/uploads/sign` (auth required). Input validated by an `@echo/shared` zod schema
      (`kind`, `contentType`, `bytes`). Enforce allowed types & max size **here** (single
      chokepoint). Return the signed params + the `public_id` prefix/folder per `kind`.
- [x] **Verification helper** in `CloudinaryService`: `getResource(publicId, resourceType)` →
      returns authoritative `MediaMeta`. Confirm folder/ownership prefix.
- [x] **Rework `posts.service.createPost`/`updatePost`:** accept `media: { publicId }[]`
      instead of `Express.Multer.File[]`. For each, verify with Cloudinary, then persist a
      `media` row incl. `width/height/bytes/format/durationMs`. Keep the transaction +
      cleanup-on-failure pattern (delete verified-but-orphaned assets on rollback).
- [x] **Rework `message.service.sendMessage`:** drop the `file` param and the `FileInterceptor`
      controller path. Accept `media: { publicId }` in `SendMessageDto`; verify + store typed
      `MediaMeta`. **Remove** the trust in client-supplied `media` (MEDIA-4).
- [x] **Remove server-proxy code:** `cloudinary.uploadFile` byte-streaming for posts/chat is
      deleted (avatar keeps its server-proxied path — small, already does a face-crop transform,
      no benefit to converting it). Fixed the double-settle in `deleteFile` (MEDIA-6) incidentally.
      (MEDIA-5's dead `err` was inside the deleted `uploadFile` method — moot.)
- [x] **Response DTOs:** `MediaResponseDto` (posts) and message `MediaMeta` expose
      `width/height/durationMs/bytes/format/resourceType` from `@echo/shared`.
- [x] Replies/reposts media (`engagement.service.ts`) converted onto the same
      verify-via-`CloudinaryService.verifyMediaBatch` pattern (was only posts/chat in the
      original task list, but replies had the identical byte-proxy issue).

## Tasks — web

- [x] **Upload client util:** `signUpload()` → `uploadToCloudinary(file, signed, onProgress)`
      → returns `{ publicId }`. Real progress bar (the direct upload gives byte progress).
- [x] **Post composer (`MediaUpload.tsx`, `TweetComposer*`):** upload each file directly,
      collect `publicId`s, then submit the post with those ids (no multipart to NestJS).
- [x] **Chat (`MessageInput.tsx`, `useChat.ts`):** for a media message, upload directly first,
      then send the message (metadata-only). This removes the byte-proxy request that was
      timing out (WS-5). **FE-4's two-transport unification stays deferred to Phase 4** —
      this pass only gets both the HTTP and socket paths onto verified metadata-only media.
- [x] **Rendering (`MediaItem.tsx`, `MediaGrid.tsx`):** use backend `width`/`height` to set
      the aspect ratio / reserve space (no CLS; falls back to the old heuristic only when
      dimensions are missing). Real Cloudinary poster transform for video (fixes MEDIA-7).

**Scope note:** the core signed-upload rework and the non-destructive image editing MVP below
are both done. **Out of scope, still open:** the optional "apply permanently" flow, editing
reply media (only post media has the edit affordance/endpoint), and video editing (the editor
only offers itself for images — video transform chains are a different, larger surface area).

## Image editing (user-facing feature)

Users should be able to **edit images** — crop, rotate, straighten, and basic adjustments
(brightness/contrast/filter). The design keeps the **original preserved** and edits
**non-destructive**, which Cloudinary is built for (transformations are applied on delivery via
the URL; the source asset is untouched).

Two complementary entry points:

- [x] **Pre-upload crop/rotate** in the composer: `MediaEditor` (in
      `apps/web/src/components/post/media-edit/`, built on `react-easy-crop`) opens on a
      selected file's object URL from `Carousel.tsx`'s per-file "Edit" button. The resulting
      `EditSpec` rides along with the upload as `media[].editSpec` in the `POST /posts` body —
      no separate upload step or local re-encode; the original file still uploads as-is.
- [x] **Post-upload, non-destructive edits:** an **edit spec** (`EditSpec` in `@echo/shared`,
      crop/angle/brightness/contrast/filter — every field bounded or a closed enum) is stored
      as `Media.editSpec` (jsonb) alongside the original `publicId`. Delivery URLs are built
      from the spec by `buildMediaDeliveryUrl` (`apps/backend/src/common/cloudinary/media-url.util.ts`);
      re-editing just overwrites the spec. The original asset is never mutated — reversible via
      `editSpec: null`.
- [x] **Backend:** `PATCH /v1/posts/:postId/media/:mediaId` (`PatchMediaEditDto`, mirrors
      `editSpecSchema`) accepts only the allow-listed spec — no raw transformation string is
      ever accepted from the client. `MediaResponseDto` computes `mediaUrl`/`width`/`height`
      from the stored spec at read time (crop yields exact dimensions; angle/effects are a
      documented best-effort approximation on width/height, noted in code).
- [ ] **"Apply permanently" (optional):** not built — deferred, no blocker (original untouched
      either way).
- [x] **Web:** the edit affordance lives in `MediaViewer.tsx` (post-upload, owner-only) and
      `Carousel.tsx`/`TweetComposer.tsx` (pre-upload); saving re-renders `MediaGrid` from the
      server's new `mediaUrl`/dimensions via query invalidation.

MVP scope shipped: crop, rotate/straighten, brightness/contrast, and a 3-filter set
(sepia/grayscale/vignette), non-destructive, images only.

## Acceptance criteria

- No media bytes pass through NestJS for posts or chat (verify: the create/send requests are
  small JSON, not multipart).
- Uploading a large video succeeds with a visible progress bar and does not time out.
- `width`/`height` for every image/video come from the backend and are used by the web to lay
  out media with no layout shift.
- A crafted request with a fake `publicId`/URL is rejected (server verification fails).
- A user can crop/rotate/adjust their image; the original is preserved, the edit is reversible,
  and the grid re-renders from the updated backend dimensions. Arbitrary transformation strings
  from the client are rejected (allow-list only).

## Notes

- Keep a server-side max-size and type allow-list at the signing step — direct upload doesn't
  mean unbounded upload.
- Consider Cloudinary **eager**/named transformations for responsive variants; store the base
  asset, derive sizes via URL transforms on the web.
- Orphan cleanup: if a post/message create fails after the client uploaded, either (a) delete
  the verified asset in the failure path, or (b) run a periodic sweep of unreferenced assets
  (extend the existing `cleanup.task`). Prefer (a) for immediacy, (b) as backstop.
- **Future UI work (not yet scheduled):** add an explicit download button/action to rendered
  media — both post/reply media grids and chat attachments (`MessageBubble.tsx`'s
  image/video/audio/document renderers). Users should be able to save what was sent to them,
  not just view it. Raised during Phase 2 while reworking `Message.media`'s type; deferred
  since it's a standalone UI feature, not a schema change.
