# Phase 9 — Cleanup, Correctness & Hardening

**Goal:** pay down the remaining hygiene, security, config, and dependency debt so no broken
windows remain, then lock quality in with lint/typecheck/tests. This is intentionally the
**last** phase — after monorepo, contract, DB, media, real-time, feed, BFF, performance, and
admin work.

**Principles:** _No Broken Windows_; _fail fast_; _don't program by coincidence_. Every rule
in `CLAUDE.md` is enforced by the end of this phase.

**Fixes:** CFG-1, CFG-2, CFG-5, CFG-6, MEDIA-5, MEDIA-6, NOTIF-1, FE-1 (verify), DB-2 (verify),
HY-1, HY-2, HY-3, HY-4, plus a security sweep.

---

## Config

- [ ] **CORS from env (CFG-1, CFG-2).** HTTP and WS CORS both read one env-driven allow-list.
      Remove the hardcoded `10.40.28.54` and the empty-string/`SENTRY_DNS` origin. Fix the
      Sentry env var name (`SENTRY_DSN`) and how it's consumed.
- [ ] **Module wiring (CFG-5).** Ensure `NotificationsModule` is imported where used (or
      properly exported/`forFeature`) — no reliance on accidental transitive availability.
- [ ] **Truthful comments (CFG-6).** Fix the Arcjet window/max comment; delete decorative
      `//TODO====` banners (HY-3) or replace with real doc comments.

## Correctness stragglers

- [ ] **`deleteNotification` (NOTIF-1).** It looks up `findOne({ where: { recipientId: userId } })`
      — any of the user's notifications — instead of by `notificationId`, then soft-deletes by
      `notificationId`. Fix to fetch by id and verify ownership.
- [ ] **`cloudinary.service` (MEDIA-5, MEDIA-6).** Remove the dead `err` construction; fix the
      `deleteFile` double-settle (return after resolving `'already deleted'`).
- [ ] Sweep for other "find one of the user's rows then act on a different id" patterns.

## Dead code & hygiene

- [ ] **Loggers not `console` (HY-4).** Replace every `console.log/error` with the Nest
      `Logger` (backend) or remove (web). No silent `catch {}` — log or rethrow with reason.
- [ ] **Misplaced specs (HY-1).** Move `admin.*.spec.ts` next to their targets.
- [ ] **Typos/names (HY-2).** Rename `heathcare.service.ts` → `health.service.ts`; rename the
      health controller/service away from "healthcare" (it's app health, not medical).
- [ ] **Untyped JSON (DB-2).** Confirm no `any` remains on jsonb columns after Phase 2.
- [ ] **Dependency hygiene.** Confirm `react-query` v3 (FE-1) and `next-auth` (FE-6) are gone.
      Remove any other unused deps (`depcheck`). No two libraries doing the same job.
- [ ] **Dead/duplicate stores/hooks.** Web has several stores (`useStore`, `universalStore`,
      `chat-store`, `websocket-store`) and overlapping websocket hooks — audit for duplication
      and consolidate (orthogonality). After Phase 6 drop any store that held the access token
      in client JS.

## Security sweep

- [ ] **Trust boundaries.** The server never trusts client-supplied ownership, URLs, or media
      dimensions (Phase 3 verification in place). `SendMessageDto.media` no longer accepts an
      arbitrary url/publicId without verification.
- [ ] **Authz on every mutation.** Every post/message/conversation mutation re-checks ownership
      /participation server-side (not just client-side gating).
- [ ] **Tokens server-bound (Phase 6).** No auth token is readable from client JS; no token in a
      BFF response body; the WebSocket handshake uses a **short-lived one-time ticket** (Phase 4),
      not a client-held JWT.
- [ ] **Secrets & headers.** No secrets or internal hosts in source. Helmet + cookie flags
      (HttpOnly, Secure, SameSite) reviewed. Rate limits present on new endpoints
      (`/uploads/sign`, the WS ticket endpoint, and the BFF auth/refresh handlers).
- [ ] Run the repo's `security-review` on the final diff.

## Quality gates

- [ ] **Lint/typecheck clean** across the monorepo (`pnpm lint`, `pnpm typecheck`) with the
      shared config — no per-file `eslint-disable` bandaids left over (several exist today).
- [ ] **Tests.** Restore/param the existing Jest specs to the new schema/flows; add unit tests
      for: signed-upload verification, keyset pagination, message idempotency, presence across
      "instances" (mock Redis), post partial-media edit, single-flight token refresh, the WS
      ticket handshake, and the notification fan-out **query-count bound**.
- [ ] **CI-ready scripts.** `pnpm build && pnpm lint && pnpm test` is the single gate a change
      must pass.

## Acceptance criteria

- `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass from the root.
- Grep finds no `console.log`, no `any` on jsonb, no hardcoded hosts/IPs, no `react-query` v3,
  no `next-auth`, no `origin:'*'` with credentials, no client-held auth token.
- `security-review` surfaces no High findings on the final diff.
- Every item in `ERROR-CATALOG.md` and `OPTIMIZATION-CATALOG.md` is either fixed (checked off in
  its phase) or explicitly deferred with a reason.

## Notes

- This phase is where the "No Broken Windows" rule is cashed in: if something small is wrong
  and easy to fix, fix it now rather than leaving it for a mythical later.
- Keep commits scoped (one concern each) so the final review is legible.
