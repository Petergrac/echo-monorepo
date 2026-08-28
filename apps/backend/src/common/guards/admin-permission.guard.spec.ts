import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminPermissionGuard } from './admin-permission.guard';
import { UserRole } from '@echo/shared';

function makeContext(user: unknown): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('AdminPermissionGuard — moderator != admin (ADMIN-4)', () => {
  it('denies a route with no @RequireAdmin/@RequireModerator metadata (fail closed)', () => {
    const reflector = {
      getAllAndOverride: () => undefined,
    } as unknown as Reflector;
    const guard = new AdminPermissionGuard(reflector);
    expect(() =>
      guard.canActivate(makeContext({ userId: 'u1', role: UserRole.ADMIN })),
    ).toThrow(ForbiddenException);
  });

  it('a moderator (non-admin) is rejected on an admin-only route', () => {
    const reflector = {
      getAllAndOverride: () => 'admin',
    } as unknown as Reflector;
    const guard = new AdminPermissionGuard(reflector);
    expect(() =>
      guard.canActivate(
        makeContext({ userId: 'u1', role: UserRole.USER, isModerator: true }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('a moderator is allowed on a moderator-level route', () => {
    const reflector = {
      getAllAndOverride: () => 'moderator',
    } as unknown as Reflector;
    const guard = new AdminPermissionGuard(reflector);
    expect(
      guard.canActivate(
        makeContext({ userId: 'u1', role: UserRole.USER, isModerator: true }),
      ),
    ).toBe(true);
  });

  it('an admin is allowed on both admin and moderator level routes', () => {
    const reflectorAdmin = {
      getAllAndOverride: () => 'admin',
    } as unknown as Reflector;
    const reflectorMod = {
      getAllAndOverride: () => 'moderator',
    } as unknown as Reflector;
    const user = { userId: 'u1', role: UserRole.ADMIN };
    expect(
      new AdminPermissionGuard(reflectorAdmin).canActivate(makeContext(user)),
    ).toBe(true);
    expect(
      new AdminPermissionGuard(reflectorMod).canActivate(makeContext(user)),
    ).toBe(true);
  });

  it('a plain user (no role, not moderator) is rejected on a moderator route', () => {
    const reflector = {
      getAllAndOverride: () => 'moderator',
    } as unknown as Reflector;
    const guard = new AdminPermissionGuard(reflector);
    expect(() =>
      guard.canActivate(makeContext({ userId: 'u1', role: UserRole.USER })),
    ).toThrow(ForbiddenException);
  });
});
