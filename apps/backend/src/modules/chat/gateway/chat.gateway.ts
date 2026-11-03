import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { ChatService } from '../services/chat.service';
import { MessagesService } from '../services/message.service';
import { SendMessageDto } from '../dto/send-message.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from '../../auth/entities/user.entity';
import { Repository } from 'typeorm';
import { JoinConversationDto } from '../dto/join-conversation.dto';
import { getCorsOrigins } from '../../../common/config/cors-origins';
import { RedisService } from '../../../common/redis/redis.service';
import { PresenceService } from '../../../common/redis/presence.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import type { SendMessageAck, MessageDto } from '@echo/shared';

const MAX_SOCKET_LIFETIME_MS = 30 * 60 * 1000;

interface SocketUser {
  userId: string;
  username: string;
}

interface AuthenticatedSocket extends Socket {
  user: SocketUser;
}

@UsePipes(
  new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
    transformOptions: { enableImplicitConversion: true },
  }),
)
@WebSocketGateway({
  cors: {
    origin: getCorsOrigins(),
    credentials: true,
  },
  namespace: '/chat',
})
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly lifetimeTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly chatService: ChatService,
    private readonly messagesService: MessagesService,
    private readonly redisService: RedisService,
    private readonly presenceService: PresenceService,
    private readonly notificationsService: NotificationsService,

    //*Repositories
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  //TODO ==================== HANDSHAKE AUTH MIDDLEWARE ====================
  /**
   * Runs during the handshake itself, before the client's `connect` event fires —
   * unlike `handleConnection` (which runs after the client already sees `connect`),
   * this guarantees `socket.user` is set before any client-emitted event can
   * possibly arrive. Without this, a client that emits immediately after
   * `connect` can race ahead of an async `handleConnection` body.
   */
  afterInit(server: Server) {
    server.use((socket: AuthenticatedSocket, next) => {
      void (async () => {
        try {
          const userId = await this.consumeTicket(socket);
          if (!userId) {
            next(new Error('Unauthorized'));
            return;
          }
          const user = await this.userRepo.findOne({ where: { id: userId } });
          if (!user) {
            next(new Error('Unauthorized'));
            return;
          }
          const socketUser: SocketUser = { userId, username: user.username };
          socket.data.user = socketUser;
          socket.user = socketUser;
          next();
        } catch (error) {
          this.logger.error(`WebSocket handshake failed: ${error.message}`);
          next(new Error('Unauthorized'));
        }
      })();
    });
  }

  //TODO ==================== HANDLE CONNECTION ====================
  async handleConnection(socket: AuthenticatedSocket) {
    try {
      //* socket.user is already set by the handshake middleware above.

      //* 1.Store presence in Redis (coherent across instances)
      await this.presenceService.addSocket(socket.user.userId, socket.id);

      //* 2.Join user to their personal room for direct notifications
      socket.join(`user:${socket.user.userId}`);

      //* 3.Cap the connection's lifetime so a revoked user can't hold a socket forever
      const lifetimeTimer = setTimeout(() => {
        socket.disconnect();
      }, MAX_SOCKET_LIFETIME_MS);
      lifetimeTimer.unref?.();
      this.lifetimeTimers.set(socket.id, lifetimeTimer);

      this.logger.log(
        `User ${socket.user.username} connected with socket ${socket.id} 👏👏`,
      );

      //* 4.Notify user of successful connection
      socket.emit('connected', {
        message: 'Connected to chat',
        userId: socket.user.userId,
      });
    } catch (error) {
      this.logger.error(`WebSocket connection failed: ${error.message}`);
      socket.disconnect();
    }
  }

  //TODO ==================== HANDLE DISCONNECTION ====================
  async handleDisconnect(socket: AuthenticatedSocket) {
    const timer = this.lifetimeTimers.get(socket.id);
    if (timer) {
      clearTimeout(timer);
      this.lifetimeTimers.delete(socket.id);
    }
    if (socket.user) {
      await this.presenceService.removeSocket(socket.user.userId, socket.id);
      this.logger.log(`User ${socket.user.userId} disconnected`);
    }
  }

  //TODO ==================== JOIN CONVERSATION ====================
  @SubscribeMessage('join_conversation')
  async handleJoinConversation(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: JoinConversationDto,
  ) {
    try {
      //* 1.Verify user is participant of conversation
      await this.chatService.getConversation(
        data.conversationId,
        socket.user.userId,
      );

      //* 2.Join conversation room
      socket.join(`conversation:${data.conversationId}`);

      this.logger.log(
        `User ${socket.user.userId} joined conversation ${data.conversationId}`,
      );
      //* 3.Inform user after successfully joining the conversation
      socket.emit('joined_conversation', {
        conversationId: data.conversationId,
      });
    } catch (error) {
      this.logger.error(`Error joining conversation: ${error.message}`);
      socket.emit('error', { message: 'Failed to join conversation' });
    }
  }

  //TODO ==================== LEAVE CONVERSATION ====================
  @SubscribeMessage('leave_conversation')
  handleLeaveConversation(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    socket.leave(`conversation:${data.conversationId}`);
    this.logger.log(
      `User ${socket.user.userId} left conversation ${data.conversationId}`,
    );
  }

  //TODO ==================== SEND MESSAGE ====================
  @SubscribeMessage('send_message')
  async handleSendMessage(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string; message: SendMessageDto },
  ): Promise<SendMessageAck> {
    try {
      //* 1.Save message to database (idempotent on clientMessageId)
      const { message, recipientUnreadCounts } =
        await this.messagesService.sendMessage(
          data.conversationId,
          socket.user.userId,
          data.message,
        );

      //* 2-4. Broadcast to the room + notify participants not currently viewing it —
      //*      shared with the HTTP send path (POST conversations/:id/messages) so
      //*      media sends (which go over HTTP, see MEDIA-4) also reach other clients live.
      await this.broadcastNewMessage(
        data.conversationId,
        socket.user.userId,
        message,
        recipientUnreadCounts,
      );

      this.logger.log(
        `Message sent in conversation ${data.conversationId} by user ${socket.user.userId}`,
      );

      return {
        id: message.id,
        clientMessageId: data.message.clientMessageId,
        status: message.status,
        createdAt: message.createdAt,
      };
    } catch (error) {
      this.logger.error(`Error sending message: ${error.message}`);
      return { error: 'Failed to send message' };
    }
  }

  /**
   * Broadcasts a persisted message to its conversation room and notifies
   * participants who aren't currently in it — the one place this happens,
   * called by both the socket `send_message` handler and the HTTP fallback
   * (`ChatController.sendMessage`), so neither path leaves the other's
   * participants without a live update.
   */
  async broadcastNewMessage(
    conversationId: string,
    senderId: string,
    message: MessageDto,
    recipientUnreadCounts: Record<string, number>,
  ): Promise<void> {
    const conversation = await this.chatService.getConversation(
      conversationId,
      senderId,
    );
    const participantIds = conversation.participants
      .filter((p) => p.isActive && p.userId !== senderId)
      .map((p) => p.userId);

    this.server.to(`conversation:${conversationId}`).emit('new_message', {
      conversationId,
      message,
    });

    for (const participantId of participantIds) {
      const isInRoom = await this.isUserInConversationRoom(
        participantId,
        conversationId,
      );
      if (!isInRoom) {
        this.server.to(`user:${participantId}`).emit('message_notification', {
          conversationId,
          message,
          unreadCount: recipientUnreadCounts[participantId] ?? 1,
        });
      }
    }
  }

  /**
   * Tells every participant (including the deleter's own other sessions — this
   * uses `this.server`, not `socket.to`, deliberately) that a message was
   * deleted "for everyone", so their client can turn it into a "This message
   * was deleted" placeholder instead of only finding out on next refetch.
   */
  broadcastMessageDeleted(conversationId: string, messageId: string): void {
    this.server.to(`conversation:${conversationId}`).emit('message_deleted', {
      conversationId,
      messageId,
    });
  }

  /**
   * Same reasoning as broadcastMessageDeleted: an edit is a REST mutation
   * (PATCH messages/:id), so without this the other participant only sees the
   * new content on their next refetch, not live.
   */
  broadcastMessageEdited(conversationId: string, message: MessageDto): void {
    this.server.to(`conversation:${conversationId}`).emit('message_edited', {
      conversationId,
      message,
    });
  }

  //TODO ==================== TYPING INDICATOR ====================
  @SubscribeMessage('typing_start')
  handleTypingStart(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    socket.to(`conversation:${data.conversationId}`).emit('user_typing', {
      conversationId: data.conversationId,
      userId: socket.user.userId,
      username: socket.user.username,
      typing: true,
    });
  }

  @SubscribeMessage('typing_stop')
  handleTypingStop(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string },
  ) {
    socket.to(`conversation:${data.conversationId}`).emit('user_typing', {
      conversationId: data.conversationId,
      userId: socket.user.userId,
      username: socket.user.username,
      typing: false,
    });
  }

  //TODO ==================== ONLINE STATUS ====================
  @SubscribeMessage('get_online_users')
  async handleGetOnlineUsers(@ConnectedSocket() socket: AuthenticatedSocket) {
    const onlineUsers = await this.presenceService.getOnlineUserIds();
    socket.emit('online_users', { onlineUsers: onlineUsers });
  }
  //TODO ==================== IS USER ONLINE ====================
  @SubscribeMessage('is_user_online')
  async handleIsUserOnline(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { userId: string },
  ) {
    const isOnline = await this.presenceService.isUserOnline(data.userId);
    socket.emit('user_online_status', {
      userId: data.userId,
      isOnline: isOnline,
    });
  }

  //TODO ==================== MESSAGE REACTION ====================
  @SubscribeMessage('add_reaction')
  async handleAddReaction(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { messageId: string; emoji: string },
  ) {
    try {
      const reaction = await this.messagesService.addReaction(
        data.messageId,
        socket.user.userId,
        data.emoji,
      );

      //* 1.Get message to find conversation ID
      const message = await this.messagesService.getMessageWithRelations(
        data.messageId,
      );

      if (reaction && message) {
        //* 1.1 Reaction added
        this.server
          .to(`conversation:${message.conversationId}`)
          .emit('reaction_added', {
            conversationId: message.conversationId,
            messageId: data.messageId,
            reaction: reaction,
          });
      } else if (message) {
        //* 1.2.Reaction removed
        this.server
          .to(`conversation:${message.conversationId}`)
          .emit('reaction_removed', {
            conversationId: message.conversationId,
            messageId: data.messageId,
            userId: socket.user.userId,
            emoji: data.emoji,
          });
      }
    } catch (error) {
      this.logger.error(`Error adding reaction: ${error.message}`);
      socket.emit('error', { message: 'Failed to add reaction' });
    }
  }

  //TODO ==================== MESSAGE READ RECEIPT ====================
  @SubscribeMessage('mark_read')
  async handleMarkRead(
    @ConnectedSocket() socket: AuthenticatedSocket,
    @MessageBody() data: { conversationId: string; messageIds: string[] },
  ) {
    try {
      await this.messagesService.markMessagesAsRead(
        data.conversationId,
        socket.user.userId,
        data.messageIds,
      );
      await this.notificationsService.markConversationNotificationsAsRead(
        socket.user.userId,
        data.conversationId,
      );

      //* 1.Notify other participants that messages were read
      socket.to(`conversation:${data.conversationId}`).emit('messages_read', {
        conversationId: data.conversationId,
        userId: socket.user.userId,
        messageIds: data.messageIds,
      });
    } catch (error) {
      this.logger.error(`Error marking messages as read: ${error.message}`);
      socket.emit('error', { message: 'Failed to mark messages as read' });
    }
  }

  //? ==================== UTILITY METHODS ====================

  /**
   * Uses the adapter's fetchSockets() rather than a local room map. With the
   * default in-memory adapter this returns local sockets (correct on a single
   * server); with WS_DISTRIBUTED=true the Redis adapter returns all instances'.
   */
  private async isUserInConversationRoom(
    userId: string,
    conversationId: string,
  ): Promise<boolean> {
    const sockets = await this.server
      .in(`conversation:${conversationId}`)
      .fetchSockets();
    return sockets.some(
      (s) => (s.data as { user?: SocketUser }).user?.userId === userId,
    );
  }

  private async consumeTicket(socket: Socket): Promise<string | null> {
    const ticket = socket.handshake.auth?.ticket as string | undefined;
    if (!ticket) return null;
    const raw = await this.redisService.getdel(`ticket:${ticket}`);
    if (!raw) return null;
    try {
      const { userId } = JSON.parse(raw) as { userId: string };
      return userId ?? null;
    } catch {
      return null;
    }
  }
}
