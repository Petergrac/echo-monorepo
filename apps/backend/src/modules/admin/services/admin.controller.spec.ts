import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';
import { AdminController } from '../controllers/admin.controller';
import { AdminService } from './admin.service';

describe('AdminController', () => {
  let controller: AdminController;
  let adminService: { hidePostAsAdmin: jest.Mock; hardPurgePost: jest.Mock };

  beforeEach(async () => {
    adminService = {
      hidePostAsAdmin: jest.fn().mockResolvedValue({ success: true }),
      hardPurgePost: jest.fn().mockResolvedValue({ success: true }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: AdminService, useValue: adminService },
        { provide: HealthCheckService, useValue: { check: jest.fn() } },
        { provide: TypeOrmHealthIndicator, useValue: { pingCheck: jest.fn() } },
      ],
    }).compile();

    controller = module.get<AdminController>(AdminController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('routes the soft-hide DELETE to hidePostAsAdmin, not a hard delete', async () => {
    const req = { user: { userId: 'admin-1' } } as never;
    await controller.hidePost(req, 'post-1', 'spam');
    expect(adminService.hidePostAsAdmin).toHaveBeenCalledWith(
      'post-1',
      'admin-1',
      'spam',
    );
  });

  it('routes the purge DELETE to the separate hardPurgePost method', async () => {
    const req = { user: { userId: 'admin-1' } } as never;
    await controller.purgePost(req, 'post-1', 'gdpr request');
    expect(adminService.hardPurgePost).toHaveBeenCalledWith(
      'post-1',
      'admin-1',
      'gdpr request',
    );
  });
});
