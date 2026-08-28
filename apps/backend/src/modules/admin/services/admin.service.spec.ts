import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { UserRole } from '../../auth/entities/user.entity';

function makeQueryRunner() {
  return {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      update: jest.fn(),
      delete: jest.fn(),
      softDelete: jest.fn(),
      restore: jest.fn(),
    },
  };
}

function makeRepo(overrides: Record<string, unknown> = {}) {
  const queryRunner = makeQueryRunner();
  return {
    count: jest.fn(),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: {
      connection: { createQueryRunner: jest.fn(() => queryRunner) },
    },
    __queryRunner: queryRunner,
    ...overrides,
  };
}

describe('AdminService — guardrails (last admin / self-lockout)', () => {
  let userRepo: ReturnType<typeof makeRepo>;
  let service: AdminService;

  beforeEach(() => {
    userRepo = makeRepo();
    const postRepo = makeRepo();
    const cacheService = { get: jest.fn(), set: jest.fn() };
    const cloudinary = { deleteFile: jest.fn() };
    const mediaCleanupQueue = { add: jest.fn() };

    service = new AdminService(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userRepo as any,
      postRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      cloudinary as any,
      cacheService as any,
      mediaCleanupQueue as any,
    );
  });

  it('refuses to let an admin ban themselves', async () => {
    await expect(
      service.banUser('admin-1', 'admin-1', 'testing'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to let an admin demote themselves', async () => {
    await expect(
      service.updateUserRole('admin-1', 'user', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to demote the last remaining admin (even by another admin)', async () => {
    userRepo.findOne.mockResolvedValue({
      id: 'admin-2',
      role: UserRole.ADMIN,
    });
    userRepo.count.mockResolvedValue(1);

    await expect(
      service.updateUserRole('admin-2', 'user', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(userRepo.__queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('allows demoting an admin when other admins remain', async () => {
    userRepo.findOne.mockResolvedValue({
      id: 'admin-2',
      role: UserRole.ADMIN,
    });
    userRepo.count.mockResolvedValue(2);

    const result = await service.updateUserRole(
      'admin-2',
      'moderator',
      'admin-1',
    );
    expect(result.success).toBe(true);
    expect(userRepo.__queryRunner.manager.update).toHaveBeenCalled();
    expect(userRepo.__queryRunner.commitTransaction).toHaveBeenCalled();
  });
});
