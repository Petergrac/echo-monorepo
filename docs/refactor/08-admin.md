# Phase 8 — Admin (Production-Grade)

**Goal:** a real admin surface — **backend hardened** and a **frontend built**. The admin
backend exists but has security bugs, over-fetching, a broken delete/restore path, and no RBAC
granularity; the admin **frontend does not exist at all**. This phase fixes the backend and
builds the UI on top of the BFF (Phase 6) and the audit trail (Phase 7).

**Principles:** never trust client input at a privileged boundary; least privilege (moderators
≠ admins); the server is the authority (middleware only gates UX). Production-grade means
validated, audited, rate-limited, and observable.

**Depends on:** Phase 6 (role-gated middleware + server fetch wrapper), Phase 7 (audit trail is
the admin activity view's data source).

**Fixes:** ADMIN-1..ADMIN-5 (see ERROR-CATALOG), admin offset→keyset + metrics N+1
(OPTIMIZATION-CATALOG).

---

## Backend hardening (yes, the admin backend changes)

- [x] **Kill the SQL-injection / arbitrary-column sort (ADMIN-1).** `@Query() filters` is an
      **interface** (unvalidated), and `sortBy` flows into
      `orderBy(\`user.${sortBy}\`, sortOrder)`. Replace with a **validated `AdminFilterDto`**
      (class-validator) and an **allow-list** of sortable columns per resource; reject anything
      else. Same for `sortOrder` (`ASC|DESC` enum) and `role`.
- [x] **RBAC granularity (ADMIN-4).** Today `AdminGuard` treats **moderators === admins** (ban,
      role-change, hard-delete all pass), **and** the JWT payload carries `role` but **not**
      `isModerator`, so the moderator branch is actually dead. Fix both: put the effective role
      in the JWT (a single `role: USER|MODERATOR|ADMIN`, or role+isModerator consistently), and
      split permissions — moderators may **hide/restore posts** and warn; only **admins** may ban,
      change roles, or hard-purge. Enforce with a `@Roles()`/permission decorator, not one
      all-or-nothing guard.
- [x] **Fix delete/restore correctness (ADMIN-3).** `deletePostAsAdmin` **hard-deletes**
      (`manager.delete`) while `restorePost` only `restore`s a **soft**-deleted row — so an
      admin-deleted post can never be restored. Make the default admin action a **soft
      moderation-hide** (restorable, audited); keep a **separate, explicit hard-purge** for
      admins only, and route the Cloudinary asset deletion through the media-cleanup queue.
- [x] **Stop over-fetching the user list (ADMIN-2).** `getAllUsers` does
      `leftJoinAndSelect('user.posts')` then paginates — it loads **every** post of every user
      just to render a user row, and the join distorts pagination. Drop the join; use counts /
      a lateral subquery. Move to **keyset** pagination (like the rest of the app).
- [x] **Metrics performance.** `getSystemMetrics` fires ~20 `count()` queries per dashboard load;
      `getDailyStats` runs 3 counts **per day** in a loop. Cache metrics in Redis (short TTL) and
      replace the daily loop with a **single `GROUP BY date`** query.
- [x] **Real health (ADMIN-5).** `getSystemHealth` returns `database: 'connected'` hardcoded —
      wire it to Terminus (the real health module) instead of lying.
- [x] **Admin response DTOs.** Endpoints return raw entities (users with joined posts, raw audit
      logs) — leak internal fields. Add admin-scoped DTOs; the audit viewer returns a typed
      `Paginated<AuditLogDto>`.
- [x] **Guardrails.** Prevent demoting/banning the **last admin** and admin self-lockout; keep
      "cannot ban an admin." Rate-limit admin mutations. All admin actions are now audited
      automatically (Phase 7) with the acting admin as actor.
- [x] *(Optional, production)* **Step-up auth for admin** (MFA) — **explicitly deferred per user
      decision** for this phase; not implemented. Revisit if/when true production hardening is
      scoped in.

## Frontend (the missing admin UI)

- [x] **Role-gated middleware (Phase 6 pattern).** Decode the role claim (`atob`) to gate
      `/admin/*` and hide the admin shell from non-admins — **UX only**, the backend guard is the
      authority (exactly the reference `platformRole`/role gate).
- [x] **`/admin` dashboard:** system metrics + daily charts (recharts is already a dep), rendered
      as a **Server Component** off the BFF wrapper.
- [x] **`/admin/users`:** searchable/filterable list, user detail, ban/unban, role change — with
      confirm dialogs and the backend guardrails surfaced. Lists server-rendered; actions are
      client islands.
- [x] **`/admin/posts`:** moderation queue, post detail, hide/restore, hard-purge (admin only).
- [x] **`/admin/audit`:** the audit-log viewer — filter by actor, action, resource, date,
      `severity`/`outcome`; this is the primary consumer of the Phase 7 audit trail and why we
      keep it queryable.
- [x] **Role-aware navigation:** moderators see only what they can do; admin-only actions are
      hidden and server-enforced. (The `admin/layout.tsx` nav itself is role-aware; the global
      left sidebar was **not** given a conditional "Admin" link in this pass — admins/moderators
      reach the surface by URL. Minor, easy follow-up.)

## Acceptance criteria

- No admin query interpolates client input into SQL; `sortBy` outside the allow-list is rejected.
- A moderator can hide/restore posts but **cannot** ban users, change roles, or hard-purge; an
  admin can; the last admin cannot be demoted/banned.
- An admin-deleted post can be restored (soft-hide default); hard-purge is a separate, audited,
  admin-only action.
- The dashboard and daily stats load from cached metrics / a single grouped query, not ~20 + 3×N
  counts.
- Every admin action appears in the audit viewer automatically, attributed to the acting admin,
  with outcome and duration.
- Non-admins are redirected by middleware and blocked by the backend guard (two layers).

## Notes

- The admin backend hardening is **backend work in a "web-heavy" part of the plan** — that's
  deliberate: the UI is only safe if the API under it is. Do the backend fixes first, then build
  the UI against the hardened endpoints.
- **MFA / step-up auth for admin is explicitly deferred**, per user decision recorded at the top
  of this phase doc. Not implemented; revisit only if true production hardening is scoped in.

## Implementation status (2026-08-28)

Backend:
- RBAC fixed end-to-end: `TokenService.createAccessToken` and `JwtStrategy` now carry/return
  `isModerator`; the old blanket `AdminGuard` (moderator === admin) is deleted and replaced by
  `AdminPermissionGuard` + `@RequireAdmin()`/`@RequireModerator()` per route (fails closed if a
  route has neither decorator).
- `AdminUserFilterDto`/`AdminPostFilterDto`/`AdminAuditFilterDto` (class-validator, `@IsIn`
  allow-lists) replace the old unvalidated `AdminFilters` interface; the three interpolation
  sinks in `admin.service.ts` are gone.
- `getAllUsers`/`getAllPosts`/`getAuditLogs` moved to keyset pagination (`CursorPage<T>`) using
  the existing `apply-cursor.ts` helpers; `getAllUsers` no longer joins `user.posts` (post
  counts are one batched grouped query).
- `deletePostAsAdmin` split into `hidePostAsAdmin` (soft, moderator+admin, restorable) and a new
  `hardPurgePost` (admin-only, hard-deletes in a transaction, then enqueues one
  `MediaCleanupQueue` job per asset instead of calling Cloudinary inline). New route
  `DELETE admin/posts/:id/purge`; new `AuditAction.POST_HIDDEN_BY_ADMIN` /
  `POST_PURGED_BY_ADMIN` and route-map entries.
- `AdminUserDto`/`AdminPostDto`/`AuditLogResponseDto` response DTOs added; `AuditLogDto` and the
  audit enums moved into `@echo/shared` (`packages/shared/src/contracts/audit.ts`) with the
  backend's `common/enums/audit.enums.ts` now re-exporting them, per CLAUDE.md §2.
- `getSystemMetrics`/`getDailyStats` cached via `CacheService` (60s TTL); `getDailyStats`
  rewritten from a per-day `Promise.all` loop into one `GROUP BY DATE(...)` query per metric.
- `getSystemHealth` now delegates to the real `HealthCheckService`/`TypeOrmHealthIndicator`
  (Terminus), no more hardcoded `database: 'connected'`.
- Guardrails added: an admin cannot ban or demote themselves; demoting/banning the last
  remaining admin is refused. Admin mutation routes (`ban`, `unban`, `role`, `purge`) carry
  `@Throttle()` limits matching the convention already used on auth/feed routes.

Frontend: `apps/web/src/app/(main)/admin/{layout,page}.tsx` plus `users/`, `posts/`, `audit/`
route folders (Server Component + prefetch + client-island mutation pattern, matching
`feed/page.tsx`'s convention), a recharts dashboard chart, and a `getRole`/`canAccessAdmin`
UX gate added to `proxy.ts` (mirrors the existing `isTokenExpired` decode-only pattern).

Verification actually run:
- `pnpm --filter @echo/shared build`, `pnpm --filter backend build`, `pnpm --filter web build`,
  and the root `pnpm build` (turbo, all 3 packages) all pass clean.
- `pnpm --filter backend lint`: 0 errors (125 pre-existing warnings, same shape as the rest of
  the codebase — `error.message` in untyped catch blocks etc. — none newly introduced).
- `pnpm --filter backend test`: the new/updated admin suite (`admin.service.spec.ts`,
  `admin.controller.spec.ts`, `admin-filter.dto.spec.ts`, `admin-permission.guard.spec.ts`) —
  19 tests, all passing, covering the allow-list rejections, the RBAC guard's admin/moderator
  split, the last-admin/self-lockout guardrails, and the soft-hide/hard-purge route split. The
  **pre-existing** backend suite has 12 unrelated failing spec files (thin DI-broken stubs
  predating this phase, e.g. `auth.service.spec.ts`) — not touched or caused by this phase.
- Root `pnpm lint`: **fails**, but only on `apps/web` — 6 pre-existing `react-hooks/set-state-in-effect`
  errors in `login/page.tsx`, `register/page.tsx`, `Carousel.tsx`, `ui/carousel.tsx`, and
  `use-mobile.ts`, none of which this phase touched. No lint errors in any new admin file.
- **Not verified**: no live `docker compose up` run in this session — moderator-vs-admin 403s,
  the restore-after-hide flow, the media-cleanup queue actually deleting a Cloudinary asset, and
  the dashboard serving a cached second response were all reasoned through the code rather than
  clicked through in a running stack. Same honesty caveat as Phase 5's status line.
