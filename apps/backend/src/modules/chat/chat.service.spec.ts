import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ChatService } from './services/chat.service';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { User } from '../auth/entities/user.entity';
import {
  createDataSourceMock,
  createRepositoryMock,
} from '../../test/mocks/repository.mock';

describe('ChatService', () => {
  let service: ChatService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        {
          provide: getRepositoryToken(Conversation),
          useValue: createRepositoryMock(),
        },
        {
          provide: getRepositoryToken(ConversationParticipant),
          useValue: createRepositoryMock(),
        },
        { provide: getRepositoryToken(User), useValue: createRepositoryMock() },
        { provide: DataSource, useValue: createDataSourceMock() },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
