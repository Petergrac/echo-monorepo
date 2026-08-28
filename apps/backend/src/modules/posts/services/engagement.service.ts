import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { isUniqueViolation } from '../../../common/utils/db-errors';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, QueryRunner, Repository } from 'typeorm';
import { CloudinaryService } from '../../../common/cloudinary/cloudinary.service';
import { Bookmark } from '../entities/bookmark.entity';
import { Reply } from '../entities/reply.entity';
import { Repost } from '../entities/repost.entity';
import { Post } from '../entities/post.entity';
import { Media } from '../entities/media.entity';
import { CreateReplyDto, UpdateReplyDto } from '../dto/create-reply.dto';
import { CreateRepostDto } from '../dto/create-repost.dto';
import { Like } from '../entities/post-like.entity';
import { plainToInstance } from 'class-transformer';
import { PostResponseDto } from '../dto/post-response.dto';
import { UserResponseDto } from '../../auth/dto/user-response.dto';
import { ReplyResponseDto } from '../dto/reply-response.dto';
import { MentionService } from './mention.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { HashtagService } from './hashtag.service';
import { PostStatusService } from './post-status.service';
import { CacheService } from '../../../common/services/cache.service';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import { MediaMeta } from '@echo/shared';

@Injectable()
export class EngagementService {
  private readonly logger = new Logger(EngagementService.name);

  constructor(
    //* Repositories
    @InjectRepository(Like) private readonly likeRepo: Repository<Like>,
    @InjectRepository(Bookmark)
    private readonly bookmarkRepo: Repository<Bookmark>,
    @InjectRepository(Reply) private readonly replyRepo: Repository<Reply>,
    @InjectRepository(Repost) private readonly repostRepo: Repository<Repost>,
    @InjectRepository(Post) private readonly postRepo: Repository<Post>,
    @InjectRepository(Media) private readonly mediaRepo: Repository<Media>,
    private readonly cacheService: CacheService,

    //* Services
    private readonly cloudinary: CloudinaryService,
    private readonly dataSource: DataSource,
    private readonly mentionService: MentionService,
    private readonly notificationService: NotificationsService,
    private readonly hashTagService: HashtagService,
    private readonly postStatusService: PostStatusService,
  ) {}

  //TODO ==================== TOGGLE LIKE ====================
  async toggleLike(postId: string, userId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 0.Invalidate the cached post (likeCount is part of the cached response) and
      //*   bump the post_likes/user_likes list versions — either branch (like or
      //*   unlike) changes both lists' membership.
      await this.cacheService.del(`post:${postId}`);
      await this.cacheService.bumpVersion(`post_likes:v:${postId}`);
      await this.cacheService.bumpVersion(`user_likes:v:${userId}`);
      //* 1. Check if post exists — authorId is a plain column, no author join needed.
      const post = await this.postRepo.findOne({
        where: { id: postId },
        select: { id: true, authorId: true },
      });
      if (!post) throw new NotFoundException('Post not found');
      //* 2. Check for existing like
      const existingLike = await this.likeRepo.findOne({
        where: { post: { id: postId }, user: { id: userId } },
        withDeleted: true,
      });

      let action: 'LIKED' | 'UNLIKED';

      if (existingLike && !existingLike.deletedAt) {
        //* 3. Unlike - soft delete existing like
        await queryRunner.manager.softDelete(Like, existingLike.id);
        await queryRunner.manager.decrement(
          Post,
          { id: postId },
          'likeCount',
          1,
        );
        action = 'UNLIKED';
      } else if (existingLike && existingLike.deletedAt) {
        //* 4. Restore like
        await queryRunner.manager.restore(Like, existingLike.id);
        await queryRunner.manager.increment(
          Post,
          { id: postId },
          'likeCount',
          1,
        );
        action = 'LIKED';
      } else {
        //* 5. Create new like. The (post, user) unique index is the idempotency key
        //*    (DDIA reliability) — see the outer catch for how a lost insert race
        //*    still resolves to a coherent result instead of a raw 500.
        const newLike = this.likeRepo.create({
          post: { id: postId },
          user: { id: userId },
        });
        await queryRunner.manager.save(Like, newLike);
        await queryRunner.manager.increment(
          Post,
          { id: postId },
          'likeCount',
          1,
        );
        action = 'LIKED';
      }

      await queryRunner.commitTransaction();

      //* 6. Send notification + audit log — off the request path, after commit
      //*    (neither was ever transactionally tied to the queryRunner anyway).
      if (action === 'LIKED') {
        await this.notificationService.enqueueSingle({
          type: NotificationType.LIKE,
          recipientId: post.authorId,
          actorId: userId,
          postId: postId,
        });
      }

      return { status: action, postId };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      //* Lost the (post, user) unique-index insert race to a concurrent duplicate
      //* request — that request's like already committed. Idempotent no-op, not an error.
      if (isUniqueViolation(error)) {
        return { status: 'LIKED' as const, postId };
      }
      this.logger.error('Error toggling like', error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET POST LIKES ====================
  async getPostLikes(postId: string, page: number = 1, limit: number = 20) {
    //* 1. Check if post exists
    const post = await this.postRepo.findOneBy({ id: postId });
    if (!post) throw new NotFoundException('Post not found');

    //* 2. Get paginated likes with user details (version-invalidated: toggleLike bumps
    //*    post_likes:v:{postId} instead of this method having to know about the write)
    return this.cacheService.getOrSetVersioned(
      `post_likes:${postId}:p${page}:l${limit}`,
      `post_likes:v:${postId}`,
      300,
      async () => {
        const [likes, total] = await this.likeRepo.findAndCount({
          where: { post: { id: postId } },
          relations: ['user'],
          order: { createdAt: 'DESC' },
          skip: (page - 1) * limit,
          take: limit,
        });
        return {
          likes: plainToInstance(
            UserResponseDto,
            likes.map((like) => like.user),
            {
              excludeExtraneousValues: true,
              exposeUnsetFields: false,
            },
          ),
          pagination: buildPageMeta({ page, limit, total }),
        };
      },
    );
  }

  //TODO ==================== GET USER LIKED POSTS ====================
  async getUserLikedPosts(
    userId: string,
    page: number = 1,
    limit: number = 20,
  ) {
    //* 1.Get all liked posts by this user — cached (version-invalidated by toggleLike).
    //*   Viewer status (hasLiked/hasBookmarked/etc.) is deliberately NOT part of the
    //*   cached blob — it's always computed live, same reasoning as post-status.service.ts.
    const { items, total } = await this.cacheService.getOrSetVersioned(
      `user_likes:${userId}:p${page}:l${limit}`,
      `user_likes:v:${userId}`,
      300,
      async () => {
        const [likes, likeTotal] = await this.likeRepo.findAndCount({
          where: { user: { id: userId }, post: { id: Not(IsNull()) } },
          relations: ['post', 'post.author', 'post.media'],
          order: { createdAt: 'DESC' },
          skip: (page - 1) * limit,
          take: limit,
        });
        return {
          total: likeTotal,
          items: likes.map((like) => ({
            post: plainToInstance(PostResponseDto, like.post, {
              excludeExtraneousValues: true,
            }),
            postId: like.post.id,
            authorId: like.post.authorId,
            likedAt: like.createdAt,
          })),
        };
      },
    );

    //* 2.Get post status for all liked posts (always live)
    const statusMap = await this.postStatusService.getPostsStatus(
      items.map((item) => ({ postId: item.postId, authorId: item.authorId })),
      userId,
    );

    const posts = items.map((item) => ({
      ...item.post,
      ...(statusMap[item.postId] || {
        hasLiked: true,
        hasBookmarked: false,
        hasReposted: false,
        hasReplied: false,
        isFollowingAuthor: false,
      }),
      likedAt: item.likedAt, //? Include when user liked it
    }));

    return {
      posts,
      likeCount: total,
      pagination: buildPageMeta({ page, limit, total }),
    };
  }

  //TODO ==================== TOGGLE BOOKMARK ====================
  async toggleBookmark(postId: string, userId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      //* 0.Invalidate the cached post and bump the bookmark list version.
      await this.cacheService.del(`post:${postId}`);
      await this.cacheService.bumpVersion(`user_bookmarks:v:${userId}`);
      //* 1. Check if post exists — authorId isn't used here (bookmarks don't notify).
      const post = await this.postRepo.findOne({
        where: { id: postId },
        select: { id: true },
      });
      if (!post) throw new NotFoundException('Post not found');
      //* 2. Check for existing bookmark
      const existingBookmark = await this.bookmarkRepo.findOne({
        where: { post: { id: postId }, user: { id: userId } },
        withDeleted: true,
      });

      let action: 'BOOKMARKED' | 'UNBOOKMARKED';

      if (existingBookmark && !existingBookmark.deletedAt) {
        //* 3. Remove bookmark
        await queryRunner.manager.softDelete(Bookmark, existingBookmark.id);
        action = 'UNBOOKMARKED';
      } else if (existingBookmark && existingBookmark.deletedAt) {
        //* 4. Restore bookmark
        await queryRunner.manager.restore(Bookmark, existingBookmark.id);
        action = 'BOOKMARKED';
      } else {
        //* 5. Create new bookmark. The (post, user) unique index is the idempotency key.
        const newBookmark = this.bookmarkRepo.create({
          post: { id: postId },
          user: { id: userId },
        });
        await queryRunner.manager.save(Bookmark, newBookmark);
        action = 'BOOKMARKED';
      }

      await queryRunner.commitTransaction();

      return { status: action, postId };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      //* Lost the unique-index insert race to a concurrent duplicate request.
      if (isUniqueViolation(error)) {
        return { status: 'BOOKMARKED' as const, postId };
      }
      this.logger.error('Error toggling bookmark', error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET USER BOOKMARKS ====================
  async getUserBookmarks(userId: string, page: number = 1, limit: number = 5) {
    try {
      //* 1.Get bookmarks and total count — cached (version-invalidated by
      //*   toggleBookmark). Viewer status stays live, same reasoning throughout.
      const { items, total } = await this.cacheService.getOrSetVersioned(
        `user_bookmarks:${userId}:p${page}:l${limit}`,
        `user_bookmarks:v:${userId}`,
        300,
        async () => {
          const [bookmarks, bookmarkTotal] =
            await this.bookmarkRepo.findAndCount({
              where: { user: { id: userId }, post: { id: Not(IsNull()) } },
              relations: ['post', 'post.author', 'post.media'],
              order: { createdAt: 'DESC' },
              skip: (page - 1) * limit,
              take: limit,
            });
          return {
            total: bookmarkTotal,
            items: bookmarks.map((bookmark) => ({
              post: plainToInstance(PostResponseDto, bookmark.post, {
                excludeExtraneousValues: true,
                exposeUnsetFields: false,
              }),
              postId: bookmark.postId,
              authorId: bookmark.post.authorId,
              bookmarkedAt: bookmark.createdAt,
            })),
          };
        },
      );

      //* 2.Get post status for all bookmarked posts (always live)
      const statusMap = await this.postStatusService.getPostsStatus(
        items.map((item) => ({ postId: item.postId, authorId: item.authorId })),
        userId,
      );

      const posts = items.map((item) => ({
        ...item.post,
        ...(statusMap[item.postId] || {
          hasLiked: false,
          hasBookmarked: true,
          hasReposted: false,
          hasReplied: false,
          isFollowingAuthor: false,
        }),
        bookmarkedAt: item.bookmarkedAt, //? Include when user bookmarked it
      }));
      return {
        posts,
        bookmarkCount: total,
        pagination: buildPageMeta({ page, limit, total }),
      };
    } catch (error) {
      this.logger.error('Error getting user bookmarks', error);
      throw error;
    }
  }

  //TODO ==================== PRIVATE HELPER FUNCTIONS ====================

  /**
   *todo-> Delete files from Cloudinary
   */
  private async deleteFilesFromCloudinary(
    uploadedMedia: { publicId: string; resourceType: string }[],
  ) {
    if (!uploadedMedia || uploadedMedia.length === 0) return;

    await Promise.allSettled(
      uploadedMedia.map((m) =>
        this.cloudinary.deleteFile(m.publicId, m.resourceType),
      ),
    );
  }

  /**
   *todo-----> Save media entities to database
   */
  private async saveMediaEntities(
    queryRunner: QueryRunner,
    verifiedMedia: MediaMeta[],
    replyId: string,
  ) {
    if (!verifiedMedia || verifiedMedia.length === 0) return;

    const mediaEntities = verifiedMedia.map((media) =>
      this.mediaRepo.create({
        mediaUrl: media.url,
        publicId: media.publicId,
        resourceType: media.resourceType,
        width: media.width ?? null,
        height: media.height ?? null,
        durationMs: media.duration ? Math.round(media.duration * 1000) : null,
        bytes: media.bytes ?? null,
        format: media.format ?? null,
        reply: { id: replyId },
      }),
    );
    await queryRunner.manager.save(Media, mediaEntities);
  }

  /**
   *todo=> Update reply count for parent reply or post
   */
  private async updateReplyCount(
    queryRunner: QueryRunner,
    postId: string,
    parentReplyId: string | undefined,
    increment: number,
  ) {
    if (parentReplyId) {
      await queryRunner.manager.increment(
        Reply,
        { id: parentReplyId },
        'replyCount',
        increment,
      );
    } else {
      await queryRunner.manager.increment(
        Post,
        { id: postId },
        'replyCount',
        increment,
      );
    }
  }

  /**
   *todo===> Process mentions and hashtags from content
   */
  private async processMentionsAndHashtags(
    content: string | undefined,
    postId: string,
    userId: string,
    replyId: string,
  ) {
    if (!content) return;

    const hashtags = this.hashTagService.extractHashtags(content);
    const mentions = this.mentionService.extractMentions(content);

    if (hashtags.length > 0) {
      await this.hashTagService.createHashtags(hashtags, postId);
    }

    if (mentions.length > 0) {
      await this.mentionService.createMentions(
        mentions,
        postId,
        userId,
        replyId,
      );
    }
  }

  /**
   *todo========> Delete old media and verify new media for reply update
   */
  private async updateReplyMedia(
    queryRunner: QueryRunner,
    originalMedia: Media[],
    newMedia: { publicId: string }[] | undefined,
    userId: string,
  ) {
    if (newMedia && newMedia.length > 0) {
      const verifiedMedia = await this.cloudinary.verifyMediaBatch(
        newMedia.map((m) => m.publicId),
        `echo/posts/${userId}`,
      );

      if (originalMedia.length > 0) {
        const allDeletePromises = originalMedia.flatMap((media) => [
          queryRunner.manager.softDelete(Media, { id: media.id }),
          this.cloudinary.deleteFile(media.publicId, media.resourceType),
        ]);
        await Promise.allSettled(allDeletePromises);
      }

      return verifiedMedia;
    }

    return [];
  }

  //TODO ==================== CREATE REPLY ====================
  async createReply(
    postId: string,
    userId: string,
    createReplyDto: CreateReplyDto,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let uploadedResponse: MediaMeta[] = [];

    try {
      //* 0.Invalidate the cached post
      await this.cacheService.del(`post:${postId}`);
      //* 1. Check if post exists — authorId is a plain column, no author join needed.
      const post = await this.postRepo.findOne({
        where: { id: postId },
        select: { id: true, authorId: true },
      });
      if (!post) throw new NotFoundException('Post not found');
      //* 2. Validate parent reply if provided
      if (createReplyDto.parentReplyId) {
        const parentReply = await this.replyRepo.findOneBy({
          id: createReplyDto.parentReplyId,
        });
        if (!parentReply) throw new NotFoundException('Parent reply not found');
      }

      //* 3. Validate content/media
      if (!createReplyDto.content && !createReplyDto.media?.length)
        throw new BadRequestException('Content or image should exist');

      //* 4. Verify direct-uploaded media against Cloudinary if provided
      if (createReplyDto.media?.length) {
        uploadedResponse = await this.cloudinary.verifyMediaBatch(
          createReplyDto.media.map((m) => m.publicId),
          `echo/posts/${userId}`,
        );
      }

      //* 5. Create and save reply
      const reply = this.replyRepo.create({
        content: createReplyDto.content,
        post: { id: postId },
        author: { id: userId },
        parentReply: createReplyDto.parentReplyId
          ? { id: createReplyDto.parentReplyId }
          : undefined,
      });
      const savedReply = await queryRunner.manager.save(Reply, reply);

      //* 6. Save media
      await this.saveMediaEntities(
        queryRunner,
        uploadedResponse,
        savedReply.id,
      );

      //* 7. Update reply counts
      await this.updateReplyCount(
        queryRunner,
        postId,
        createReplyDto.parentReplyId,
        1,
      );

      await queryRunner.commitTransaction();

      //* 7.1 Bump reply list versions — top-level replies invalidate the post's reply
      //*     list, nested replies also invalidate their parent's reply-replies list.
      await this.cacheService.bumpVersion(`post_replies:v:${postId}`);
      if (createReplyDto.parentReplyId) {
        await this.cacheService.bumpVersion(
          `reply_replies:v:${createReplyDto.parentReplyId}`,
        );
      }

      //* 8. Send notification
      await this.notificationService.enqueueSingle({
        type: NotificationType.REPLY,
        recipientId: post.authorId,
        actorId: userId,
        postId: postId,
        replyId: savedReply.id,
        metadata: { content: savedReply.content },
      });

      //* 9. Process mentions and hashtags
      await this.processMentionsAndHashtags(
        createReplyDto.content,
        postId,
        userId,
        savedReply.id,
      );

      const replyWithRelation = await this.getReplyWithRelations(savedReply.id);

      return plainToInstance(ReplyResponseDto, replyWithRelation, {
        excludeExtraneousValues: true,
        exposeUnsetFields: false,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await this.deleteFilesFromCloudinary(uploadedResponse);
      this.logger.error(error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
  /**
   * Update existing reply
   */
  async patchReply(
    postId: string,
    userId: string,
    updateDto: UpdateReplyDto,
    replyId: string,
  ) {
    const queryRunner = this.dataSource.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let uploadedResponse: MediaMeta[] = [];

    try {
      //* 1. Check if reply exists
      const originalReply = await this.replyRepo.findOne({
        where: { id: replyId },
        select: { id: true, authorId: true, media: true },
        relations: ['media'],
      });
      if (!originalReply) throw new NotFoundException('Reply not found');

      //* 2. Check if post exists
      const post = await this.postRepo.findOne({
        where: { id: postId },
        select: { id: true, authorId: true },
      });
      if (!post) throw new NotFoundException('Post not found');
      //* 3. Validate parent reply if provided
      if (updateDto.parentReplyId) {
        const parentReply = await this.replyRepo.findOneBy({
          id: updateDto.parentReplyId,
        });
        if (!parentReply) throw new NotFoundException('Parent reply not found');
      }

      //* 4. Validate content/media
      if (!updateDto.content?.trim() && !updateDto.media?.length)
        throw new BadRequestException('Content or File is needed');

      //* 5. Update media (verify new, delete old)
      uploadedResponse = await this.updateReplyMedia(
        queryRunner,
        originalReply.media,
        updateDto.media,
        userId,
      );

      //* 6. Update reply
      const reply = this.replyRepo.create({
        content: updateDto.content,
        parentReply: updateDto.parentReplyId
          ? { id: updateDto.parentReplyId }
          : undefined,
        post: { id: postId },
        author: { id: userId },
      });
      await queryRunner.manager.update(Reply, { id: replyId }, reply);

      const updatedReply = await this.replyRepo.findOne({
        where: { id: replyId },
      });
      if (!updatedReply)
        throw new ConflictException('Reply could not be updated');

      //* 7. Save new media
      await this.saveMediaEntities(
        queryRunner,
        uploadedResponse,
        updatedReply.id,
      );

      await queryRunner.commitTransaction();

      //* 7.1 Bump reply list versions.
      await this.cacheService.bumpVersion(`post_replies:v:${postId}`);
      if (updatedReply.parentReplyId) {
        await this.cacheService.bumpVersion(
          `reply_replies:v:${updatedReply.parentReplyId}`,
        );
      }

      //* 8. Send notification
      await this.notificationService.enqueueSingle({
        type: NotificationType.REPLY,
        recipientId: updatedReply.authorId,
        actorId: userId,
        postId: postId,
        replyId: updatedReply.id,
        metadata: { content: updatedReply.content },
      });

      //* 9. Process mentions and hashtags
      await this.processMentionsAndHashtags(
        updateDto.content,
        postId,
        userId,
        updatedReply.id,
      );

      const replyWithRelation = await this.getReplyWithRelations(
        updatedReply.id,
      );

      return plainToInstance(ReplyResponseDto, replyWithRelation, {
        excludeExtraneousValues: true,
        exposeUnsetFields: false,
      });
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await this.deleteFilesFromCloudinary(uploadedResponse);
      this.logger.error(error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET POST REPLIES ====================
  async getPostReplies(postId: string, page: number = 1, limit: number = 20) {
    const post = await this.postRepo.findOneBy({ id: postId });
    if (!post) throw new NotFoundException('Post not found');

    return this.cacheService.getOrSetVersioned(
      `post_replies:${postId}:p${page}:l${limit}`,
      `post_replies:v:${postId}`,
      300,
      async () => {
        const queryBuilder = this.replyRepo
          .createQueryBuilder('reply')
          .leftJoinAndSelect('reply.author', 'author')
          .leftJoinAndSelect('reply.media', 'media')
          //* Sub-query to count direct children
          .loadRelationCountAndMap(
            'reply.directDescendantsCount',
            'reply.replies',
            'children',
            (qb) => qb.where('children.parentReplyId IS NOT NULL'),
          )
          .where('reply.postId = :postId', { postId })
          .andWhere('reply.parentReplyId IS NULL') // Only top-level
          .orderBy('reply.createdAt', 'DESC')
          .skip((page - 1) * limit)
          .take(limit);

        const [replies, total] = await queryBuilder.getManyAndCount();

        const newReplies = plainToInstance(ReplyResponseDto, replies, {
          excludeExtraneousValues: true,
          exposeUnsetFields: false,
        });

        return {
          replies: newReplies,
          pagination: buildPageMeta({ page, limit, total }),
        };
      },
    );
  }

  //TODO ==================== GET REPLY REPLIES ====================
  async getReplyReplies(replyId: string, page: number = 1, limit: number = 20) {
    //* 1. Check if parent reply exists
    const parentReply = await this.replyRepo.findOneBy({ id: replyId });
    if (!parentReply) throw new NotFoundException('Parent reply not found');

    //* 2. Get nested replies with their own child counts
    return this.cacheService.getOrSetVersioned(
      `reply_replies:${replyId}:p${page}:l${limit}`,
      `reply_replies:v:${replyId}`,
      300,
      async () => {
        const queryBuilder = this.replyRepo
          .createQueryBuilder('reply')
          .leftJoinAndSelect('reply.author', 'author')
          .leftJoinAndSelect('reply.media', 'media')
          .loadRelationCountAndMap(
            'reply.directDescendantsCount',
            'reply.replies',
          )
          .where('reply.parentReplyId = :replyId', { replyId })
          .orderBy('reply.createdAt', 'ASC')
          .skip((page - 1) * limit)
          .take(limit);

        const [replies, total] = await queryBuilder.getManyAndCount();

        return {
          replies: plainToInstance(ReplyResponseDto, replies, {
            excludeExtraneousValues: true,
            exposeUnsetFields: true,
          }),
          pagination: buildPageMeta({ page, limit, total }),
        };
      },
    );
  }
  //TODO ==================== DELETE REPLY ====================
  async deleteReply(replyId: string, userId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      //* 1. Find reply and verify ownership
      const reply = await this.replyRepo.findOne({
        where: { id: replyId },
        relations: ['author', 'media', 'post'],
      });
      if (!reply) throw new NotFoundException('Reply not found');
      if (reply.author.id !== userId)
        throw new ForbiddenException('Not your reply');

      //* 2. Delete media from Cloudinary
      if (reply.media?.length > 0) {
        await Promise.allSettled(
          reply.media.map((media) =>
            this.cloudinary.deleteFile(media.publicId, media.resourceType),
          ),
        );
      }

      //* 3. Update reply counts before deletion
      if (reply.parentReplyId) {
        //? Decrement parent reply's replyCount
        await queryRunner.manager.decrement(
          Reply,
          { id: reply.parentReplyId },
          'replyCount',
          1,
        );
      } else {
        //? Decrement post's replyCount for top-level replies
        await queryRunner.manager.decrement(
          Post,
          { id: reply.post.id },
          'replyCount',
          1,
        );
      }

      //* 4. Soft delete reply
      await queryRunner.manager.softDelete(Reply, replyId);
      await queryRunner.commitTransaction();

      //* 5. Bump reply list versions. Always bump the post's reply list — even a
      //*    nested reply's deletion changes its parent's directDescendantsCount
      //*    there — plus the parent's own reply-replies list if this was nested.
      await this.cacheService.bumpVersion(`post_replies:v:${reply.post.id}`);
      if (reply.parentReplyId) {
        await this.cacheService.bumpVersion(
          `reply_replies:v:${reply.parentReplyId}`,
        );
      }

      return { message: 'Reply deleted successfully' };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== CREATE REPOST ====================
  async createRepost(
    postId: string,
    userId: string,
    createRepostDto?: CreateRepostDto,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    //* 0.Invalidate the cached post (repostCount is part of the cached response) and
    //*   bump the post_reposts/user_reposts list versions.
    await this.cacheService.del(`post:${postId}`);
    await this.cacheService.bumpVersion(`post_reposts:v:${postId}`);
    await this.cacheService.bumpVersion(`user_reposts:v:${userId}`);
    try {
      //* 1. Check if post exists — authorId is a plain column, no author join needed.
      const originalPost = await this.postRepo.findOne({
        where: { id: postId },
        select: { id: true, authorId: true },
      });
      if (!originalPost) throw new NotFoundException('Post not found');

      //* 2. Check for existing repost
      const existingRepost = await this.repostRepo.findOne({
        where: {
          originalPost: { id: postId },
          user: { id: userId },
        },
        withDeleted: true,
      });

      let action: 'REPOSTED' | 'UNREPOSTED';

      if (existingRepost && !existingRepost.deletedAt) {
        //* 3. Remove repost & decrement the count
        await queryRunner.manager.softDelete(Repost, existingRepost.id);
        await queryRunner.manager.decrement(
          Post,
          { id: postId },
          'repostCount',
          1,
        );
        action = 'UNREPOSTED';
      } else if (
        existingRepost &&
        existingRepost.deletedAt &&
        createRepostDto?.content
      ) {
        //* 4. Restore & update  repost
        await queryRunner.manager.restore(Repost, existingRepost.id);
        await queryRunner.manager.update(Repost, existingRepost.id, {
          content: createRepostDto.content,
        });
        await queryRunner.manager.increment(
          Post,
          { id: postId },
          'repostCount',
          1,
        );
        action = 'REPOSTED';
      } else if (
        existingRepost &&
        existingRepost.deletedAt &&
        !createRepostDto?.content
      ) {
        //* 4. Restore & update  repost
        await queryRunner.manager.restore(Repost, existingRepost.id);
        await queryRunner.manager.increment(
          Post,
          { id: postId },
          'repostCount',
          1,
        );
        action = 'REPOSTED';
      } else {
        //* 5. Create new repost
        const newRepost = this.repostRepo.create({
          originalPost: { id: postId },
          user: { id: userId },
          content: createRepostDto?.content,
        });
        await queryRunner.manager.save(Repost, newRepost);
        await queryRunner.manager.increment(
          Post,
          { id: postId },
          'repostCount',
          1,
        );
        action = 'REPOSTED';
      }

      await queryRunner.commitTransaction();

      //* 6. Send notification — off the request path, after commit.
      if (action === 'REPOSTED') {
        await this.notificationService.enqueueSingle({
          type: NotificationType.REPOST,
          recipientId: originalPost.authorId,
          actorId: userId,
          postId: postId,
        });
      }

      return { status: action, postId };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      //* Lost the (user, originalPost) unique-index insert race to a concurrent repost.
      if (isUniqueViolation(error)) {
        return { status: 'REPOSTED' as const, postId };
      }
      this.logger.error(error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  //TODO ==================== GET POST REPOSTS ====================
  async getPostReposts(postId: string, page: number = 1, limit: number = 20) {
    //* 1. Check if post exists
    const post = await this.postRepo.findOneBy({ id: postId });
    if (!post) throw new NotFoundException('Post not found');

    //* 2. Get reposts with user details
    return this.cacheService.getOrSetVersioned(
      `post_reposts:${postId}:p${page}:l${limit}`,
      `post_reposts:v:${postId}`,
      300,
      async () => {
        const [reposts, total] = await this.repostRepo.findAndCount({
          where: { originalPost: { id: postId } },
          relations: ['user'],
          order: { createdAt: 'DESC' },
          skip: (page - 1) * limit,
          take: limit,
        });

        return {
          reposts: reposts.map((repost) => ({
            user: plainToInstance(UserResponseDto, repost.user, {
              excludeExtraneousValues: true,
              exposeUnsetFields: false,
            }),
            content: repost.content,
            repostedAt: repost.createdAt,
          })),
          pagination: buildPageMeta({ page, limit, total }),
        };
      },
    );
  }

  //TODO ==================== GET USER REPOSTS ====================
  async getUserReposts(userId: string, page: number = 1, limit: number = 20) {
    try {
      //* Cached (version-invalidated by createRepost). Note: a reposted post's own
      //* delete doesn't bump this — it's accepted as TTL-bounded staleness rather than
      //* fanning out to every reposter on a rare admin/author delete.
      const { items, total } = await this.cacheService.getOrSetVersioned(
        `user_reposts:${userId}:p${page}:l${limit}`,
        `user_reposts:v:${userId}`,
        300,
        async () => {
          const queryBuilder = this.repostRepo
            .createQueryBuilder('repost')
            .leftJoinAndSelect('repost.originalPost', 'originalPost')
            .leftJoinAndSelect('originalPost.author', 'author')
            .leftJoinAndSelect('originalPost.media', 'media')
            .where('repost.userId = :userId', { userId })
            .andWhere('originalPost.id IS NOT NULL')
            .andWhere('originalPost.deletedAt IS NULL') //? Exclude soft-deleted posts
            .orderBy('repost.createdAt', 'DESC')
            .skip((page - 1) * limit)
            .take(limit);

          const [reposts, repostTotal] = await queryBuilder.getManyAndCount();

          return {
            total: repostTotal,
            items: reposts.map((repost) => ({
              post: plainToInstance(PostResponseDto, repost.originalPost, {
                excludeExtraneousValues: true,
                exposeUnsetFields: false,
              }),
              postId: repost.originalPostId,
              authorId: repost.originalPost.authorId,
              repostContent: repost.content,
              repostedAt: repost.createdAt,
            })),
          };
        },
      );

      //* Get post status for all reposted posts (always live)
      const statusMap = await this.postStatusService.getPostsStatus(
        items.map((item) => ({ postId: item.postId, authorId: item.authorId })),
        userId,
      );

      const posts = items.map((item) => ({
        ...item.post,
        ...(statusMap[item.postId] || {
          hasLiked: false,
          hasBookmarked: false,
          hasReposted: true,
          hasReplied: false,
          isFollowingAuthor: false,
        }),
        repostContent: item.repostContent, //? Include repost commentary
        repostedAt: item.repostedAt, //? Include when user reposted it
      }));

      return {
        posts,
        totalReposts: total,
        pagination: buildPageMeta({ page, limit, total }),
      };
    } catch (error) {
      this.logger.error(error);
      throw error;
    }
  }
  //? ==================== UTILITY METHODS ====================

  //* Get reply with all relations
  private async getReplyWithRelations(replyId: string) {
    return this.replyRepo.findOne({
      where: { id: replyId },
      relations: ['author', 'media', 'post'],
      order: { media: { createdAt: 'ASC' } },
    });
  }
}
