import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SearchService } from './search.service';
import { Post } from '../posts/entities/post.entity';
import { Hashtag } from '../posts/entities/hashtag.entity';
import { User } from '../auth/entities/user.entity';
import { Follow } from '../users/follow/entities/follow.entity';
import { createRepositoryMock } from '../../test/mocks/repository.mock';

describe('SearchService', () => {
  let service: SearchService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: getRepositoryToken(User), useValue: createRepositoryMock() },
        { provide: getRepositoryToken(Post), useValue: createRepositoryMock() },
        {
          provide: getRepositoryToken(Hashtag),
          useValue: createRepositoryMock(),
        },
        {
          provide: getRepositoryToken(Follow),
          useValue: createRepositoryMock(),
        },
      ],
    }).compile();

    service = module.get<SearchService>(SearchService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
