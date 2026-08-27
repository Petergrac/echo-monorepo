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

- [ ] **Kill the SQL-injection / arbitrary-column sort (ADMIN-1).** `@Query() filters` is an
      **interface** (unvalidated), and `sortBy` flows into
      `orderBy(\`user.${sortBy}\`, sortOrder)`. Replace with a **validated `AdminFilterDto`**
      (class-validator) and an **allow-list** of sortable columns per resource; reject anything
      else. Same for `sortOrder` (`ASC|DESC` enum) and `role`.
- [ ] **RBAC granularity (ADMIN-4).** Today `AdminGuard` treats **moderators === admins** (ban,
      role-change, hard-delete all pass), **and** the JWT payload carries `role` but **not**
      `isModerator`, so the moderator branch is actually dead. Fix both: put the effective role
      in the JWT (a single `role: USER|MODERATOR|ADMIN`, or role+isModerator consistently), and
      split permissions — moderators may **hide/restore posts** and warn; only **admins** may ban,
      change roles, or hard-purge. Enforce with a `@Roles()`/permission decorator, not one
      all-or-nothing guard.
- [ ] **Fix delete/restore correctness (ADMIN-3).** `deletePostAsAdmin` **hard-deletes**
      (`manager.delete`) while `restorePost` only `restore`s a **soft**-deleted row — so an
      admin-deleted post can never be restored. Make the default admin action a **soft
      moderation-hide** (restorable, audited); keep a **separate, explicit hard-purge** for
      admins only, and route the Cloudinary asset deletion through the media-cleanup queue.
- [ ] **Stop over-fetching the user list (ADMIN-2).** `getAllUsers` does
      `leftJoinAndSelect('user.posts')` then paginates — it loads **every** post of every user
      just to render a user row, and the join distorts pagination. Drop the join; use counts /
      a lateral subquery. Move to **keyset** pagination (like the rest of the app).
- [ ] **Metrics performance.** `getSystemMetrics` fires ~20 `count()` queries per dashboard load;
      `getDailyStats` runs 3 counts **per day** in a loop. Cache metrics in Redis (short TTL) and
      replace the daily loop with a **single `GROUP BY date`** query.
- [ ] **Real health (ADMIN-5).** `getSystemHealth` returns `database: 'connected'` hardcoded —
      wire it to Terminus (the real health module) instead of lying.
- [ ] **Admin response DTOs.** Endpoints return raw entities (users with joined posts, raw audit
      logs) — leak internal fields. Add admin-scoped DTOs; the audit viewer returns a typed
      `Paginated<AuditLogDto>`.
- [ ] **Guardrails.** Prevent demoting/banning the **last admin** and admin self-lockout; keep
      "cannot ban an admin." Rate-limit admin mutations. All admin actions are now audited
      automatically (Phase 7) with the acting admin as actor.
- [ ] *(Optional, production)* **Step-up auth for admin** (MFA) — the reference app gates admin
      behind an `MFA_REQUIRED` check. Scope in if we want true production hardening; otherwise
      note as deferred.

## Frontend (the missing admin UI)

- [ ] **Role-gated middleware (Phase 6 pattern).** Decode the role claim (`atob`) to gate
      `/admin/*` and hide the admin shell from non-admins — **UX only**, the backend guard is the
      authority (exactly the reference `platformRole`/role gate).
- [ ] **`/admin` dashboard:** system metrics + daily charts (recharts is already a dep), rendered
      as a **Server Component** off the BFF wrapper.
- [ ] **`/admin/users`:** searchable/filterable list, user detail, ban/unban, role change — with
      confirm dialogs and the backend guardrails surfaced. Lists server-rendered; actions are
      client islands.
- [ ] **`/admin/posts`:** moderation queue, post detail, hide/restore, hard-purge (admin only).
- [ ] **`/admin/audit`:** the audit-log viewer — filter by actor, action, resource, date,
      `severity`/`outcome`; this is the primary consumer of the Phase 7 audit trail and why we
      keep it queryable.
- [ ] **Role-aware navigation:** moderators see only what they can do; admin-only actions are
      hidden and server-enforced.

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
