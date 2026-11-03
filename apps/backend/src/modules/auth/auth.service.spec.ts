import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { User } from './entities/user.entity';
import { EmailToken } from './entities/email-token.entity';
import { MailService } from '../../common/mailer/mail.service';
import { createRepositoryMock } from '../../test/mocks/repository.mock';

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: TokenService, useValue: {} },
        { provide: MailService, useValue: {} },
        { provide: getRepositoryToken(User), useValue: createRepositoryMock() },
        {
          provide: getRepositoryToken(EmailToken),
          useValue: createRepositoryMock(),
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
