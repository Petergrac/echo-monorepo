import { Test, TestingModule } from '@nestjs/testing';
import { ChatController } from './controllers/chat.controller';
import { ChatService } from './services/chat.service';
import { MessagesService } from './services/message.service';
import { ChatGateway } from './gateway/chat.gateway';
import { NotificationsService } from '../notifications/services/notifications.service';

describe('ChatController', () => {
  let controller: ChatController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        { provide: ChatService, useValue: {} },
        { provide: MessagesService, useValue: {} },
        { provide: ChatGateway, useValue: {} },
        { provide: NotificationsService, useValue: {} },
      ],
    }).compile();

    controller = module.get<ChatController>(ChatController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
