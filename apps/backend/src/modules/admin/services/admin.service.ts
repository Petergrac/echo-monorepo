import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Repository, MoreThan, IsNull } from 'typeorm';
import { User, UserRole } from '../../auth/entities/user.entity';
import { Post } from '../../posts/entities/post.entity';
import { Follow } from '../../users/follow/entities/follow.entity';
import { Like } from '../../posts/entities/post-like.entity';
import { Reply } from '../../posts/entities/reply.entity';
import { Repost } from '../../posts/entities/repost.entity';
import { Conversation } from '../../chat/entities/conversation.entity';
import { Message } from '../../chat/entities/message.entity';
import { SystemMetrics, DailyStat } from '../types/admin-types';
import { CloudinaryService } from '../../../common/cloudinary/cloudinary.service';
import { CacheService } from '../../../common/services/cache.service';
import { AuditLog } from '../../auth/entities/audit-log.entity';
import { plainToInstance } from 'class-transformer';
import { PostResponseDto } from '../../posts/dto/post-response.dto';
import { UserResponseDto } from '../../auth/dto/user-response.dto';
import { ReplyResponseDto } from '../../posts/dto/reply-response.dto';
import { AdminUserDto } from '../dto/admin-user.dto';
import { AdminPostDto } from '../dto/admin-post.dto';
import { AuditLogResponseDto } from '../dto/audit-log.dto';
import {
  AdminAuditFilterDto,
  AdminPostFilterDto,
  AdminUserFilterDto,
} from '../dto/admin-filter.dto';
import type { Cursor, CursorPage } from '@echo/shared';
import {
  applyCreatedAtCursor,
  buildCursorPage,
  decodeRequestCursor,
} from '../../../common/pagination/apply-cursor';
import { MEDIA_CLEANUP_QUEUE } from '../../../common/queue/queue.module';
import type { MediaCleanupJobData } from '../../../common/queue/media-cleanup.processor';

const ADMIN_METRICS_CACHE_TTL_SECONDS = 60;
const ADMIN_DAILY_STATS_CACHE_TTL_SECONDS = 60;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Post)
    private readonly postRepo: Repository<Post>,
    @InjectRepository(Follow)
    private readonly followRepo: Repository<Follow>,
    @InjectRepository(Like)
    private readonly likeRepo: Repository<Like>,
    @InjectRepository(Reply)
    private readonly replyRepo: Repository<Reply>,
    @InjectRepository(Repost)
    private readonly repostRepo: Repository<Repost>,
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepo: Repository<AuditLog>,

    //* Services
    private readonly cloudinary: CloudinaryService,
    private readonly cacheService: CacheService,
    @InjectQueue(MEDIA_CLEANUP_QUEUE)
    private readonly mediaCleanupQueue: Queue<MediaCleanupJobData>,
  ) {}

  //* ==================== SYSTEM METRICS ====================
  //* OPT-16: ~20 count() queries per dashboard load, uncached. Cache the whole computed
  //* object for a short TTL (same pattern as feed.service.ts's ALGO_FEED_CACHE_TTL_SECONDS).
  async getSystemMetrics(): Promise<SystemMetrics> {
    const cached = await this.cacheService.get<SystemMetrics>('admin:metrics');
    if (cached) return cached;

    const metrics = await this.computeSystemMetrics();
    await this.cacheService.set(
      'admin:metrics',
      metrics,
      ADMIN_METRICS_CACHE_TTL_SECONDS,
    );
    return metrics;
  }

  private async computeSystemMetrics(): Promise<SystemMetrics> {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);

      //* 1.Users metrics
      const [totalUsers, bannedUsers, adminUsers, moderatorUsers] =
        await Promise.all([
          this.userRepo.count({ where: { deletedAt: undefined } }),
          this.userRepo.count({ where: { isBanned: true } }),
          this.userRepo.count({ where: { role: UserRole.ADMIN } }),
          this.userRepo.count({ where: { isModerator: true } }),
        ]);
      //* 1.1 new users today
      const newUsersToday = await this.userRepo.count({
        where: {
          createdAt: MoreThan(today),
          deletedAt: undefined,
        },
      });
      //* 1.2 new users this week
      const newUsersThisWeek = await this.userRepo.count({
        where: {
          createdAt: MoreThan(weekAgo),
          deletedAt: undefined,
        },
      });

      //* 2.Content metrics
      const [totalPosts, postsToday, postsThisWeek] = await Promise.all([
        this.postRepo.count({ where: { deletedAt: undefined } }),
        this.postRepo.count({
          where: { createdAt: MoreThan(today), deletedAt: undefined },
        }),
        this.postRepo.count({
          where: { createdAt: MoreThan(weekAgo), deletedAt: undefined },
        }),
      ]);
      //* 2.1 Post with media
      const postsWithMedia = await this.postRepo.count({
        where: {
          mediaCount: MoreThan(0),
          deletedAt: undefined,
        },
      });
      //* 2.2 Soft deleted posts
      const deletedPosts = await this.postRepo.count({
        where: { deletedAt: undefined },
        withDeleted: true,
      });
      //* 2.3 Totals replies
      const [totalReplies, repliesToday] = await Promise.all([
        this.replyRepo.count({ where: { deletedAt: undefined } }),
        this.replyRepo.count({
          where: { createdAt: MoreThan(today), deletedAt: undefined },
        }),
      ]);
      //* 2.4  Totals reposts
      const [totalReposts, repostsToday] = await Promise.all([
        this.repostRepo.count({ where: { deletedAt: undefined } }),
        this.repostRepo.count({
          where: { createdAt: MoreThan(today), deletedAt: undefined },
        }),
      ]);
      //* 2.5 total likes
      const [totalLikes, likesToday] = await Promise.all([
        this.likeRepo.count({ where: { deletedAt: undefined } }),
        this.likeRepo.count({
          where: { createdAt: MoreThan(today), deletedAt: undefined },
        }),
      ]);

      //* 3.Engagement metrics
      const mostEngagedPost = await this.postRepo.findOne({
        where: { deletedAt: undefined },
        order: { likeCount: 'DESC' },
        relations: ['author'],
      });

      const averageLikesPerPost = totalPosts > 0 ? totalLikes / totalPosts : 0;
      const averageRepliesPerPost =
        totalPosts > 0 ? totalReplies / totalPosts : 0;
      const averageRepostsPerPost =
        totalPosts > 0 ? totalReposts / totalPosts : 0;

      //* 4.Chat metrics
      const [totalConversations, totalMessages] = await Promise.all([
        this.conversationRepo.count({ where: { deletedAt: undefined } }),
        this.messageRepo.count({ where: { deletedAt: undefined } }),
      ]);

      //* 5.System metrics
      const memoryUsage = process.memoryUsage();
      const uptime = process.uptime();

      return {
        users: {
          total: totalUsers,
          activeToday: newUsersToday,
          activeThisWeek: newUsersThisWeek,
          newToday: newUsersToday,
          newThisWeek: newUsersThisWeek,
          banned: bannedUsers,
          admins: adminUsers,
          moderators: moderatorUsers,
        },
        content: {
          posts: {
            total: totalPosts,
            today: postsToday,
            thisWeek: postsThisWeek,
            withMedia: postsWithMedia,
            deleted: deletedPosts - totalPosts,
          },
          replies: {
            total: totalReplies,
            today: repliesToday,
          },
          reposts: {
            total: totalReposts,
            today: repostsToday,
          },
          likes: {
            total: totalLikes,
            today: likesToday,
          },
        },
        engagement: {
          averageLikesPerPost,
          averageRepliesPerPost,
          averageRepostsPerPost,
          mostEngagedPost: mostEngagedPost
            ? plainToInstance(PostResponseDto, mostEngagedPost, {
                excludeExtraneousValues: true,
              })
            : null,
        },
        chat: {
          conversations: totalConversations,
          messages: totalMessages,
          activeChatsToday: 0,
        },
        system: {
          uptime,
          memoryUsage,
          databaseSize: 'N/A',
        },
      };
    } catch (error) {
      this.logger.error(`Error getting system metrics: ${error.message}`);
      throw error;
    }
  }

  //* ==================== GET ALL USERS (keyset, ADMIN-1/ADMIN-2) ====================
  async getAllUsers(
    filters: AdminUserFilterDto,
  ): Promise<CursorPage<AdminUserDto>> {
    const limit = filters.limit ?? 20;
    const cursor = decodeRequestCursor<Cursor>(filters.cursor);

    //* No leftJoinAndSelect('user.posts') — that join multiplied rows per post and broke
    //* pagination (ADMIN-2). Post counts are loaded separately, batched, below.
    let qb = this.userRepo
      .createQueryBuilder('user')
      .where('user.deletedAt IS NULL');

    if (filters.search) {
      qb = qb.andWhere(
        `(user.username ILIKE :search
          OR user.firstName ILIKE :search
          OR user.lastName ILIKE :search
          OR user.email ILIKE :search)`,
        { search: `%${filters.search}%` },
      );
    }

    if (filters.role) {
      switch (filters.role) {
        case 'admin':
          qb = qb.andWhere('user.role = :role', { role: UserRole.ADMIN });
          break;
        case 'moderator':
          qb = qb.andWhere('user.isModerator = :isModerator', {
            isModerator: true,
          });
          break;
        case 'banned':
          qb = qb.andWhere('user.isBanned = :isBanned', { isBanned: true });
          break;
      }
    }

    if (filters.dateFrom && filters.dateTo) {
      qb = qb.andWhere('user.createdAt BETWEEN :dateFrom AND :dateTo', {
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
      });
    }

    applyCreatedAtCursor(qb, 'user', cursor, limit);
    const rows = await qb.getMany();
    const pageRows = rows.length > limit ? rows.slice(0, limit) : rows;

    const postCounts = await this.getPostCountsByAuthor(
      pageRows.map((u) => u.id),
    );

    return buildCursorPage(
      rows,
      limit,
      (user) =>
        plainToInstance(
          AdminUserDto,
          { ...user, postCount: postCounts.get(user.id) ?? 0 },
          { excludeExtraneousValues: true },
        ),
      (user) => ({
        createdAt: user.createdAt as unknown as string,
        id: user.id,
      }),
    );
  }

  /** One grouped query instead of one count() per user (no N+1). */
  private async getPostCountsByAuthor(
    userIds: string[],
  ): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.postRepo
      .createQueryBuilder('post')
      .select('post.authorId', 'authorId')
      .addSelect('COUNT(*)', 'count')
      .where('post.authorId IN (:...userIds)', { userIds })
      .andWhere('post.deletedAt IS NULL')
      .groupBy('post.authorId')
      .getRawMany<{ authorId: string; count: string }>();
    return new Map(rows.map((r) => [r.authorId, Number(r.count)]));
  }

  //* ==================== GET USER DETAILS ====================
  async getUserDetails(userId: string) {
    //* 1. Load ONLY the user + notification prefs
    const user = await this.userRepo
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.notificationPreferences', 'prefs')
      .where('u.id = :id', { id: userId })
      .withDeleted()
      .getOne();

    if (!user) throw new NotFoundException('User not found');

    //* 2. Load counts WITHOUT relations
    const [followersCount, followingCount, postsCount, likesCount] =
      await Promise.all([
        this.followRepo.count({
          where: { following: { id: userId }, deletedAt: IsNull() },
        }),
        this.followRepo.count({
          where: { follower: { id: userId }, deletedAt: IsNull() },
        }),
        this.postRepo.count({
          where: { author: { id: userId }, deletedAt: IsNull() },
        }),
        this.likeRepo.count({
          where: { user: { id: userId }, deletedAt: IsNull() },
        }),
      ]);

    //* 3. Load recent posts
    const recentPosts = await this.postRepo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.media', 'media')
      .where('p.authorId = :id', { id: userId })
      .andWhere('p.deletedAt IS NULL')
      .orderBy('p.createdAt', 'DESC')
      .limit(10)
      .getMany();

    //* 4. Load recent followers
    const recentFollowers = await this.followRepo
      .createQueryBuilder('f')
      .leftJoinAndSelect('f.follower', 'fuser')
      .where('f.followingId = :id', { id: userId })
      .andWhere('f.deletedAt IS NULL')
      .orderBy('f.createdAt', 'DESC')
      .limit(10)
      .getMany();

    //* 5. Load recent following
    const recentFollowing = await this.followRepo
      .createQueryBuilder('f')
      .leftJoinAndSelect('f.following', 'fuser')
      .where('f.followerId = :id', { id: userId })
      .andWhere('f.deletedAt IS NULL')
      .orderBy('f.createdAt', 'DESC')
      .limit(10)
      .getMany();

    return {
      ...plainToInstance(
        AdminUserDto,
        { ...user, postCount: postsCount },
        { excludeExtraneousValues: true },
      ),
      stats: {
        followersCount,
        followingCount,
        postsCount,
        likesCount,
      },
      recent: {
        posts: plainToInstance(PostResponseDto, recentPosts, {
          excludeExtraneousValues: true,
        }),
        followers: plainToInstance(
          UserResponseDto,
          recentFollowers.map((f) => f.follower),
          { excludeExtraneousValues: true },
        ),
        following: plainToInstance(
          UserResponseDto,
          recentFollowing.map((f) => f.following),
          { excludeExtraneousValues: true },
        ),
      },
    };
  }

  /** Refuses an action that would leave zero admins (guardrail #9). */
  private async assertNotLastAdmin(user: User): Promise<void> {
    if (user.role !== UserRole.ADMIN) return;
    const adminCount = await this.userRepo.count({
      where: { role: UserRole.ADMIN, deletedAt: undefined },
    });
    if (adminCount <= 1) {
      throw new BadRequestException('Cannot remove the last remaining admin');
    }
  }

  //* ==================== BAN/UN-BAN USER ====================
  async banUser(userId: string, adminId: string, reason?: string) {
    if (userId === adminId) {
      throw new BadRequestException('Admins cannot ban themselves');
    }

    const queryRunner = this.userRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const user = await this.userRepo.findOne({ where: { id: userId } });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      if (user.role === UserRole.ADMIN) {
        throw new BadRequestException('Cannot ban an admin user');
      }

      await queryRunner.manager.update(
        User,
        { id: userId },
        {
          isBanned: true,
          bannedAt: new Date(),
          banReason: reason,
        },
      );
      await queryRunner.commitTransaction();

      this.logger.log(`User ${userId} banned by admin ${adminId}`);
      return { success: true, message: 'User banned successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error banning user: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
  //* ========================== UN-BAN USER ===========================
  async unbanUser(userId: string, adminId: string) {
    const queryRunner = this.userRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const user = await this.userRepo.findOne({ where: { id: userId } });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      await queryRunner.manager.update(
        User,
        { id: userId },
        {
          isBanned: false,
          bannedAt: undefined,
          banReason: undefined,
        },
      );

      await queryRunner.commitTransaction();

      this.logger.log(`User ${userId} unbanned by admin ${adminId}`);
      return { success: true, message: 'User unbanned successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error unbanning user: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //* ==================== UPDATE USER ROLE ====================
  async updateUserRole(
    userId: string,
    role: 'admin' | 'moderator' | 'user',
    adminId: string,
  ) {
    if (userId === adminId && role !== 'admin') {
      throw new BadRequestException(
        'Admins cannot demote themselves — ask another admin',
      );
    }

    const queryRunner = this.userRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const user = await this.userRepo.findOne({ where: { id: userId } });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      if (role !== 'admin') {
        await this.assertNotLastAdmin(user);
      }

      const updates: Partial<User> = {};
      if (role === 'admin') {
        updates.role = UserRole.ADMIN;
        updates.isModerator = false;
      } else if (role === 'moderator') {
        updates.role = UserRole.USER;
        updates.isModerator = true;
      } else {
        updates.role = UserRole.USER;
        updates.isModerator = false;
      }

      await queryRunner.manager.update(User, { id: userId }, updates);
      await queryRunner.commitTransaction();

      this.logger.log(
        `User ${userId} role updated to ${role} by admin ${adminId}`,
      );
      return { success: true, message: 'User role updated successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error updating user role: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //* ==================== GET ALL POSTS (keyset, ADMIN-1) ====================
  async getAllPosts(
    filters: AdminPostFilterDto,
  ): Promise<CursorPage<AdminPostDto>> {
    const limit = filters.limit ?? 20;
    const cursor = decodeRequestCursor<Cursor>(filters.cursor);

    let qb = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.deletedAt IS NULL');

    if (filters.search) {
      qb = qb.andWhere('post.content ILIKE :search', {
        search: `%${filters.search}%`,
      });
    }

    if (filters.dateFrom && filters.dateTo) {
      qb = qb.andWhere('post.createdAt BETWEEN :dateFrom AND :dateTo', {
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
      });
    }

    applyCreatedAtCursor(qb, 'post', cursor, limit);
    const rows = await qb.getMany();

    return buildCursorPage(
      rows,
      limit,
      (post) =>
        plainToInstance(AdminPostDto, post, { excludeExtraneousValues: true }),
      (post) => ({
        createdAt: post.createdAt as unknown as string,
        id: post.id,
      }),
    );
  }

  //* ==================== GET POST DETAILS ====================
  async getPostDetails(postId: string) {
    try {
      //* 1. Load ONLY the post + author + media
      const post = await this.postRepo
        .createQueryBuilder('p')
        .leftJoinAndSelect('p.author', 'author')
        .leftJoinAndSelect('p.media', 'media')
        .leftJoinAndSelect('p.postHashtags', 'postHashtags')
        .leftJoinAndSelect('postHashtags.hashtag', 'hashtag')
        .leftJoinAndSelect('p.mentions', 'mentions')
        .leftJoinAndSelect('mentions.mentionedUser', 'mentionedUser')
        .where('p.id = :id', { id: postId })
        .withDeleted()
        .getOne();

      if (!post) {
        throw new NotFoundException('Post not found');
      }

      //* 2. Load counts without relations
      const [likeCount, replyCount, repostCount] = await Promise.all([
        this.likeRepo.count({
          where: { post: { id: postId }, deletedAt: IsNull() },
        }),
        this.replyRepo.count({
          where: { post: { id: postId }, deletedAt: IsNull() },
        }),
        this.repostRepo.count({
          where: { originalPost: { id: postId }, deletedAt: IsNull() },
        }),
      ]);

      //* 3. Load recent engagement
      const [recentLikes, recentReplies, recentReposts] = await Promise.all([
        this.likeRepo
          .createQueryBuilder('l')
          .leftJoinAndSelect('l.user', 'u')
          .where('l.postId = :id', { id: postId })
          .andWhere('l.deletedAt IS NULL')
          .orderBy('l.createdAt', 'DESC')
          .limit(10)
          .getMany(),

        this.replyRepo
          .createQueryBuilder('r')
          .leftJoinAndSelect('r.author', 'u')
          .leftJoinAndSelect('r.media', 'media')
          .where('r.postId = :id', { id: postId })
          .andWhere('r.deletedAt IS NULL')
          .orderBy('r.createdAt', 'DESC')
          .limit(10)
          .getMany(),

        this.repostRepo
          .createQueryBuilder('rp')
          .leftJoinAndSelect('rp.user', 'u')
          .where('rp.originalPostId = :id', { id: postId })
          .andWhere('rp.deletedAt IS NULL')
          .orderBy('rp.createdAt', 'DESC')
          .limit(10)
          .getMany(),
      ]);

      return {
        post: plainToInstance(AdminPostDto, post, {
          excludeExtraneousValues: true,
        }),
        engagement: {
          likeCount,
          replyCount,
          repostCount,
          recent: {
            likes: plainToInstance(
              UserResponseDto,
              recentLikes.map((l) => l.user),
              {
                excludeExtraneousValues: true,
              },
            ),
            replies: plainToInstance(ReplyResponseDto, recentReplies, {
              excludeExtraneousValues: true,
            }),
            reposts: plainToInstance(
              UserResponseDto,
              recentReposts.map((l) => l.user),
              {
                excludeExtraneousValues: true,
              },
            ),
          },
        },
      };
    } catch (error) {
      this.logger.error(`Error getting post details: ${error.message}`);
      throw error;
    }
  }

  //* ==================== HIDE POST (soft, moderator+admin) — ADMIN-3 ====================
  //* Default admin/moderator moderation action: a soft-delete, restorable by
  //* `restorePost` below. Hard-purge is a separate, explicit, admin-only action.
  async hidePostAsAdmin(postId: string, adminId: string, reason?: string) {
    const queryRunner = this.postRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const post = await this.postRepo.findOne({ where: { id: postId } });
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      await queryRunner.manager.softDelete(Post, { id: postId });
      await queryRunner.commitTransaction();

      this.logger.log(
        `Post ${postId} hidden by admin/moderator ${adminId}${reason ? ` (reason: ${reason})` : ''}`,
      );
      return { success: true, message: 'Post hidden successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error hiding post as admin: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //* ==================== HARD PURGE POST (admin-only) — ADMIN-3 ====================
  //* Irreversible: hard-deletes the row in a transaction, then enqueues Cloudinary asset
  //* deletion onto MediaCleanupQueue instead of calling cloudinary.deleteFile inline —
  //* the DB commit must not wait on (or fail because of) a third-party API call.
  async hardPurgePost(postId: string, adminId: string, reason?: string) {
    const queryRunner = this.postRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const post = await this.postRepo.findOne({
        where: { id: postId },
        relations: ['media'],
        withDeleted: true,
      });

      if (!post) {
        throw new NotFoundException('Post not found');
      }

      await queryRunner.manager.delete(Post, { id: postId });
      await queryRunner.commitTransaction();

      if (post.media && post.media.length > 0) {
        await Promise.all(
          post.media.map((m) =>
            this.mediaCleanupQueue.add('purge-media', {
              publicId: m.publicId,
              resourceType: m.resourceType,
              postId,
            }),
          ),
        );
        this.logger.log(
          `Post ${postId} purged; enqueued ${post.media.length} media cleanup job(s)`,
        );
      }

      this.logger.log(
        `Post ${postId} hard-purged by admin ${adminId}${reason ? ` (reason: ${reason})` : ''}`,
      );
      return { success: true, message: 'Post permanently deleted' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error purging post: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //* ==================== RESTORE DELETED POST ====================
  async restorePost(postId: string, adminId: string) {
    const queryRunner = this.postRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const post = await this.postRepo.findOne({
        where: { id: postId },
        withDeleted: true,
      });

      if (!post) {
        throw new NotFoundException('Post not found');
      }

      if (!post.deletedAt) {
        throw new BadRequestException('Post is not deleted');
      }

      await queryRunner.manager.restore(Post, { id: postId });
      await queryRunner.commitTransaction();

      this.logger.log(`Post ${postId} restored by admin ${adminId}`);
      return { success: true, message: 'Post restored successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Error restoring post: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //* ==================== GET AUDIT LOGS (keyset, ADMIN-1) ====================
  async getAuditLogs(
    filters: AdminAuditFilterDto,
  ): Promise<CursorPage<AuditLogResponseDto>> {
    const limit = filters.limit ?? 20;
    const cursor = decodeRequestCursor<Cursor>(filters.cursor);

    let qb = this.auditLogRepo.createQueryBuilder('logs');

    if (filters.search) {
      qb = qb.andWhere(
        `(logs.userId ILIKE :search
          OR logs.action::text ILIKE :search
          OR logs.resource::text ILIKE :search
          OR logs.riskEvent::text ILIKE :search)`,
        { search: `%${filters.search}%` },
      );
    }
    if (filters.actorId) {
      qb = qb.andWhere('logs.userId = :actorId', { actorId: filters.actorId });
    }
    if (filters.action) {
      qb = qb.andWhere('logs.action = :action', { action: filters.action });
    }
    if (filters.resource) {
      qb = qb.andWhere('logs.resource = :resource', {
        resource: filters.resource,
      });
    }
    if (filters.severity) {
      qb = qb.andWhere('logs.severity = :severity', {
        severity: filters.severity,
      });
    }
    if (filters.outcome) {
      qb = qb.andWhere('logs.outcome = :outcome', { outcome: filters.outcome });
    }

    if (filters.dateFrom && filters.dateTo) {
      qb = qb.andWhere('logs.createdAt BETWEEN :dateFrom AND :dateTo', {
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
      });
    } else if (filters.dateFrom) {
      qb = qb.andWhere('logs.createdAt >= :dateFrom', {
        dateFrom: filters.dateFrom,
      });
    } else if (filters.dateTo) {
      qb = qb.andWhere('logs.createdAt <= :dateTo', { dateTo: filters.dateTo });
    }

    applyCreatedAtCursor(qb, 'logs', cursor, limit);
    const rows = await qb.getMany();

    return buildCursorPage(
      rows,
      limit,
      (log) =>
        plainToInstance(AuditLogResponseDto, log, {
          excludeExtraneousValues: true,
        }),
      (log) => ({ createdAt: log.createdAt as unknown as string, id: log.id }),
    );
  }

  //* ==================== GET DAILY STATS (OPT-17: single GROUP BY, not a per-day loop) =====
  async getDailyStats(days: number = 7): Promise<DailyStat[]> {
    const cacheKey = `admin:daily-stats:${days}`;
    const cached = await this.cacheService.get<DailyStat[]>(cacheKey);
    if (cached) return cached;

    const stats = await this.computeDailyStats(days);
    await this.cacheService.set(
      cacheKey,
      stats,
      ADMIN_DAILY_STATS_CACHE_TTL_SECONDS,
    );
    return stats;
  }

  private async computeDailyStats(days: number): Promise<DailyStat[]> {
    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - (days - 1));
      startDate.setHours(0, 0, 0, 0);

      const [userRows, postRows, likeRows] = await Promise.all([
        this.groupCountsByDay(this.userRepo, 'u', startDate),
        this.groupCountsByDay(this.postRepo, 'p', startDate),
        this.groupCountsByDay(this.likeRepo, 'l', startDate),
      ]);

      const userMap = new Map(userRows.map((r) => [r.date, r.count]));
      const postMap = new Map(postRows.map((r) => [r.date, r.count]));
      const likeMap = new Map(likeRows.map((r) => [r.date, r.count]));

      const stats: DailyStat[] = [];
      for (let i = 0; i < days; i++) {
        const date = new Date(startDate);
        date.setDate(date.getDate() + i);
        const key = date.toISOString().split('T')[0];
        stats.push({
          date: key,
          newUsers: userMap.get(key) ?? 0,
          newPosts: postMap.get(key) ?? 0,
          newLikes: likeMap.get(key) ?? 0,
        });
      }
      return stats;
    } catch (error) {
      this.logger.error(`Error getting daily stats: ${error.message}`);
      throw error;
    }
  }

  private async groupCountsByDay<
    T extends { createdAt: Date; deletedAt?: Date | null },
  >(
    repo: Repository<T>,
    alias: string,
    startDate: Date,
  ): Promise<{ date: string; count: number }[]> {
    const rows = await repo
      .createQueryBuilder(alias)
      .select(`DATE(${alias}.createdAt)`, 'date')
      .addSelect('COUNT(*)', 'count')
      .where(`${alias}.createdAt >= :startDate`, { startDate })
      .andWhere(`${alias}.deletedAt IS NULL`)
      .groupBy('date')
      .getRawMany<{ date: string; count: string }>();
    return rows.map((r) => ({
      date: new Date(r.date).toISOString().split('T')[0],
      count: Number(r.count),
    }));
  }
}
