import { Module } from '@nestjs/common';
import { ChatService } from './services/chat.service';
import { ChatController } from './controllers/chat.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Message } from './entities/message.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { MessageReadReceipt } from './entities/message-read-receipt.entity';
import { User } from '../auth/entities/user.entity';
import { CloudinaryModule } from '../../common/cloudinary/cloudinary.module';
import { MessagesService } from './services/message.service';
import { ChatGateway } from './gateway/chat.gateway';
import { JwtService } from '@nestjs/jwt';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Conversation,
      ConversationParticipant,
      Message,
      MessageReaction,
      MessageReadReceipt,
      User,
    ]),
    CloudinaryModule,
    NotificationsModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, MessagesService, ChatGateway, JwtService],
})
export class ChatModule {}
