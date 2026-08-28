import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import {
  Message,
  MessageType,
  MessageStatus,
} from '../entities/message.entity';
import { MessageReadReceipt } from '../entities/message-read-receipt.entity';
import { MessageReaction } from '../entities/message-reaction.entity';
import { Conversation } from '../entities/conversation.entity';
import { ConversationParticipant } from '../entities/conversation-participant.entity';
import { SendMessageDto } from '../dto/send-message.dto';
import { CloudinaryService } from '../../../common/cloudinary/cloudinary.service';
import { plainToInstance } from 'class-transformer';
import { MessageResponseDto } from '../dto/response-dtos/message-response.dto';
import { ReactionResponseDto } from '../dto/response-dtos/reaction-response.dto';
import type { Cursor, CursorPage } from '@echo/shared';
import { MessageMediaDto, NotificationType } from '@echo/shared';
import {
  applyCreatedAtCursor,
  buildCursorPage,
  decodeRequestCursor,
} from '../../../common/pagination/apply-cursor';
import { NotificationsService } from '../../notifications/services/notifications.service';

/** Maps Cloudinary's `format` (from the verified resource) to a MIME type for the closed,
 * allow-listed set of formats chat/post uploads accept. */
const FORMAT_TO_MIME_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mp3',
  wav: 'audio/wav',
  m4a: 'audio/m4a',
  ogg: 'audio/ogg',
};

export interface SendMessageResult {
  message: MessageResponseDto;
  /** Real per-recipient unread count, keyed by userId — no more hardcoded "1". */
  recipientUnreadCounts: Record<string, number>;
}

/** Postgres unique_violation error code. */
const UNIQUE_VIOLATION = '23505';

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(MessageReaction)
    private readonly reactionRepo: Repository<MessageReaction>,
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,
    @InjectRepository(ConversationParticipant)
    private readonly participantRepo: Repository<ConversationParticipant>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly dataSource: DataSource,
    private readonly notificationsService: NotificationsService,
  ) {}

  //TODO ==================== SEND MESSAGE ====================
  async sendMessage(
    conversationId: string,
    senderId: string,
    sendDto: SendMessageDto,
  ): Promise<SendMessageResult> {
    //* 0. Idempotent replay: a retried send with the same clientMessageId returns
    //*    the message that was already persisted instead of inserting a duplicate.
    if (sendDto.clientMessageId) {
      const existing = await this.messageRepo.findOne({
        where: { senderId, clientMessageId: sendDto.clientMessageId },
      });
      if (existing) {
        return this.buildSendMessageResult(conversationId, existing.id);
      }
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Verify conversation exists and user is participant
      const conversation = await this.conversationRepo.findOne({
        where: { id: conversationId },
        relations: ['participants', 'participants.user'],
      });

      if (!conversation) {
        throw new NotFoundException('Conversation not found');
      }

      const isParticipant = conversation.participants.some(
        (p) => p.userId === senderId && p.isActive,
      );

      if (!isParticipant) {
        throw new ForbiddenException('Not a participant of this conversation');
      }

      //* 2. Validate reply message if provided
      if (sendDto.replyToId) {
        const replyToMessage = await this.messageRepo.findOne({
          where: {
            id: sendDto.replyToId,
            conversation: { id: conversationId },
          },
        });

        if (!replyToMessage) {
          throw new BadRequestException(
            'Reply message not found in this conversation',
          );
        }
      }

      //* 3. Verify the uploaded media against Cloudinary — never trust client-supplied
      //*    url/width/height/mimeType (MEDIA-4). If verification fails, nothing is saved.
      let mediaInfo: MessageMediaDto | undefined;
      if (sendDto.media?.publicId) {
        const verified = await this.cloudinaryService.getResource(
          sendDto.media.publicId,
          `echo/chats/${senderId}`,
        );
        mediaInfo = {
          url: verified.url,
          publicId: verified.publicId,
          mimeType: verified.format
            ? (FORMAT_TO_MIME_TYPE[verified.format] ??
              'application/octet-stream')
            : 'application/octet-stream',
          width: verified.width,
          height: verified.height,
          duration: verified.duration,
          bytes: verified.bytes,
          format: verified.format,
        };
      }

      //* 4. Create and save message
      const message = this.messageRepo.create({
        content: sendDto.content,
        type: sendDto.type || MessageType.TEXT,
        conversation: { id: conversationId },
        conversationId: conversationId,
        sender: { id: senderId },
        senderId: senderId,
        replyTo: sendDto.replyToId ? { id: sendDto.replyToId } : undefined,
        replyToId: sendDto.replyToId,
        media: mediaInfo,
        status: MessageStatus.SENT,
        clientMessageId: sendDto.clientMessageId ?? null,
      });

      const savedMessage = await queryRunner.manager.save(Message, message);

      //* 5. Update conversation counters and timestamps
      await queryRunner.manager.increment(
        Conversation,
        { id: conversationId },
        'messageCount',
        1,
      );

      await queryRunner.manager.update(
        Conversation,
        { id: conversationId },
        {
          lastMessageAt: new Date(),
          lastMessageId: savedMessage.id,
        },
      );

      //* 6. Increment unread counts for all participants except sender
      await queryRunner.manager
        .createQueryBuilder()
        .update(ConversationParticipant)
        .set({ unreadCount: () => 'unreadCount + 1' })
        .where('conversationId = :conversationId', { conversationId })
        .andWhere('userId != :senderId', { senderId })
        .andWhere('isActive = true')
        .execute();

      //* 7. Read back the real per-recipient unread counts for the gateway to emit
      const recipients: { userId: string; unreadCount: number }[] =
        await queryRunner.manager
          .createQueryBuilder(ConversationParticipant, 'participant')
          .select([
            'participant.userId AS "userId"',
            'participant.unreadCount AS "unreadCount"',
          ])
          .where('participant.conversationId = :conversationId', {
            conversationId,
          })
          .andWhere('participant.userId != :senderId', { senderId })
          .andWhere('participant.isActive = true')
          .getRawMany();

      await queryRunner.commitTransaction();

      this.logger.log(
        `Message sent in conversation ${conversationId} by user ${senderId}`,
      );
      const fullMessage = await this.getMessageWithRelations(savedMessage.id);

      const recipientUnreadCounts: Record<string, number> = {};
      for (const r of recipients) {
        recipientUnreadCounts[r.userId] = Number(r.unreadCount);
      }

      //* 8. Notify recipients via the bell too — one read-tracking concept, not two
      //*    independently-drifting counters (see chat mark-as-read wiring).
      for (const r of recipients) {
        this.notificationsService
          .createNotification({
            type: NotificationType.MESSAGE,
            recipientId: r.userId,
            actorId: senderId,
            conversationId,
            messageId: savedMessage.id,
            metadata: { content: sendDto.content.slice(0, 140) },
          })
          .catch((error) => {
            this.logger.error(
              `Failed to create message notification for ${r.userId}: ${error instanceof Error ? error.message : String(error)}`,
            );
          });
      }

      return {
        message: plainToInstance(MessageResponseDto, fullMessage, {
          excludeExtraneousValues: true,
        }),
        recipientUnreadCounts,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      //* A concurrent retry with the same clientMessageId can race past the
      //* pre-check above and hit the unique index — treat that as success, not
      //* an error (DDIA idempotency).
      const errorCode =
        error instanceof Error && 'code' in error ? error.code : undefined;
      if (errorCode === UNIQUE_VIOLATION && sendDto.clientMessageId) {
        const existing = await this.messageRepo.findOne({
          where: { senderId, clientMessageId: sendDto.clientMessageId },
        });
        if (existing) {
          return this.buildSendMessageResult(conversationId, existing.id);
        }
      }
      this.logger.error(
        `Error sending message: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /** Builds a SendMessageResult for a message that already exists (idempotent replay path). */
  private async buildSendMessageResult(
    conversationId: string,
    messageId: string,
  ): Promise<SendMessageResult> {
    const fullMessage = await this.getMessageWithRelations(messageId);
    const participants = await this.participantRepo.find({
      where: { conversationId, isActive: true },
    });
    const recipientUnreadCounts: Record<string, number> = {};
    for (const p of participants) {
      recipientUnreadCounts[p.userId] = p.unreadCount;
    }
    return {
      message: plainToInstance(MessageResponseDto, fullMessage, {
        excludeExtraneousValues: true,
      }),
      recipientUnreadCounts,
    };
  }

  //TODO ==================== GET CONVERSATION MESSAGES ====================
  async getConversationMessages(
    conversationId: string,
    userId: string,
    cursor?: string,
    limit: number = 50,
  ): Promise<CursorPage<MessageResponseDto>> {
    try {
      //* 1. Verify user is participant
      const participant = await this.participantRepo.findOne({
        where: {
          conversation: { id: conversationId },
          user: { id: userId },
          isActive: true,
        },
      });

      if (!participant) {
        throw new ForbiddenException('Not a participant of this conversation');
      }
      const decodedCursor = decodeRequestCursor<Cursor>(cursor);

      //* 2. Build query with keyset pagination — replaces the previous skip/take +
      //*    ad hoc `before` timestamp filter (which drifted under concurrent sends).
      const queryBuilder = this.messageRepo
        .createQueryBuilder('message')
        .leftJoinAndSelect('message.sender', 'sender')
        .leftJoinAndSelect('message.replyTo', 'replyTo')
        .leftJoinAndSelect('replyTo.sender', 'replyToSender')
        .leftJoinAndSelect('message.reactions', 'reactions')
        .leftJoinAndSelect('reactions.user', 'reactionUser')
        .leftJoinAndSelect('message.readReceipts', 'readReceipts')
        .leftJoinAndSelect('readReceipts.user', 'readReceiptUser')
        .where('message.conversationId = :conversationId', { conversationId })
        .andWhere(
          '(message.deletedForUserId IS NULL OR message.deletedForUserId != :userId)',
          { userId },
        );

      applyCreatedAtCursor(queryBuilder, 'message', decodedCursor, limit);
      const messages = await queryBuilder.getMany();

      //* A GET must not silently mutate read state (that was the root cause of
      //* unreadCount flipping back after opening a conversation — see mark-as-read
      //* consolidation notes). Marking read is now an explicit client action via
      //* `mark_read` (socket) / `POST conversations/:id/read`, both of which go
      //* through the single receipt-based `markMessagesAsRead` below.
      const page = buildCursorPage(
        messages,
        limit,
        (message) =>
          plainToInstance(MessageResponseDto, message, {
            excludeExtraneousValues: true,
          }),
        (message) => ({
          createdAt: message.createdAt.toISOString(),
          id: message.id,
        }),
      );
      //* Messages come back newest-first (DESC keyset); reverse to chronological order.
      return { ...page, items: page.items.slice().reverse() };
    } catch (error) {
      this.logger.error(
        `Error getting conversation messages: ${error.message}`,
      );
      throw error;
    }
  }

  //TODO ==================== MARK MESSAGES AS READ ====================
  async markMessagesAsRead(
    conversationId: string,
    userId: string,
    messageIds: string[],
  ): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Create read receipts for unread messages — this is the only path in
      //*    the codebase that creates them, so unreadCount below (recomputed from
      //*    receipts, not just zeroed) stays trustworthy no matter which client
      //*    action triggered the call.
      //*
      //*    Idempotent by construction (ON CONFLICT DO NOTHING on the
      //*    (message, user) unique index) rather than check-then-insert: two
      //*    concurrent mark-read calls for the same message (e.g. the
      //*    auto-mark-on-live-arrival path racing the mark-on-fetch-history
      //*    path) must not throw a unique-violation and roll back the whole
      //*    transaction (DDIA idempotency).
      if (messageIds.length > 0) {
        await queryRunner.manager
          .createQueryBuilder()
          .insert()
          .into(MessageReadReceipt)
          .values(
            messageIds.map((messageId) => ({
              message: { id: messageId },
              messageId,
              user: { id: userId },
              userId,
              readAt: new Date(),
            })),
          )
          .orIgnore()
          .execute();
      }

      //* 2. Update participant unread count
      const unreadCount = await this.messageRepo
        .createQueryBuilder('message')
        .leftJoin(
          'message.readReceipts',
          'readReceipts',
          'readReceipts.userId = :userId',
          { userId },
        )
        .where('message.conversationId = :conversationId', { conversationId })
        .andWhere('readReceipts.id IS NULL') // Messages without read receipts
        .andWhere('message.senderId != :userId', { userId }) // Don't count own messages
        .andWhere(
          '(message.deletedForUserId IS NULL OR (message.deletedForUserId)::uuid != :userId)',
          { userId },
        )
        .getCount();

      await queryRunner.manager.update(
        ConversationParticipant,
        {
          conversation: { id: conversationId },
          user: { id: userId },
        },
        {
          unreadCount: unreadCount,
          lastReadAt: new Date(),
        },
      );

      await queryRunner.commitTransaction();

      this.logger.log(
        `Marked ${messageIds.length} messages as read for user ${userId}`,
      );
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error marking messages as read: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== DELETE MESSAGE ====================
  async deleteMessage(
    messageId: string,
    userId: string,
    forEveryone: boolean = false,
  ): Promise<{ conversationId: string }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Find message and verify ownership
      const message = await this.messageRepo.findOne({
        where: { id: messageId },
        relations: ['sender', 'conversation'],
      });

      if (!message) {
        throw new NotFoundException('Message not found');
      }

      if (message.senderId !== userId) {
        throw new ForbiddenException('You can only delete your own messages');
      }

      if (forEveryone) {
        //* Delete for everyone — a tombstone, not TypeORM's own soft-delete
        //* (`deletedAt`): the row stays in place with content/media stripped so
        //* every participant still sees it in the timeline as "This message was
        //* deleted", instead of it silently vanishing (and instead of being
        //* excluded from every future query the way `softDelete` would leave it).
        await queryRunner.manager.update(
          Message,
          { id: messageId },
          {
            content: '',
            media: null,
            deletedForEveryoneAt: new Date(),
          },
        );
      } else {
        //* Delete for me only (update deletedForUser fields)
        await queryRunner.manager.update(
          Message,
          { id: messageId },
          {
            deletedForUserId: userId,
            deletedForUserAt: new Date(),
          },
        );
      }

      await queryRunner.commitTransaction();

      this.logger.log(
        `Message ${messageId} deleted by user ${userId} (forEveryone: ${forEveryone})`,
      );

      return { conversationId: message.conversationId };
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(`Error deleting message: ${errorMessage}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== ADD REACTION ====================
  async addReaction(
    messageId: string,
    userId: string,
    emoji: string,
  ): Promise<ReactionResponseDto | null> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Verify message exists and user can access it
      const message = await this.messageRepo.findOne({
        where: { id: messageId },
        relations: ['conversation', 'conversation.participants'],
      });

      if (!message) {
        throw new NotFoundException('Message not found');
      }

      const isParticipant = message.conversation.participants.some(
        (p) => p.userId === userId && p.isActive,
      );

      if (!isParticipant) {
        throw new ForbiddenException('Not a participant of this conversation');
      }

      //* 2. Check for existing reaction
      const existingReaction = await this.reactionRepo.findOne({
        where: {
          message: { id: messageId },
          user: { id: userId },
          emoji: emoji,
        },
      });

      if (existingReaction) {
        //* Remove reaction if it exists (toggle behavior)
        await queryRunner.manager.remove(MessageReaction, existingReaction);
        await queryRunner.commitTransaction();
        return null;
      }

      //* 3. Create new reaction
      const reaction = this.reactionRepo.create({
        message: { id: messageId },
        messageId: messageId,
        user: { id: userId },
        userId: userId,
        emoji: emoji,
        reactedAt: new Date(),
      });

      const savedReaction = await queryRunner.manager.save(
        MessageReaction,
        reaction,
      );
      await queryRunner.commitTransaction();

      this.logger.log(
        `Reaction ${emoji} added to message ${messageId} by user ${userId}`,
      );
      return plainToInstance(ReactionResponseDto, savedReaction, {
        excludeExtraneousValues: true,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error adding reaction: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== EDIT MESSAGE ====================
  async editMessage(
    messageId: string,
    userId: string,
    newContent: string,
  ): Promise<MessageResponseDto | null> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Find message and verify ownership
      const message = await this.messageRepo.findOne({
        where: { id: messageId },
        relations: ['sender'],
      });

      if (!message) {
        throw new NotFoundException('Message not found');
      }

      if (message.senderId !== userId) {
        throw new ForbiddenException('You can only edit your own messages');
      }

      //* 2. Check if message is too old to edit (e.g., 15 minutes)
      const editTimeLimit = 15 * 60 * 1000;
      const messageAge = Date.now() - message.createdAt.getTime();

      if (messageAge > editTimeLimit) {
        throw new BadRequestException('Message is too old to edit');
      }
      //* 3. Update message content
      await queryRunner.manager.update(
        Message,
        { id: messageId },
        {
          content: newContent,
          metadata: {
            ...message.metadata,
            editedAt: new Date(),
            editHistory: [
              ...(message.metadata?.editHistory || []),
              {
                previousContent: message.content,
                editedAt: new Date(),
              },
            ],
          },
        },
      );

      await queryRunner.commitTransaction();

      this.logger.log(`Message ${messageId} edited by user ${userId}`);
      const fullMessage = await this.getMessageWithRelations(messageId);
      return plainToInstance(MessageResponseDto, fullMessage, {
        excludeExtraneousValues: true,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error editing message: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET MESSAGE REACTIONS ====================
  async getMessageReactions(messageId: string, userId: string) {
    try {
      //* 1.Verify user can access the message
      const message = await this.messageRepo.findOne({
        where: { id: messageId },
        relations: ['conversation', 'conversation.participants'],
      });

      if (!message) {
        throw new NotFoundException('Message not found');
      }

      const isParticipant = message.conversation.participants.some(
        (p) => p.userId === userId && p.isActive,
      );

      if (!isParticipant) {
        throw new ForbiddenException('Not a participant of this conversation');
      }

      const reactions = await this.reactionRepo.find({
        where: { message: { id: messageId } },
        relations: ['user'],
        order: { reactedAt: 'ASC' },
      });

      //* 2.Group reactions by emoji
      const groupedReactions = reactions.reduce((acc, reaction) => {
        if (!acc[reaction.emoji]) {
          acc[reaction.emoji] = [];
        }
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call
        acc[reaction.emoji]!.push(reaction.user);
        return acc;
      }, {});

      return {
        reactions: groupedReactions,
        totalReactions: reactions.length,
      };
    } catch (error) {
      this.logger.error(`Error getting message reactions: ${error.message}`);
      throw error;
    }
  }

  //? ==================== PRIVATE METHODS ====================

  async getMessageWithRelations(messageId: string): Promise<Message | null> {
    return this.messageRepo.findOne({
      where: { id: messageId },
      relations: [
        'sender',
        'replyTo',
        'replyTo.sender',
        'reactions',
        'reactions.user',
        'readReceipts',
        'readReceipts.user',
      ],
    });
  }
}
