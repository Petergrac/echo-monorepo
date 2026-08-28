import { SetMetadata } from '@nestjs/common';

export const ADMIN_ACTION_KEY = 'adminActionLevel';

export type AdminActionLevel = 'admin' | 'moderator';

/**
 * Per-route admin permission metadata, read by `AdminPermissionGuard`. Replaces the old
 * class-level `AdminGuard` blanket check (moderator === admin) with per-route enforcement
 * (CLAUDE.md §12 "least privilege at privileged boundaries"; ADMIN-4).
 *
 * - `@RequireModerator()` — route may be called by a moderator OR an admin.
 * - `@RequireAdmin()` — route may be called by an admin only.
 *
 * A route under `AdminPermissionGuard` with neither decorator is denied by default
 * (fail closed) — see `AdminPermissionGuard.canActivate`.
 */
export const RequireModerator = () =>
  SetMetadata(ADMIN_ACTION_KEY, 'moderator');

export const RequireAdmin = () => SetMetadata(ADMIN_ACTION_KEY, 'admin');
