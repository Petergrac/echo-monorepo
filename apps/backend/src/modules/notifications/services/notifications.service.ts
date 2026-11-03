import {
  Injectable,
  NotFoundException,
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
import {
  NotificationActorDto,
  NotificationResponseDto,
} from '../dto/response-notification.dto';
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

  /**
   * * The four actor fields `NotificationResponseDto` exposes.
   *
   * A saved notification only carries the stub it was created with
   * (`actor: { id }`), so serializing it straight to a WS payload produced
   * `actor: { id }` — the bell toast rendered `undefined liked your post` and the
   * avatar was blank. One indexed lookup by primary key fills the snapshot in.
   */
  async loadActorSnapshot(actorId: string): Promise<NotificationActorDto> {
    const actor = await this.userRepo.findOne({
      where: { id: actorId },
      select: ['id', 'username', 'firstName', 'avatar'],
    });
    return {
      id: actorId,
      username: actor?.username ?? '',
      firstName: actor?.firstName ?? '',
      avatar: actor?.avatar ?? '',
    };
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
      //*    The client writes this object straight into its React Query cache, so it
      //*    has to be the same shape the list endpoint returns — including the actor.
      const actor = await this.loadActorSnapshot(data.actorId);
      this.notificationGateway
        .sendNotificationToUser(
          data.recipientId,
          plainToInstance(
            NotificationResponseDto,
            { ...savedNotification, actor },
            { excludeExtraneousValues: true, exposeUnsetFields: false },
          ),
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
      //* 1. Calculate pagination
      const skip = (page - 1) * limit;

      //* 2. Get notifications with relations — cached (version-invalidated by every
      //*    write in this service that changes a user's notifications).
      return await this.cacheService.getOrSetVersioned(
        `user_notifications_list:${userId}:p${page}:l${limit}`,
        this.notificationsVersionKey(userId),
        300,
        async () => {
          //* Only `actor` is joined: NotificationResponseDto exposes the actor's
          //* username/firstName/avatar, while postId/replyId are plain FK columns on
          //* this table. Joining post + reply + reply.author was three extra scans per
          //* page for columns that were then thrown away by `excludeExtraneousValues`.
          const [notifications, total] =
            await this.notificationRepo.findAndCount({
              where: { recipient: { id: userId } },
              relations: ['actor'],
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
  /**
   * Two statements, no transaction, no read-before-write:
   *
   *   1. UPDATE ... WHERE id = $1 AND recipient_id = $2 AND read = false
   *   2. SELECT ... WHERE id = $1 (only to return the DTO / broadcast it)
   *
   * The recipient is part of the UPDATE's WHERE clause, so the ownership check is
   * the write itself: someone else's notification updates zero rows and is reported
   * as a 404 (it is also no longer distinguishable from a missing one). Re-marking an
   * already-read notification is a no-op that still returns the current row, so the
   * call is idempotent. The previous version opened a transaction, read the row with
   * its recipient, checked ownership in JS, updated, committed, then read it again.
   */
  async markAsRead(
    notificationId: string,
    userId: string,
  ): Promise<{
    notification: NotificationResponseDto;
    unreadCount: number;
  }> {
    const updateResult = await this.notificationRepo.update(
      { id: notificationId, recipient: { id: userId }, read: false },
      { read: true },
    );

    const notification = await this.notificationRepo.findOne({
      where: { id: notificationId, recipient: { id: userId } },
      relations: ['actor'],
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    //* Only invalidate when a row actually flipped: an idempotent re-click keeps the
    //* cached count valid and avoids a needless COUNT.
    if (updateResult.affected) {
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
    }

    const dto = plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
    const unreadCount = await this.getUnreadCount(userId);

    //* Tell the user's other tabs/devices. The write happened here (HTTP), the socket
    //* is only a mirror — no command ever travels over the socket.
    this.notificationGateway.pushNotificationRead(userId, dto, unreadCount);

    this.logger.log(`Marked notification as read: ${notificationId}`);
    return { notification: dto, unreadCount };
  }

  //TODO ==================== MARK ALL AS READ ====================
  /**
   * One scoped UPDATE (no transaction, no user-existence probe). `affected` alone
   * tells how many rows flipped, and the unread count for this user is 0 by
   * definition once the statement commits — no follow-up COUNT needed.
   */
  async markAllAsRead(
    userId: string,
  ): Promise<{ updatedCount: number; unreadCount: number }> {
    const updateResult = await this.notificationRepo.update(
      { recipient: { id: userId }, read: false },
      { read: true },
    );

    const updatedCount = updateResult.affected ?? 0;

    if (updatedCount > 0) {
      await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
    }

    this.notificationGateway.pushAllRead(userId, updatedCount);

    this.logger.log(
      `Marked ${updatedCount} notifications as read for user: ${userId}`,
    );

    return { updatedCount, unreadCount: 0 };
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
      //* The JWT that got us here already proves the user exists; the old
      //* findOneBy probe was one extra round trip per call on an endpoint that is
      //* polled by every badge and hit on every socket connect.
      //* Count unread notifications — cached under the same version as the list.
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
    //* Scoped soft delete, one statement. The old version read *some* notification
    //* of the user (`where: { recipientId }` with no id) to "verify ownership", then
    //* deleted by id in a transaction — so the check never actually looked at the
    //* row being deleted.
    const result = await this.notificationRepo.softDelete({
      id: notificationId,
      recipient: { id: userId },
    });

    if (!result.affected) {
      throw new NotFoundException('Notification not found');
    }

    await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));
  }

  async deleteAll(userId: string): Promise<{ deletedCount: number }> {
    const result = await this.notificationRepo.softDelete({
      recipient: { id: userId },
    });
    await this.cacheService.bumpVersion(this.notificationsVersionKey(userId));

    //* Tell the user's other tabs/devices that the list is gone.
    this.notificationGateway.clearNotifications(userId);

    return { deletedCount: result.affected ?? 0 };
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
