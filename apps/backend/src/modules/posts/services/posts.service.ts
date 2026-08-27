import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Inject,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Post, PostVisibility } from '../entities/post.entity';
import {
  DataSource,
  OptimisticLockVersionMismatchError,
  Repository,
} from 'typeorm';
import { AuditLogService } from '../../../common/services/audit.service';
import { CreatePostDto } from '../dto/create-post.dto';
import { UpdatePostDto } from '../dto/update-post.dto';
import { CloudinaryService } from '../../../common/cloudinary/cloudinary.service';
import { Media } from '../entities/media.entity';
import { User } from '../../auth/entities/user.entity';
import { AuditAction, AuditResource } from '../../../common/enums/audit.enums';
import { plainToInstance } from 'class-transformer';
import { PostResponseDto } from '../dto/post-response.dto';
import { HashtagService } from './hashtag.service';
import { MentionService } from './mention.service';
import { Follow } from '../../users/follow/entities/follow.entity';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { NotificationsService } from '../../notifications/services/notifications.service';
import type { Cache } from 'cache-manager';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { PostStatusService } from './post-status.service';
import type { Cursor, CursorPage, EditSpec, MediaMeta } from '@echo/shared';
import { MediaResponseDto } from '../dto/media-response.dto';
import { RedisService } from '../../../common/redis/redis.service';
import {
  applyCreatedAtCursor,
  buildCursorPage,
  decodeRequestCursor,
} from '../../../common/pagination/apply-cursor';

@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);

  constructor(
    //* Repositories
    @InjectRepository(Post) private readonly postRepo: Repository<Post>,
    @InjectRepository(Media) private readonly mediaRepo: Repository<Media>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Follow) private readonly followRepo: Repository<Follow>,

    //* Services
    private readonly auditService: AuditLogService,
    private readonly postStatusService: PostStatusService,
    private readonly cloudinary: CloudinaryService,
    private readonly dataSource: DataSource,
    private readonly hashTagService: HashtagService,
    private readonly mentionService: MentionService,
    private readonly notificationService: NotificationsService,
    private readonly redisService: RedisService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
  ) {}

  //TODO ==================== CREATE POST ====================
  async createPost(
    userId: string,
    cdto: CreatePostDto,
    ip?: string,
    userAgent?: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let verifiedMedia: MediaMeta[] = [];
    const editSpecByPublicId = new Map(
      (cdto.media ?? []).map((m) => [m.publicId, m.editSpec ?? null]),
    );

    try {
      //* 1. Verify direct-uploaded media against Cloudinary (never trust client metadata)
      if (cdto.media && cdto.media.length > 0) {
        verifiedMedia = await this.cloudinary.verifyMediaBatch(
          cdto.media.map((m) => m.publicId),
          `echo/posts/${userId}`,
        );
      }

      //* 2. Create and save post
      const post = this.postRepo.create({
        content: cdto.content,
        visibility: cdto.visibility,
        author: { id: userId },
        mediaCount: verifiedMedia.length,
        isSensitive: cdto.isSensitive ?? false,
      });
      const savedPost = await queryRunner.manager.save(Post, post);
      //* 3. Save media entities if files exist
      if (verifiedMedia.length > 0) {
        const mediaEntities = verifiedMedia.map((media) =>
          this.mediaRepo.create({
            mediaUrl: media.url,
            publicId: media.publicId,
            resourceType: media.resourceType,
            width: media.width ?? null,
            height: media.height ?? null,
            durationMs: media.duration
              ? Math.round(media.duration * 1000)
              : null,
            bytes: media.bytes ?? null,
            format: media.format ?? null,
            editSpec: editSpecByPublicId.get(media.publicId) ?? null,
            post: { id: savedPost.id },
          }),
        );
        await queryRunner.manager.save(Media, mediaEntities);
      }
      const postStatus = await this.postStatusService.getPostStatus(
        savedPost.id,
        userId,
        savedPost.authorId,
      );
      //* 4. Commit transaction
      await queryRunner.commitTransaction();
      //* <<<<<<<<<<<< EXTRACT MENTION & HASHTAG >>>>>>>>>>>>>>>>>>>>>>>
      const hashtags = this.hashTagService.extractHashtags(cdto.content);
      const mentions = this.mentionService.extractMentions(cdto.content);
      //*<><><><> Save hashtags and mentions

      if (hashtags.length > 0) {
        await this.hashTagService.createHashtags(hashtags, savedPost.id);
      }

      if (mentions.length > 0) {
        //* Will send notification inside the mention
        await this.mentionService.createMentions(
          mentions,
          savedPost.id,
          userId,
        );
      }
      //* 5. Audit log
      await this.auditService.createLog({
        action: AuditAction.POST_CREATED,
        resource: AuditResource.POST,
        userId,
        ip,
        userAgent,
        metadata: { postId: savedPost.id, mediaCount: verifiedMedia.length },
      });
      //todo =========== find all users that follow this author and send notification
      const followers = await this.followRepo.find({
        where: {
          followingId: userId,
        },
        select: ['followerId'],
      });
      const batchNotifications = followers.map((f) => ({
        type: NotificationType.SYSTEM,
        recipientId: f.followerId,
        actorId: post.authorId,
        postId: post.id,
        metadata: {
          content: post.content,
        },
      }));
      //* Send notification to all the followers
      await this.notificationService.createBatchNotifications(
        batchNotifications,
      );
      //* 6. Transform & Return post with relations
      const postWithRelations = await this.getPostWithRelations(savedPost.id);
      return {
        post: {
          ...plainToInstance(PostResponseDto, postWithRelations, {
            excludeExtraneousValues: true,
          }),
          ...postStatus,
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();

      //* 7. Cleanup verified-but-orphaned assets if the DB transaction failed
      if (verifiedMedia.length > 0) {
        await Promise.allSettled(
          verifiedMedia.map((m) =>
            this.cloudinary.deleteFile(m.publicId, m.resourceType),
          ),
        );
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET SINGLE POST ====================
  async getPost(
    postId: string,
    viewerId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    //* Cache holds only viewer-independent content — viewer status (like/bookmark/etc.) is
    //* always computed live so an edit invalidates with a single key, no per-viewer guesswork.
    const cachedKey = `post:${postId}`;
    let post =
      await this.cacheManager.get<
        Awaited<ReturnType<PostsService['getPostWithRelations']>>
      >(cachedKey);
    let fromCache = true;

    if (!post) {
      fromCache = false;
      post = await this.getPostWithRelations(postId);
      if (!post) throw new NotFoundException('Post not found');
    }

    //* Validate post visibility
    const canView = await this.validatePostVisibility(post, viewerId);
    if (!canView) throw new ForbiddenException('You cannot view this post');

    //* Buffer the view (skips self-views internally) instead of a per-request DB write
    this.bufferViewIncrement(postId, viewerId, post.authorId);

    //* Audit log view
    await this.auditService.createLog({
      action: AuditAction.POST_VIEWED,
      resource: AuditResource.POST,
      userId: viewerId,
      ip,
      userAgent,
      metadata: { postId, source: fromCache ? 'cache' : 'db' },
    });

    if (!fromCache) {
      await this.cacheManager.set(cachedKey, post, 60_000);
    }

    const postStatus = await this.postStatusService.getPostStatus(
      postId,
      viewerId,
      post.authorId,
    );
    return {
      ...plainToInstance(PostResponseDto, post, {
        excludeExtraneousValues: true,
      }),
      ...postStatus,
    };
  }

  //TODO ==================== UPDATE POST ====================
  async updatePost(
    postId: string,
    userId: string,
    udto: UpdatePostDto,
    ip?: string,
    userAgent?: string,
  ) {
    //* 1. Find post and verify ownership
    const post = await this.checkPostPermissions(postId, userId);
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let verifiedMedia: MediaMeta[] = [];
    let finalMediaCount = post.mediaCount;

    try {
      //* 2. Diff media: only touch what actually changed (POST-2 — no delete-all-on-any-edit)
      if (udto.keepMediaIds || udto.addMedia) {
        const existingMedia = await this.mediaRepo.find({
          where: { post: { id: postId } },
        });
        const keepMediaIds =
          udto.keepMediaIds ?? existingMedia.map((m) => m.id);
        const existingIds = new Set(existingMedia.map((m) => m.id));

        //* Crash-early: reject a keepMediaIds entry that doesn't belong to this post rather
        //* than silently dropping it.
        for (const id of keepMediaIds) {
          if (!existingIds.has(id)) {
            throw new BadRequestException(
              `Media ${id} is not attached to this post`,
            );
          }
        }

        const toDelete = existingMedia.filter(
          (m) => !keepMediaIds.includes(m.id),
        );
        if (toDelete.length > 0) {
          await Promise.allSettled(
            toDelete.map((m) =>
              this.cloudinary.deleteFile(m.publicId, m.resourceType),
            ),
          );
          await queryRunner.manager.delete(
            Media,
            toDelete.map((m) => m.id),
          );
        }

        let created: Media[] = [];
        if (udto.addMedia && udto.addMedia.length > 0) {
          const editSpecByPublicId = new Map(
            udto.addMedia.map((m) => [m.publicId, m.editSpec ?? null]),
          );
          verifiedMedia = await this.cloudinary.verifyMediaBatch(
            udto.addMedia.map((m) => m.publicId),
            `echo/posts/${userId}`,
          );
          const newMedia = verifiedMedia.map((media) =>
            this.mediaRepo.create({
              mediaUrl: media.url,
              publicId: media.publicId,
              resourceType: media.resourceType,
              width: media.width ?? null,
              height: media.height ?? null,
              durationMs: media.duration
                ? Math.round(media.duration * 1000)
                : null,
              bytes: media.bytes ?? null,
              format: media.format ?? null,
              editSpec: editSpecByPublicId.get(media.publicId) ?? null,
              post: { id: postId },
            }),
          );
          created = await queryRunner.manager.save(Media, newMedia);
        }

        finalMediaCount = keepMediaIds.length + created.length;
      }

      //* 3. Update post fields via save() (not update()) so the @VersionColumn optimistic
      //*    lock actually fires on a stale concurrent edit.
      post.content = udto.content ?? post.content;
      post.visibility = udto.visibility ?? post.visibility;
      post.isSensitive = udto.isSensitive ?? post.isSensitive;
      post.mediaCount = finalMediaCount;
      await queryRunner.manager.save(Post, post);

      //* 3.1. Re-extract hashtags and mentions if content changed
      if (udto.content) {
        await this.hashTagService.deletePostHashtags(postId, queryRunner);
        await this.mentionService.deletePostMentions(postId, queryRunner);

        const newHashtags = this.hashTagService.extractHashtags(udto.content);
        const newMentions = this.mentionService.extractMentions(udto.content);

        if (newHashtags.length > 0) {
          await this.hashTagService.createHashtags(newHashtags, postId);
        }
        if (newMentions.length > 0) {
          await this.mentionService.createMentions(newMentions, postId, userId);
        }
      }
      await queryRunner.commitTransaction();

      //* 4. Invalidate the response cache — true invalidation now that content lives
      //*    under a viewer-independent key.
      await this.cacheManager.del(`post:${postId}`);
      await this.cacheManager.del(
        `userposts:${post.author.username}:viewer:${userId}`,
      );

      //* 5. Audit log
      await this.auditService.createLog({
        action: AuditAction.POST_UPDATED,
        resource: AuditResource.POST,
        userId,
        ip,
        userAgent,
        metadata: { postId, changes: Object.keys(udto) },
      });
      const finalPost = await this.getPostWithRelations(postId);
      const postStatus = await this.postStatusService.getPostStatus(
        postId,
        userId,
        post.authorId,
      );
      return {
        post: {
          ...plainToInstance(PostResponseDto, finalPost, {
            excludeExtraneousValues: true,
          }),
          ...postStatus,
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();

      //* Cleanup verified-but-orphaned assets if the DB transaction failed
      if (verifiedMedia.length > 0) {
        await Promise.allSettled(
          verifiedMedia.map((m) =>
            this.cloudinary.deleteFile(m.publicId, m.resourceType),
          ),
        );
      }
      if (error instanceof OptimisticLockVersionMismatchError) {
        throw new ConflictException(
          'This post was changed by another request — refetch and retry',
        );
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== UPDATE MEDIA EDIT SPEC ====================
  async updateMediaEditSpec(
    postId: string,
    mediaId: string,
    userId: string,
    editSpec: EditSpec | null,
  ) {
    //* 1. Verify post ownership
    await this.checkPostPermissions(postId, userId);

    //* 2. Confirm the media row actually belongs to this post
    const media = await this.mediaRepo.findOne({
      where: { id: mediaId, post: { id: postId } },
    });
    if (!media) throw new NotFoundException('Media not found');

    //* 3. editSpec is already schema-validated at the DTO boundary (bounded
    //*    numbers + closed filter enum) — safe to persist directly.
    await this.mediaRepo.update(mediaId, { editSpec });
    await this.cacheManager.del(`post:${postId}`);

    const updated = await this.mediaRepo.findOneBy({ id: mediaId });
    return plainToInstance(MediaResponseDto, updated, {
      excludeExtraneousValues: true,
    });
  }

  //TODO ==================== DELETE POST ====================
  async deletePost(
    postId: string,
    userId: string,
    ip?: string,
    userAgent?: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 1. Find post and verify ownership
      const post = await this.postRepo.findOne({
        where: { id: postId },
        relations: ['author', 'media'],
      });
      if (!post) throw new NotFoundException('Post not found');
      if (post.author.id !== userId)
        throw new ForbiddenException('Not your post');

      //* 2. Delete media from Cloudinary
      if (post.media?.length > 0) {
        await Promise.allSettled(
          post.media.map((media) =>
            this.cloudinary.deleteFile(media.publicId, media.resourceType),
          ),
        );
      }

      //* 3. Soft delete post
      await queryRunner.manager.softDelete(Post, postId);
      await queryRunner.commitTransaction();

      //* 4. Invalidate the response cache
      await this.cacheManager.del(`post:${postId}`);
      await this.cacheManager.del(
        `userposts:${post.author.username}:viewer:${userId}`,
      );

      //* 5. Audit log
      await this.auditService.createLog({
        action: AuditAction.POST_DELETED,
        resource: AuditResource.POST,
        userId,
        ip,
        userAgent,
        metadata: { postId, mediaCount: post.media?.length || 0 },
      });

      return { message: 'Post deleted successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET USER POSTS ====================
  async getUserPosts(
    username: string,
    cursor: string | undefined,
    limit: number = 20,
    viewerId?: string,
    ip?: string,
    userAgent?: string,
  ): Promise<CursorPage<PostResponseDto>> {
    //* 1. Find user
    const user = await this.userRepo.findOne({ where: { username } });
    if (!user) throw new NotFoundException('User not found');

    const decodedCursor = decodeRequestCursor<Cursor>(cursor);

    //* 2. Build query based on visibility
    const query = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.authorId = :userId', { userId: user.id })
      .andWhere('post.deletedAt IS NULL');

    //* 3. Apply privacy filters
    if (viewerId !== user.id) {
      query.andWhere(
        '(post.visibility = :public OR post.visibility = :followers)',
        {
          public: 'public',
          followers: 'followers',
        },
      );
    }

    applyCreatedAtCursor(query, 'post', decodedCursor, limit);
    const posts = await query.getMany();

    //* 4. Get post status for all posts (bulk — no per-post query)
    const postsInfo = posts.map((post) => ({
      postId: post.id,
      authorId: post.authorId,
    }));
    for (const info of postsInfo) {
      this.bufferViewIncrement(info.postId, viewerId, info.authorId);
    }
    const statusMap = await this.postStatusService.getPostsStatus(
      postsInfo,
      viewerId,
    );
    //* 5.Map posts with their status
    const postsWithStatus = posts.map((post) => ({
      ...post,
      ...statusMap[post.id],
    }));

    //* 6. Audit log
    await this.auditService.createLog({
      action: AuditAction.POST_VIEWED,
      resource: AuditResource.POST,
      userId: viewerId,
      ip,
      userAgent,
      metadata: { targetUsername: username, cursor, limit },
    });

    return buildCursorPage(
      postsWithStatus,
      limit,
      (post) =>
        plainToInstance(PostResponseDto, post, {
          excludeExtraneousValues: true,
        }),
      (post) => ({ createdAt: post.createdAt.toISOString(), id: post.id }),
    );
  }

  //? ==================== UTILITY METHODS ====================

  //* Get post with all relations
  private async getPostWithRelations(postId: string) {
    return this.postRepo.findOne({
      where: { id: postId },
      relations: ['author', 'media'],
      order: { media: { createdAt: 'DESC' } },
    });
  }

  //* Buffer a view impression in Redis (flushed to Postgres in bulk by FlushViewCountsTask).
  //* Never counts the author viewing their own post/list.
  private bufferViewIncrement(
    postId: string,
    viewerId: string | undefined,
    authorId: string,
  ): void {
    if (viewerId && viewerId === authorId) return;
    this.redisService
      .incrby(`viewbuf:${postId}`, 1)
      .then(() => this.redisService.sadd('viewbuf:dirty', postId))
      .catch((error) =>
        this.logger.warn(`Failed to buffer view for post ${postId}`, error),
      );
  }

  //* Validate post visibility
  private async validatePostVisibility(
    post: Post,
    viewerId?: string,
  ): Promise<boolean> {
    if (post.visibility === PostVisibility.PUBLIC) return true;
    if (!viewerId) return false;
    if (post.author.id === viewerId) return true;
    if (post.visibility === PostVisibility.FOLLOWERS) {
      const isFollowing = await this.followRepo
        .createQueryBuilder('f')
        .where('f.followerId = :viewerId', { viewerId })
        .andWhere('f.followingId = :authorId', { authorId: post.author.id })
        .getCount();
      return isFollowing > 0;
    }
    return false;
  }

  //* Check post permissions for update/delete
  private async checkPostPermissions(postId: string, userId: string) {
    const post = await this.postRepo.findOne({
      where: { id: postId },
      relations: ['author'],
    });
    if (!post) throw new NotFoundException('Post not found');
    if (post.author.id !== userId)
      throw new ForbiddenException('Not your post');
    return post;
  }
}
