/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { Post, PostVisibility } from '../entities/post.entity';
import { User } from '../../auth/entities/user.entity';
import { plainToInstance } from 'class-transformer';
import { PostResponseDto } from '../dto/post-response.dto';
import { PostStatusService } from './post-status.service';
import { Follow } from '../../users/follow/entities/follow.entity';
import { RedisService } from '../../../common/redis/redis.service';
import { CacheService } from '../../../common/services/cache.service';
import type { Cursor, CursorPage, ScoreCursor } from '@echo/shared';
import { encodeCursor } from '@echo/shared';
import {
  applyCreatedAtCursor,
  applyScoreCursor,
  buildCursorPage,
  decodeRequestCursor,
} from '../../../common/pagination/apply-cursor';

interface PostScore {
  post: Post;
  score: number;
  factors: {
    recency: number;
    engagement: number;
    relationship: number;
    content: number;
  };
}

//* Trending's SQL-computed decaying-engagement score, shared by the ORDER BY and the cursor
//* predicate so both apply the exact same expression.
const TRENDING_SCORE_EXPR =
  '(post.likeCount + post.replyCount * 2 + post.repostCount * 1.5) / ' +
  '(EXTRACT(EPOCH FROM (NOW() - post.createdAt)) / 3600 + 2)';

const ALGO_FEED_CANDIDATE_CAP = 200;
const ALGO_FEED_CACHE_TTL_SECONDS = 60;

@Injectable()
export class FeedService {
  private readonly logger = new Logger(FeedService.name);

  constructor(
    @InjectRepository(Post) private readonly postRepo: Repository<Post>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Follow) private readonly followRepo: Repository<Follow>,
    private readonly postStatusService: PostStatusService,
    private readonly redisService: RedisService,
    private readonly cacheService: CacheService,
  ) {}

  //todo ==================== ALGORITHMIC FEED (FOR YOU) ====================
  //* Bounded candidate window (FEED-1): score at most ALGO_FEED_CANDIDATE_CAP candidates once
  //* per cache window, cache the *ranked id list* (not full posts) in Redis, and keyset over
  //* that cached list on subsequent pages/requests — not fetch-all-then-score-all-then-slice
  //* on every page.
  async getAlgorithmicFeed(
    userId: string,
    cursor?: string,
    limit: number = 20,
  ): Promise<CursorPage<PostResponseDto>> {
    const decodedCursor = decodeRequestCursor<{ index: number }>(cursor);
    const startIndex = decodedCursor?.index ?? 0;

    let rankedIds = await this.getCachedRankedFeedIds(userId);
    if (!rankedIds) {
      rankedIds = await this.buildRankedAlgorithmicFeed(userId);
      await this.redisService.set(
        `algofeed:${userId}`,
        JSON.stringify(rankedIds),
        ALGO_FEED_CACHE_TTL_SECONDS,
      );
    }

    const pageIds = rankedIds.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < rankedIds.length;

    if (pageIds.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const posts = await this.postRepo.find({
      where: { id: In(pageIds) },
      relations: ['author', 'media'],
    });
    const postsById = new Map(posts.map((p) => [p.id, p]));
    const orderedPosts = pageIds
      .map((id) => postsById.get(id))
      .filter((p): p is Post => !!p);

    const postInfo = orderedPosts.map((post) => ({
      postId: post.id,
      authorId: post.authorId,
    }));
    for (const info of postInfo) {
      this.bufferViewIncrement(info.postId, userId, info.authorId);
    }
    const statusMap = await this.postStatusService.getPostsStatus(
      postInfo,
      userId,
    );

    const items = orderedPosts.map((post) => ({
      ...plainToInstance(PostResponseDto, post, {
        excludeExtraneousValues: true,
        exposeUnsetFields: false,
      }),
      ...statusMap[post.id],
    }));

    return {
      items,
      nextCursor: hasMore ? encodeCursor({ index: startIndex + limit }) : null,
      hasMore,
    };
  }

  private async getCachedRankedFeedIds(
    userId: string,
  ): Promise<string[] | null> {
    const cached = await this.redisService.get(`algofeed:${userId}`);
    if (!cached) return null;
    try {
      return JSON.parse(cached) as string[];
    } catch {
      return null;
    }
  }

  //* Cache-miss path: bound the candidate pools, score once (batched — no N+1), sort, and
  //* return the ranked id list to be cached by the caller.
  private async buildRankedAlgorithmicFeed(userId: string): Promise<string[]> {
    const perSourceCap = Math.ceil(ALGO_FEED_CANDIDATE_CAP / 4);
    const [followedPosts, trendingPosts, discoverPosts, closeNetworkPosts] =
      await Promise.all([
        this.getFollowedPostsForAlgorithm(userId, perSourceCap * 2),
        this.getTrendingPostsForAlgorithm(userId, perSourceCap),
        this.getDiscoverPostsForAlgorithm(userId, perSourceCap),
        this.getCloseNetworkPosts(userId, perSourceCap),
      ]);

    const allPosts = this.combineAndDeduplicatePosts(
      followedPosts,
      trendingPosts,
      discoverPosts,
      closeNetworkPosts,
    ).slice(0, ALGO_FEED_CANDIDATE_CAP);

    const relationship = await this.batchRelationshipScores(allPosts, userId);
    const scoredPosts = allPosts.map((post) =>
      this.calculateEnhancedPostScore(post, userId, relationship),
    );

    return scoredPosts
      .sort((a, b) => b.score - a.score)
      .map((item) => item.post.id);
  }

  //todo ==================== TRENDING FEED ====================
  //* Score computed and ordered by in SQL over a bounded recent window (FEED-3/FEED-4) —
  //* not fetched-by-recency-then-rescored-in-JS. Paginated with a cursor on (score, id)
  //* rather than (createdAt, id): trending's order is a decaying score, not creation time,
  //* so a recency cursor wouldn't track the actual ordering. Documented deviation from the
  //* phase doc's literal "(createdAt, id)" wording — approved for this endpoint.
  async getTrendingFeed(
    userId: string,
    cursor?: string,
    limit: number = 20,
    timeframe: 'day' | 'week' = 'week',
  ): Promise<CursorPage<PostResponseDto>> {
    //* Query has no viewer-specific filter at all — fully shared across every viewer.
    //* Cache the page (minus per-viewer status) with a short flat TTL; the score is
    //* time-decaying regardless of writes, so TTL — not a version bump — is the
    //* correct invalidation mechanism here.
    const page = await this.cacheService.get<CursorPage<PostResponseDto>>(
      `trending:${timeframe}:${cursor ?? 'first'}:l${limit}`,
    );
    if (page) return this.withLiveStatus(page, userId);

    const timeWindow = new Date();
    timeWindow.setHours(
      timeWindow.getHours() - (timeframe === 'day' ? 24 : 168),
    );
    const decodedCursor = decodeRequestCursor<ScoreCursor>(cursor);

    const qb = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .addSelect(TRENDING_SCORE_EXPR, 'score')
      .where('post.createdAt > :timeWindow', { timeWindow })
      .andWhere('post.visibility = :visibility', { visibility: 'public' })
      .andWhere('post.deletedAt IS NULL');

    applyScoreCursor(qb, TRENDING_SCORE_EXPR, 'post.id', decodedCursor, limit);
    qb.orderBy('score', 'DESC').addOrderBy('post.id', 'DESC');

    const { entities, raw } = await qb.getRawAndEntities();
    const scoreById = new Map<string, number>(
      raw.map((r: { post_id: string; score: string }) => [
        r.post_id,
        Number(r.score),
      ]),
    );

    const rows = entities.map((post) => ({
      post,
      score: scoreById.get(post.id) ?? 0,
    }));

    const freshPage = buildCursorPage(
      rows,
      limit,
      (row) =>
        plainToInstance(PostResponseDto, row.post, {
          excludeExtraneousValues: true,
          exposeUnsetFields: false,
        }),
      (row) => ({ score: row.score, id: row.post.id }),
    );

    await this.cacheService.set(
      `trending:${timeframe}:${cursor ?? 'first'}:l${limit}`,
      freshPage,
      30,
    );

    return this.withLiveStatus(freshPage, userId);
  }

  //todo ==================== DISCOVER FEED ====================
  async getDiscoverFeed(
    userId: string,
    cursor?: string,
    limit: number = 20,
  ): Promise<CursorPage<PostResponseDto>> {
    //* Per-viewer (excludes own posts + followed authors), so no global cache and no
    //* version key — a new public post from anyone would need to bump every other
    //* user's version, which is worse than any fan-out. Short flat TTL instead;
    //* discover staleness is low-stakes.
    const cacheKey = `discover:${userId}:${cursor ?? 'first'}:l${limit}`;
    const cached =
      await this.cacheService.get<CursorPage<PostResponseDto>>(cacheKey);
    if (cached) return this.withLiveStatus(cached, userId);

    const decodedCursor = decodeRequestCursor<Cursor>(cursor);

    const qb = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.authorId != :userId', { userId })
      .andWhere('post.visibility = :visibility', { visibility: 'public' })
      .andWhere('post.deletedAt IS NULL')
      .andWhere(
        `post.authorId NOT IN (
          SELECT following_id FROM follows
          WHERE follower_id = :userId AND deleted_at IS NULL
        )`,
        { userId },
      );

    applyCreatedAtCursor(qb, 'post', decodedCursor, limit);
    const posts = await qb.getMany();

    const freshPage = this.buildPlainCursorPage(posts, limit);
    await this.cacheService.set(cacheKey, freshPage, 60);

    return this.withLiveStatus(freshPage, userId);
  }

  //todo ==================== FOLLOWING FEED ====================
  async getFollowingFeed(
    userId: string,
    cursor?: string,
    limit: number = 20,
  ): Promise<CursorPage<PostResponseDto>> {
    //* Version-invalidated: a new post only needs to invalidate its author's
    //* followers' feed versions, and NotificationsProcessor.handleFanOut already loops
    //* over exactly those followers to insert notifications — it bumps this version in
    //* that same loop, no new fan-out mechanism. toggleFollow bumps the acting user's
    //* own version (their followed-author set changed).
    const freshPage = await this.cacheService.getOrSetVersioned(
      `following:${userId}:${cursor ?? 'first'}:l${limit}`,
      `following_feed:v:${userId}`,
      300,
      async () => {
        const decodedCursor = decodeRequestCursor<Cursor>(cursor);
        const followingIds = await this.getFollowingIds(userId);

        const qb = this.postRepo
          .createQueryBuilder('post')
          .leftJoinAndSelect('post.author', 'author')
          .leftJoinAndSelect('post.media', 'media')
          .andWhere('post.deletedAt IS NULL');

        if (followingIds.length === 0) {
          qb.where('post.authorId = :userId', { userId }).andWhere(
            'post.visibility IN (:...visibilities)',
            { visibilities: [PostVisibility.PUBLIC, PostVisibility.FOLLOWERS] },
          );
        } else {
          qb.where('post.authorId IN (:...followingIds)', {
            followingIds,
          }).andWhere('post.visibility IN (:...visibilities)', {
            visibilities: [PostVisibility.PUBLIC, PostVisibility.FOLLOWERS],
          });
        }

        applyCreatedAtCursor(qb, 'post', decodedCursor, limit);
        const posts = await qb.getMany();

        return this.buildPlainCursorPage(posts, limit);
      },
    );

    return this.withLiveStatus(freshPage, userId);
  }

  //* Merges live per-viewer status onto a page whose items were cached WITHOUT status
  //* fields (trending is shared across viewers — baking status in would leak one
  //* viewer's like state into another's response; discover/following would go stale
  //* on the viewer's own actions since nothing bumps their cache for that). Also runs
  //* view-count buffering on every serve, cache hit or miss — a cached response is
  //* still a genuine impression.
  private async withLiveStatus(
    page: CursorPage<PostResponseDto>,
    userId: string,
  ): Promise<CursorPage<PostResponseDto>> {
    const postInfo = page.items.map((item) => ({
      postId: item.id,
      authorId: item.author.id,
    }));
    for (const info of postInfo) {
      this.bufferViewIncrement(info.postId, userId, info.authorId);
    }
    const statusMap = await this.postStatusService.getPostsStatus(
      postInfo,
      userId,
    );
    return {
      ...page,
      items: page.items.map((item) => ({ ...item, ...statusMap[item.id] })),
    };
  }

  //todo ==================== SHARED: PLAIN (STATUS-FREE) PAGE BUILD ====================
  //* Builds a createdAt-cursored page with no per-viewer status fields — cacheable as-is;
  //* callers merge live status via withLiveStatus() after a cache hit or miss.
  private buildPlainCursorPage(
    posts: Post[],
    limit: number,
  ): CursorPage<PostResponseDto> {
    return buildCursorPage(
      posts,
      limit,
      (post) =>
        plainToInstance(PostResponseDto, post, {
          excludeExtraneousValues: true,
          exposeUnsetFields: false,
        }),
      (post) => ({ createdAt: post.createdAt.toISOString(), id: post.id }),
    );
  }

  //todo ==================== VIEW-COUNT BUFFERING (FEED-5/FEED-6) ====================
  //* Buffers the impression in Redis instead of a per-request DB UPDATE; flushed in bulk by
  //* FlushViewCountsTask. Never counts the author viewing their own feed appearance.
  private bufferViewIncrement(
    postId: string,
    viewerId: string,
    authorId: string,
  ): void {
    if (viewerId === authorId) return;
    this.redisService
      .incrby(`viewbuf:${postId}`, 1)
      .then(() => this.redisService.sadd('viewbuf:dirty', postId))
      .catch((error) =>
        this.logger.warn(`Failed to buffer view for post ${postId}`, error),
      );
  }

  //* Flushes all buffered view increments to Postgres in one bulk UPDATE. Called by
  //* FlushViewCountsTask on a short interval — never per-request.
  async flushViewCounts(): Promise<void> {
    const dirtyIds = await this.redisService.smembers('viewbuf:dirty');
    if (dirtyIds.length === 0) return;

    const increments: { id: string; inc: number }[] = [];
    for (const postId of dirtyIds) {
      const raw = await this.redisService.getdel(`viewbuf:${postId}`);
      const inc = raw ? Number(raw) : 0;
      if (inc > 0) increments.push({ id: postId, inc });
    }

    if (increments.length > 0) {
      const values = increments
        .map((_, i) => `($${i * 2 + 1}::uuid, $${i * 2 + 2}::int)`)
        .join(', ');
      const params = increments.flatMap((i) => [i.id, i.inc]);
      await this.postRepo.query(
        `UPDATE post AS p SET view_count = p.view_count + v.inc
         FROM (VALUES ${values}) AS v(id, inc)
         WHERE p.id = v.id`,
        params,
      );
    }

    await Promise.all(
      dirtyIds.map((id) => this.redisService.srem('viewbuf:dirty', id)),
    );
  }

  //todo ==================== PRIVATE HELPER METHODS ====================

  //* Algorithmic Feed Helpers - SIMPLIFIED VERSIONS
  private async getFollowedPostsForAlgorithm(
    userId: string,
    limit: number,
  ): Promise<Post[]> {
    const followingIds = await this.getFollowingIds(userId);

    if (followingIds.length === 0) {
      return [];
    }

    return this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.authorId IN (:...followingIds)', { followingIds })
      .andWhere('post.visibility IN (:...visibilities)', {
        visibilities: [PostVisibility.PUBLIC, PostVisibility.FOLLOWERS],
      })
      .andWhere('post.deletedAt IS NULL')
      .orderBy('post.createdAt', 'DESC')
      .take(limit)
      .getMany();
  }

  private async getTrendingPostsForAlgorithm(
    userId: string,
    limit: number,
  ): Promise<Post[]> {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.createdAt > :oneDayAgo', { oneDayAgo })
      .andWhere('post.visibility = :visibility', {
        visibility: PostVisibility.PUBLIC,
      })
      .andWhere('post.deletedAt IS NULL')
      .andWhere('post.authorId != :userId', { userId })
      .orderBy('post.createdAt', 'DESC')
      .take(limit)
      .getMany();
  }

  private async getDiscoverPostsForAlgorithm(
    userId: string,
    limit: number,
  ): Promise<Post[]> {
    const followingIds = await this.getFollowingIds(userId);
    const query = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media')
      .where('post.visibility = :visibility', {
        visibility: PostVisibility.PUBLIC,
      })
      .andWhere('post.deletedAt IS NULL')
      .andWhere('post.authorId != :userId', { userId })
      .orderBy('post.createdAt', 'DESC')
      .take(limit);

    if (followingIds.length > 0) {
      query.andWhere('post.authorId NOT IN (:...followingIds)', {
        followingIds,
      });
    }
    return query.getMany();
  }
  private async getCloseNetworkPosts(
    userId: string,
    limit: number,
  ): Promise<Post[]> {
    const interactedUserIds = await this.getFrequentlyInteractedUserIds(userId);
    const followingIds = await this.getFollowingIds(userId);

    if (interactedUserIds.length === 0) {
      return [];
    }

    const followingSet = new Set(followingIds);

    //* 1.Split our interacted users into two groups
    const followedInteracted = interactedUserIds.filter((id) =>
      followingSet.has(id),
    );
    const nonFollowedInteracted = interactedUserIds.filter(
      (id) => !followingSet.has(id),
    );

    const query = this.postRepo
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.media', 'media');

    //* 2.Use Brackets to group the visibility logic safely
    query.where(
      new Brackets((qb) => {
        //* 2.1. For users I follow: Show PUBLIC + FOLLOWER posts
        if (followedInteracted.length > 0) {
          qb.orWhere(
            '(post.authorId IN (:...followedInteracted) AND post.visibility IN (:...followedVis))',
            {
              followedInteracted,
              followedVis: [PostVisibility.PUBLIC, PostVisibility.FOLLOWERS],
            },
          );
        }

        //* 2.2. For users I don't follow: Show ONLY PUBLIC posts
        if (nonFollowedInteracted.length > 0) {
          qb.orWhere(
            '(post.authorId IN (:...nonFollowedInteracted) AND post.visibility = :publicVis)',
            {
              nonFollowedInteracted,
              publicVis: PostVisibility.PUBLIC,
            },
          );
        }
      }),
    );

    //* 3.General constraints for everyone
    return query
      .andWhere('post.authorId != :userId', { userId })
      .andWhere('post.deletedAt IS NULL')
      .orderBy('post.createdAt', 'DESC')
      .take(limit)
      .getMany();
  }
  private async getFrequentlyInteractedUserIds(
    userId: string,
  ): Promise<string[]> {
    try {
      const result = await this.userRepo.query(
        `
        SELECT
          user_id,
          COUNT(*) as interaction_count
        FROM (
          -- Users whose posts this user has liked
          SELECT p.author_id as user_id
          FROM "like" l
          INNER JOIN "post" p ON l.post_id = p.id
          WHERE l.user_id = $1

          UNION ALL

          -- Users who have replied to this user's posts
          SELECT r.author_id as user_id
          FROM "reply" r
          INNER JOIN "post" p ON r.post_id = p.id
          WHERE p.author_id = $1 AND r.author_id != $1

          UNION ALL

          -- Users this user follows
          SELECT following_id as user_id
          FROM "follows"
          WHERE follower_id = $1
        ) AS interactions
        GROUP BY user_id
        ORDER BY interaction_count DESC
        LIMIT 10
        `,
        [userId],
      );

      // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call
      return result.map((row) => row.user_id);
    } catch (error) {
      this.logger.error('Error getting interacted user IDs:', error);
      return [];
    }
  }

  private calculateEnhancedPostScore(
    post: Post,
    userId: string,
    relationship: {
      viewerFollowsAuthor: Set<string>;
      authorFollowsViewer: Set<string>;
    },
  ): PostScore {
    const now = new Date();
    const postAge = now.getTime() - post.createdAt.getTime();

    //* Factor 1: Recency (0-40 points)
    const recency = this.calculateRecencyScore(postAge);

    //* Factor 2: Engagement (0-30 points)
    const engagement = this.calculateEngagementScore(post);

    //* Factor 3: Relationship (0-20 points) — batched lookup, no per-post query (FEED-2)
    const relationshipScore = this.calculateRelationshipScore(
      post,
      userId,
      relationship,
    );

    //* Factor 4: Content Quality (0-10 points)
    const content = this.calculateContentScore(post);

    const totalScore = recency + engagement + relationshipScore + content;

    return {
      post,
      score: totalScore,
      factors: {
        recency,
        engagement,
        relationship: relationshipScore,
        content,
      },
    };
  }

  private calculateRecencyScore(postAge: number): number {
    const hours = postAge / (1000 * 60 * 60);
    if (hours < 1) return 40;
    if (hours < 6) return 35;
    if (hours < 24) return 25;
    if (hours < 72) return 15;
    return 5;
  }

  private calculateEngagementScore(post: Post): number {
    const engagementRate =
      (post.likeCount + post.replyCount * 2 + post.repostCount * 1.5) /
      Math.max(1, post.viewCount);
    return Math.min(30, engagementRate * 100);
  }

  //* Batches the mutual-follow check for an entire candidate set into two IN-queries instead
  //* of one query per post (the confirmed FEED-2 N+1).
  private async batchRelationshipScores(
    posts: Post[],
    userId: string,
  ): Promise<{
    viewerFollowsAuthor: Set<string>;
    authorFollowsViewer: Set<string>;
  }> {
    const authorIds = [...new Set(posts.map((p) => p.authorId))].filter(
      (id) => id !== userId,
    );
    if (authorIds.length === 0) {
      return { viewerFollowsAuthor: new Set(), authorFollowsViewer: new Set() };
    }

    const [viewerFollows, authorFollowsBack] = await Promise.all([
      this.followRepo.find({
        where: { followerId: userId, followingId: In(authorIds) },
        select: ['followingId'],
      }),
      this.followRepo.find({
        where: { followerId: In(authorIds), followingId: userId },
        select: ['followerId'],
      }),
    ]);

    return {
      viewerFollowsAuthor: new Set(viewerFollows.map((f) => f.followingId)),
      authorFollowsViewer: new Set(authorFollowsBack.map((f) => f.followerId)),
    };
  }

  private calculateRelationshipScore(
    post: Post,
    userId: string,
    relationship: {
      viewerFollowsAuthor: Set<string>;
      authorFollowsViewer: Set<string>;
    },
  ): number {
    if (post.author.id === userId) return 20; // User's own post

    const isMutual =
      relationship.viewerFollowsAuthor.has(post.authorId) &&
      relationship.authorFollowsViewer.has(post.authorId);
    return isMutual ? 15 : 5;
  }

  private calculateContentScore(post: Post): number {
    let score = 0;
    if (post.mediaCount > 0) score += 5;
    if (post.content && post.content.length > 100) score += 3;
    if (post.content && post.content.length > 200) score += 2;
    return Math.min(10, score);
  }

  //* General helpers
  private combineAndDeduplicatePosts(...postGroups: Post[][]): Post[] {
    const seen = new Set<string>();
    const result: Post[] = [];

    for (const group of postGroups) {
      for (const post of group) {
        if (!seen.has(post.id)) {
          seen.add(post.id);
          result.push(post);
        }
      }
    }

    return result;
  }

  private async getFollowingIds(userId: string): Promise<string[]> {
    const follows = await this.followRepo.find({
      where: { followerId: userId },
      select: ['followingId'],
    });

    return follows.map((follow) => follow.followingId);
  }
}
