import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bullmq';
import { NOTIFICATIONS_QUEUE } from '../../../common/queue/queue.module';
import {
  Notification,
  NotificationType,
} from '../entities/notification.entity';
import { Follow } from '../../users/follow/entities/follow.entity';
import { User } from '../../auth/entities/user.entity';
import { Post } from '../../posts/entities/post.entity';
import {
  CreateNotificationData,
  NotificationsService,
} from '../services/notifications.service';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { NotificationsGateway } from '../gateway/notifications.gateway';
import { buildNotificationDedupeKey } from '../../../common/utils/notification-dedupe-key';
import { CacheService } from '../../../common/services/cache.service';

const FOLLOWER_BATCH_SIZE = 500;

export interface FanOutJobData {
  postId: string;
  authorId: string;
}

/** A row returned by `INSERT ... RETURNING *`, with database (snake_case) column
 * names — see the SnakeNamingStrategy note where it is consumed. */
interface FanOutNotificationRow {
  id: string;
  created_at: Date | string;
  type: NotificationType;
  recipient_id: string;
  post_id: string | null;
  read: boolean;
}

/**
 * One worker for the `notifications` queue, dispatching by job name — a second
 * Processor on the same queue would just split jobs between two workers, not route
 * by type, so both job kinds live here (OPT-1, OPT-2, OPT-7).
 */
@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    @InjectRepository(Follow) private readonly followRepo: Repository<Follow>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Post) private readonly postRepo: Repository<Post>,
    private readonly notificationsService: NotificationsService,
    private readonly preferenceService: NotificationPreferenceService,
    private readonly notificationGateway: NotificationsGateway,
    private readonly cacheService: CacheService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'single':
        return this.notificationsService.createNotification(
          job.data as CreateNotificationData,
        );
      case 'fan-out':
        return this.handleFanOut(job.data as FanOutJobData);
      default:
        this.logger.warn(`Unknown notifications job: ${job.name}`);
        return null;
    }
  }

  private async handleFanOut(data: FanOutJobData): Promise<void> {
    const [author, post] = await Promise.all([
      this.userRepo.findOneBy({ id: data.authorId }),
      this.postRepo.findOneBy({ id: data.postId }),
    ]);
    //* Author/post may have been deleted between enqueue and processing.
    if (!author || !post) return;

    let cursor: string | null = null;

    for (;;) {
      const query = this.followRepo
        .createQueryBuilder('follow')
        .select('follow.followerId', 'followerId')
        .addSelect('follow.id', 'id')
        .where('follow.followingId = :authorId', { authorId: data.authorId })
        .orderBy('follow.id', 'ASC')
        .limit(FOLLOWER_BATCH_SIZE);
      if (cursor) query.andWhere('follow.id > :cursor', { cursor });

      const rows = await query.getRawMany<{ followerId: string; id: string }>();
      if (rows.length === 0) break;

      const recipientIds = rows.map((row) => row.followerId);
      const allowedRecipientIds =
        await this.preferenceService.filterAllowedRecipients(
          recipientIds,
          NotificationType.SYSTEM,
          data.authorId,
          post.content,
        );

      if (allowedRecipientIds.length > 0) {
        const values = allowedRecipientIds.map((recipientId) => ({
          dedupeKey: buildNotificationDedupeKey({
            type: NotificationType.SYSTEM,
            recipientId,
            actorId: data.authorId,
            postId: data.postId,
          }),
          type: NotificationType.SYSTEM,
          recipientId,
          actorId: data.authorId,
          postId: data.postId,
          metadata: { content: post.content },
        }));

        //* `RETURNING *` yields only the rows that were actually inserted (the
        //* duplicates swallowed by ON CONFLICT DO NOTHING are omitted) — that is what
        //* lets the WS payload carry a real id/createdAt instead of a stub. Raw rows
        //* come back with database column names, and the app's SnakeNamingStrategy
        //* (app.module.ts) makes those snake_case.
        const insertResult = await this.notificationRepo
          .createQueryBuilder()
          .insert()
          .into(Notification)
          .values(values)
          .orIgnore()
          .returning('*')
          .execute();
        const inserted = (insertResult.raw ?? []) as FanOutNotificationRow[];

        //* Every follower's following-feed cache now includes the new post, whether
        //* or not they got a (deduped) notification row.
        await Promise.all(
          allowedRecipientIds.map((recipientId) =>
            this.cacheService.bumpVersion(`following_feed:v:${recipientId}`),
          ),
        );

        const actor = {
          id: author.id,
          username: author.username,
          firstName: author.firstName,
          avatar: author.avatar ?? '',
        };

        for (const row of inserted) {
          //* Bump first: sendNotificationToUser looks the fresh unread count up.
          await this.notificationsService.bumpNotificationsCache(
            row.recipient_id,
          );
          this.notificationGateway
            .sendNotificationToUser(row.recipient_id, {
              id: row.id,
              createdAt: new Date(row.created_at).toISOString(),
              type: row.type,
              actor,
              postId: row.post_id ?? undefined,
              read: row.read,
            })
            .catch((error) => {
              this.logger.error(
                'Failed to emit fan-out notification over WS',
                error,
              );
            });
        }
      }

      if (rows.length < FOLLOWER_BATCH_SIZE) break;
      cursor = rows[rows.length - 1].id;
    }
  }
}
