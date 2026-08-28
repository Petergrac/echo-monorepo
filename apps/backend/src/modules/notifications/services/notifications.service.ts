import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  Notification,
  NotificationType,
} from '../entities/notification.entity';
import { User } from '../../auth/entities/user.entity';
import { plainToInstance } from 'class-transformer';
import { NotificationResponseDto } from '../dto/response-notification.dto';
import { NotificationsGateway } from '../gateway/notifications.gateway';
import { NotificationPreferenceService } from './notification-preference.service';
import { PageMeta } from '@echo/shared';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import { NOTIFICATIONS_QUEUE } from '../../../common/queue/queue.module';
import { isUniqueViolation } from '../../../common/utils/db-errors';
import { buildNotificationDedupeKey } from '../../../common/utils/notification-dedupe-key';
import { CacheService } from '../../../common/services/cache.service';

export interface CreateNotificationData {
  type: NotificationType;
  recipientId: string;
  actorId: string;
  postId?: string;
  replyId?: string;
  conversationId?: string;
  messageId?: string;
  metadata?: {
    content: string;
  };
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    //* Repositories
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,

    //* Services
    @Inject(forwardRef(() => NotificationsGateway))
    private readonly notificationGateway: NotificationsGateway,
    private readonly preferenceService: NotificationPreferenceService,
    private readonly cacheService: CacheService,
    @InjectQueue(NOTIFICATIONS_QUEUE)
    private readonly notificationsQueue: Queue,
  ) {}

  /** One version key covers both the list and the unread count — every write below
   * that changes one changes the other. */
  private notificationsVersionKey(userId: string): string {
    return `user_notifications:v:${userId}`;
  }

  /** Exposed for NotificationsProcessor's fan-out path, which bulk-inserts directly
   * (not through `createNotification`) and needs to bump each recipient in its own loop. */
  bumpNotificationsCache(userId: string): Promise<void> {
    return this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
  }

  //* Enqueue a single engagement-style notification (like/reply/repost/follow) — the
  //* request path returns as soon as this resolves; the actual write + WS emit happen
  //* in notifications-single.processor.ts, off the request path.
  enqueueSingle(data: CreateNotificationData): Promise<unknown> {
    return this.notificationsQueue.add('single', data);
  }

  //* Enqueue the "a followed author posted" fan-out — see
  //* notifications-fan-out.processor.ts for the bulk-insert worker.
  enqueueFanOut(payload: {
    postId: string;
    authorId: string;
  }): Promise<unknown> {
    return this.notificationsQueue.add('fan-out', payload);
  }

  //TODO ==================== CREATE NOTIFICATION ====================
  /** Called only from notifications-single.processor.ts (off the request path) — FKs +
   * the validated HTTP boundary that produced `data` already guarantee recipient/actor/
   * post/reply exist, so this no longer re-checks them per call (OPT-13). Dedup is a
   * unique-index insert, not a 5-minute lookback query (see buildNotificationDedupeKey). */
  async createNotification(data: CreateNotificationData) {
    //* 1. Prevent self-notifications (except for system notifications)
    if (
      data.recipientId === data.actorId &&
      data.type !== NotificationType.SYSTEM
    ) {
      this.logger.log(`Skipping self-notification for user: ${data.actorId}`);
      return null;
    }

    //* 2. Check notification preference before creating
    const permission = await this.preferenceService.isNotificationAllowed(
      data.recipientId,
      data.type,
      data.actorId,
      data.metadata?.content,
    );
    if (!permission.allowed) {
      this.logger.log(
        `Notification blocked by preferences: ${permission.reason}, type: ${data.type}, recipient: ${data.recipientId}`,
      );
      return null;
    }

    try {
      //* 3. Create and save notification
      const notification = this.notificationRepo.create({
        dedupeKey: buildNotificationDedupeKey(data),
        type: data.type,
        recipient: { id: data.recipientId },
        actor: { id: data.actorId },
        post: data.postId ? { id: data.postId } : undefined,
        reply: data.replyId ? { id: data.replyId } : undefined,
        conversation: data.conversationId
          ? { id: data.conversationId }
          : undefined,
        message: data.messageId ? { id: data.messageId } : undefined,
        conversationId: data.conversationId,
        messageId: data.messageId,
        metadata: data.metadata || {},
      });

      const savedNotification = await this.notificationRepo.save(notification);
      await this.bumpNotificationsCache(data.recipientId);

      this.logger.log(
        `Created ${data.type} notification for user: ${data.recipientId}`,
      );

      //* 4. Send real-time notification via WebSocket (best-effort — a WS failure
      //*    shouldn't fail/retry the job and re-hit the dedupe key as a no-op).
      this.notificationGateway
        .sendNotificationToUser(
          data.recipientId,
          plainToInstance(NotificationResponseDto, savedNotification, {
            excludeExtraneousValues: true,
            exposeUnsetFields: false,
          }),
        )
        .catch((error) => {
          this.logger.error('Failed to send websocket notification', error);
        });

      return savedNotification;
    } catch (error) {
      if (isUniqueViolation(error)) {
        this.logger.log(
          `Duplicate notification skipped for user: ${data.recipientId}`,
        );
        return null;
      }
      throw error;
    }
  }

  //TODO ==================== GET USER NOTIFICATIONS ====================
  async getUserNotifications(
    userId: string,
    page: number = 1,
    limit: number = 20,
  ): Promise<{
    notifications: NotificationResponseDto[];
    pagination: PageMeta;
  }> {
    try {
      //* 1. Validate user exists
      const user = await this.userRepo.findOneBy({ id: userId });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      //* 2. Calculate pagination
      const skip = (page - 1) * limit;

      //* 3. Get notifications with relations — cached (version-invalidated by every
      //*    write in this service that changes a user's notifications).
      return await this.cacheService.getOrSetVersioned(
        `user_notifications_list:${userId}:p${page}:l${limit}`,
        this.notificationsVersionKey(userId),
        300,
        async () => {
          const [notifications, total] =
            await this.notificationRepo.findAndCount({
              where: { recipient: { id: userId } },
              relations: ['actor', 'post', 'reply', 'reply.author'],
              order: { createdAt: 'DESC' },
              skip,
              take: limit,
            });

          const pagination: PageMeta = buildPageMeta({ page, limit, total });

          return {
            notifications: plainToInstance(
              NotificationResponseDto,
              notifications,
              { excludeExtraneousValues: true },
            ),
            pagination,
          };
        },
      );
    } catch (error) {
      this.logger.error(`Error getting user notifications: ${error.message}`);
      throw error;
    }
  }

  //TODO ==================== MARK AS READ ====================
  async markAsRead(notificationId: string, userId: string) {
    const queryRunner =
      this.notificationRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Find notification and verify ownership
      const notification = await this.notificationRepo.findOne({
        where: { id: notificationId },
        relations: ['recipient'],
      });

      if (!notification) {
        throw new NotFoundException('Notification not found');
      }

      if (notification.recipient.id !== userId) {
        throw new ForbiddenException(
          'You can only mark your own notifications as read',
        );
      }

      //* 2. Update read status
      await queryRunner.manager.update(
        Notification,
        { id: notificationId },
        { read: true },
      );

      await queryRunner.commitTransaction();
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));

      //* 3. Return updated notification
      const updatedNotification = await this.notificationRepo.findOne({
        where: { id: notificationId },
        relations: ['actor', 'post', 'reply'],
      });

      this.logger.log(`Marked notification as read: ${notificationId}`);
      if (updatedNotification) {
        return plainToInstance(NotificationResponseDto, updatedNotification, {
          excludeExtraneousValues: true,
        });
      }
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error marking notification as read: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== MARK ALL AS READ ====================
  async markAllAsRead(userId: string): Promise<{ updatedCount: number }> {
    const queryRunner =
      this.notificationRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Validate user exists
      const user = await this.userRepo.findOneBy({ id: userId });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      //* 2. Update all unread notifications for user
      const updateResult = await queryRunner.manager.update(
        Notification,
        {
          recipient: { id: userId },
          read: false,
        },
        { read: true },
      );

      await queryRunner.commitTransaction();
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));

      const updatedCount = updateResult.affected || 0;
      this.logger.log(
        `Marked ${updatedCount} notifications as read for user: ${userId}`,
      );

      return { updatedCount };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `Error marking all notifications as read: ${error.message}`,
      );
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== MARK CONVERSATION NOTIFICATIONS AS READ ====================
  /** Called when a user marks a conversation's messages as read (CLAUDE.md DRY: one
   * read-cursor concept, not two independently-drifting counters). */
  async markConversationNotificationsAsRead(
    userId: string,
    conversationId: string,
  ): Promise<void> {
    const result = await this.notificationRepo.update(
      {
        recipientId: userId,
        conversationId,
        type: NotificationType.MESSAGE,
        read: false,
      },
      { read: true },
    );

    if (result.affected) {
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
      const unreadCount = await this.getUnreadCount(userId);
      this.notificationGateway
        .pushUnreadCount(userId, unreadCount)
        .catch((error) => {
          this.logger.error('Failed to push unread count', error);
        });
    }
  }

  //TODO ==================== GET UNREAD COUNT ====================
  async getUnreadCount(userId: string): Promise<number> {
    try {
      //* 1. Validate user exists
      const user = await this.userRepo.findOneBy({ id: userId });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      //* 2. Count unread notifications — cached under the same version as the list.
      return await this.cacheService.getOrSetVersioned(
        `user_notifications_unread:${userId}`,
        this.notificationsVersionKey(userId),
        300,
        () =>
          this.notificationRepo.count({
            where: {
              recipient: { id: userId },
              read: false,
            },
          }),
      );
    } catch (error) {
      this.logger.error(`Error getting unread count: ${error.message}`);
      throw error;
    }
  }

  //TODO ==================== DELETE NOTIFICATION ====================
  async deleteNotification(
    notificationId: string,
    userId: string,
  ): Promise<void> {
    const queryRunner =
      this.notificationRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      //* 1. Find notification and verify ownership
      const notification = await this.notificationRepo.findOne({
        where: {
          recipientId: userId,
        },
      });
      if (!notification) {
        throw new NotFoundException('Notification not found');
      }

      if (notification.recipientId !== userId) {
        throw new ForbiddenException(
          'You can only delete your own notifications',
        );
      }
      //* 2. Soft delete the notification
      await queryRunner.manager.softDelete(Notification, {
        id: notificationId,
      });
      await queryRunner.commitTransaction();
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
    } catch (error) {
      await queryRunner.rollbackTransaction();
      console.log(error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
  async deleteAll(userId: string) {
    try {
      //* 1. Validate user exists
      const user = await this.userRepo.findOneBy({ id: userId });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      //* 2. Soft delete by FK column
      const result = await this.notificationRepo.softDelete({
        recipient: { id: userId },
      });
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));

      //* 3. Alert websocket
      this.notificationGateway.clearNotifications(userId);

      return { deletedCount: result.affected ?? 0 };
    } catch (error) {
      console.log(error);
    }
  }

  //TODO ==================== CLEANUP OLD NOTIFICATIONS (CRON JOB) ====================
  async cleanupOldNotifications(daysOld: number = 30): Promise<number> {
    const queryRunner =
      this.notificationRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysOld);

      const deleteResult = await queryRunner.manager
        .createQueryBuilder()
        .delete()
        .from(Notification)
        .where('createdAt < :cutoffDate', { cutoffDate })
        .andWhere('read = :read', { read: true })
        .execute();

      await queryRunner.commitTransaction();

      const deletedCount = deleteResult.affected || 0;
      this.logger.log(`Cleaned up ${deletedCount} old notifications`);

      return deletedCount;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `Error cleaning up old notifications: ${error.message}`,
      );
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
