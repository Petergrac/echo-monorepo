import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UsersService } from './users.service';
import { User } from '../auth/entities/user.entity';
import { CloudinaryService } from '../../common/cloudinary/cloudinary.service';
import { AuditLogService } from '../../common/services/audit.service';
import { CacheService } from '../../common/services/cache.service';
import { createRepositoryMock } from '../../test/mocks/repository.mock';

describe('UsersService', () => {
  let service: UsersService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: createRepositoryMock() },
        { provide: CloudinaryService, useValue: {} },
        { provide: AuditLogService, useValue: {} },
        { provide: CacheService, useValue: {} },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
