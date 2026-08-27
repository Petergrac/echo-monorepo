import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { NotificationsService } from '../services/notifications.service';
import { Server, Socket } from 'socket.io';
import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { getCorsOrigins } from '../../../common/config/cors-origins';
import { RedisService } from '../../../common/redis/redis.service';
import { PresenceService } from '../../../common/redis/presence.service';

const MAX_SOCKET_LIFETIME_MS = 30 * 60 * 1000;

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
  transports: ['websocket', 'polling'],
})
@Injectable()
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(NotificationsGateway.name);
  private readonly lifetimeTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    //* Repositories
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    //* Services
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService: NotificationsService,
    private readonly prefService: NotificationPreferenceService,
    private readonly redisService: RedisService,
    private readonly presenceService: PresenceService,
  ) {}
  //TODO ===============... AFTER INIT ====================
  /**
   * Handshake middleware runs before the client's `connect` event fires —
   * unlike `handleConnection` (which runs after), this guarantees
   * `client.data.user` is set before any client-emitted event can possibly
   * arrive, closing the race where a fast client emits right after `connect`.
   */
  afterInit(server: Server) {
    this.logger.log('🔌 Notifications WebSocket Gateway initialized');
    server.use((client: Socket, next) => {
      void (async () => {
        try {
          const userId = await this.consumeTicket(client);
          if (!userId) {
            next(new Error('Unauthorized'));
            return;
          }
          const userFromDatabase = await this.userRepo
            .createQueryBuilder('user')
            .leftJoinAndSelect('user.notificationPreferences', 'prefs')
            .where('user.id = :id', { id: userId })
            .andWhere('user.deletedAt IS NULL')
            .getOne();
          if (!userFromDatabase) {
            next(new Error('Unauthorized'));
            return;
          }
          client.data.user = { userId };
          client.data.username = userFromDatabase.username;
          next();
        } catch (error) {
          this.logger.error(`WebSocket handshake failed: ${error.message}`);
          next(new Error('Unauthorized'));
        }
      })();
    });
  }
  //TODO ============ HANDLE CONNECTIONS ---------------=====
  async handleConnection(client: Socket) {
    try {
      //* client.data.user is already set by the handshake middleware above.
      const { userId } = client.data.user as { userId: string };
      const username = client.data.username as string;

      //* 1.Store presence in Redis (coherent across instances)
      await this.presenceService.addSocket(userId, client.id);

      //* 2.Join user to their personal room
      client.join(`user:${userId}`);

      //* Cap the connection's lifetime so a revoked user can't hold a socket forever
      const lifetimeTimer = setTimeout(() => {
        client.disconnect();
      }, MAX_SOCKET_LIFETIME_MS);
      lifetimeTimer.unref?.();
      this.lifetimeTimers.set(client.id, lifetimeTimer);

      //* 3.Send connection confirmation
      client.emit('connected', {
        message: 'Connected to notifications',
        userId,
      });
      const response = await this.prefService.getUserPreferences(userId);
      client.emit('sound_settings', {
        soundEnabled: response.soundEnabled,
        vibrationEnabled: response.vibrationEnabled,
      });
      //* 4.Send initial unread count
      const unreadCount =
        await this.notificationsService.getUnreadCount(userId);
      client.emit('unread_count', { count: unreadCount });

      this.logger.log(`🔗 User ${username} connected to notifications`);
    } catch (error) {
      this.logger.error(`Connection error for client ${client.id}:`, error);
      client.disconnect();
    }
  }
  //TODO ================<<<<<<<<<<<<<< HANDLE DISCONNECTIONS >>>>>>>>>>>>===========
  async handleDisconnect(client: Socket) {
    try {
      const timer = this.lifetimeTimers.get(client.id);
      if (timer) {
        clearTimeout(timer);
        this.lifetimeTimers.delete(client.id);
      }
      const user = client.data.user as { userId: string } | undefined;
      if (user) {
        await this.presenceService.removeSocket(user.userId, client.id);
        this.logger.log(`🔴 User ${user.userId} disconnected`);
      }
    } catch (error) {
      this.logger.error(`Disconnection error for client ${client.id}`, error);
    }
  }
  clearNotifications(userId: string) {
    this.server.to(`user:${userId}`).emit('clear_notifications', {
      message: 'All notifications have been deleted',
    });
  }

  /** Pushes a fresh unread count without a corresponding `new_notification` event —
   * used when notifications are marked read from outside this gateway (e.g. chat). */
  pushUnreadCount(userId: string, count: number): Promise<void> {
    this.server.to(`user:${userId}`).emit('unread_count', { count });
    return Promise.resolve();
  }
  //TODO ================ SEND NOTIFICATION TO SINGLE USER =====================
  async sendNotificationToUser(userId: string, notification: any) {
    try {
      //* 1.Send Notification
      this.server.to(`user:${userId}`).emit('new_notification', {
        ...notification,
        timestamp: new Date().toISOString(),
      });
      //* 2.Update the unread count
      const unreadCount =
        await this.notificationsService.getUnreadCount(userId);
      this.server.to(`user:${userId}`).emit('unread_count', {
        count: unreadCount,
      });
      this.logger.log(`📤 Sent notification to user ${userId}`);
    } catch (error) {
      this.logger.error(`Error sending notification to user ${userId}:`, error);
    }
  }

  /**
   * TODO ===================================================================================
   * @param client
   * TODO <<<<<<<<<<<<<<<<<<< CLIENT-SERVER CONNECTIONS (ENDPOINTS) >>>>>>>>>>>>>>>>>>>>>>>>>
   * @param data
   * TODO ===================================================================================
   */

  //TODO ============== MARK NOTIFICATION AS READ(VIA SOCKET) =============
  @SubscribeMessage('mark_notification_read')
  async handleMarkNotificationRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { notificationId: string },
  ) {
    try {
      //* 1.Get userId from the payload
      const user = client.data.user as { userId: string };
      //* 2.Update the notification
      const updatedNotification = await this.notificationsService.markAsRead(
        data.notificationId,
        user.userId,
      );

      //* 3.Send updated notification back to client
      client.emit('notification_marked_as_read', updatedNotification);

      //* 4.Get & Send the notification unread count
      const unreadCount = await this.notificationsService.getUnreadCount(
        user.userId,
      );
      client.emit('unread_count', { count: unreadCount });
    } catch (error) {
      this.logger.error(`Error marking notification as read:`, error);
      client.emit('error', { message: 'Failed to mark notification as read' });
    }
  }

  //TODO ========================MARK ALL AS READ ====================
  @SubscribeMessage('mark_all_as_read')
  async markAllNotificationsAsRead(@ConnectedSocket() client: Socket) {
    try {
      //* 1.Mark all notifications of a given user as read
      const user = client.data.user as { userId: string };
      const result = await this.notificationsService.markAllAsRead(user.userId);

      //* 2.Send Confirmation
      client.emit('mark_all_as_read', {
        updatedCount: result.updatedCount,
      });
      //* 3.Update Unread count
      client.emit('unread_count', {
        count: 0,
      });
    } catch (error) {
      this.logger.error(`Error marking all notifications as read:`, error);
      client.emit('error', {
        message: 'Failed to mark all notifications as read',
      });
    }
  }
  //TODO====================== GET ONLINE STATUS ====================
  @SubscribeMessage('get_online_status')
  async handleGetOnlineStatus(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { userIds: string[] },
  ) {
    try {
      const onlineStatus = await Promise.all(
        data.userIds.map(async (userId) => ({
          userId,
          isOnline: await this.isUserOnline(userId),
        })),
      );
      client.emit('online_status', onlineStatus);
    } catch (error) {
      this.logger.error(`Error getting online status:`, error);
    }
  }
  //TODO ==================== PING/PONG FOR CONNECTION HEALTH ====================
  @SubscribeMessage('ping')
  handlePing(@ConnectedSocket() client: Socket) {
    client.emit('pong', { timestamp: Date.now() });
  }

  //TODO =============== GET USER PREFERENCES ====================
  @SubscribeMessage('get_muted_users')
  async getUserPreferences(@ConnectedSocket() client: Socket) {
    const user = client.data.user as { userId: string };
    const response = await this.prefService.getUserPreferences(user.userId);
    return {
      mutedUsers: response.mutedUsers,
    };
  }
  //TODO ================== RESET PREFERENCES ===============
  @SubscribeMessage('reset_notifications')
  async resetNotifications(@ConnectedSocket() client: Socket) {
    const user = client.data.user as { userId: string };
    return await this.prefService.resetToDefaults(user.userId);
  }
  //TODO ================ CHECK PREFERENCE TYPE ============
  @SubscribeMessage('check_permission')
  async checkPermission(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: { type: string },
  ) {
    const user = client.data.user as { userId: string };
    return await this.prefService.isNotificationAllowed(user.userId, dto.type);
  }
  //? ==================== UTILITY METHODS ====================

  //* Check if user is online
  isUserOnline(userId: string): Promise<boolean> {
    return this.presenceService.isUserOnline(userId);
  }

  private async consumeTicket(client: Socket): Promise<string | null> {
    const ticket = client.handshake.auth?.ticket as string | undefined;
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
