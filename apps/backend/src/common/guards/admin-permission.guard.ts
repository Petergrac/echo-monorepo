import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@echo/shared';
import {
  ADMIN_ACTION_KEY,
  AdminActionLevel,
} from '../decorators/admin-action.decorator';

interface RequestUser {
  userId: string;
  role: UserRole;
  isModerator?: boolean;
}

/**
 * Sibling to `RoleGuard` (that one only checks `user.role`), built for the admin surface's
 * two-tier permission model: `role` (USER|ADMIN) plus a separate `isModerator` boolean
 * (CLAUDE.md decision — no `MODERATOR` value added to the shared enum). Reads the
 * `@RequireAdmin()`/`@RequireModerator()` metadata set by admin-action.decorator.ts.
 *
 * Fails closed: a route with neither decorator under this guard is rejected, so a new
 * admin route can never accidentally ship without an explicit permission level.
 */
@Injectable()
export class AdminPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const level = this.reflector.getAllAndOverride<
      AdminActionLevel | undefined
    >(ADMIN_ACTION_KEY, [context.getHandler(), context.getClass()]);

    const request = context.switchToHttp().getRequest<{ user?: RequestUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    const isAdmin = user.role === UserRole.ADMIN;
    const isModerator = isAdmin || user.isModerator === true;

    if (level === 'admin') {
      if (!isAdmin) {
        throw new ForbiddenException('Admin privileges required');
      }
      return true;
    }

    if (level === 'moderator') {
      if (!isModerator) {
        throw new ForbiddenException('Moderator privileges required');
      }
      return true;
    }

    //* No explicit level declared — fail closed rather than defaulting to permissive.
    throw new ForbiddenException('Admin privileges required');
  }
}
