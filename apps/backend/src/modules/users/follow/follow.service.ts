import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Follow } from './entities/follow.entity';
import { In, Repository } from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { AuditLogService } from '../../../common/services/audit.service';
import { AuditAction, AuditResource } from '../../../common/enums/audit.enums';
import { plainToInstance } from 'class-transformer';
import { UserResponseDto } from '../../auth/dto/user-response.dto';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { isUniqueViolation } from '../../../common/utils/db-errors';
import { CacheService } from '../../../common/services/cache.service';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';

@Injectable()
export class FollowService {
  constructor(
    //* Repositories
    @InjectRepository(Follow) private readonly followRepo: Repository<Follow>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,

    //* services
    private readonly auditService: AuditLogService,
    private readonly cacheService: CacheService,
    private readonly notificationService: NotificationsService,
  ) {}

  //* ===================================================
  //TODO=> TOGGLE FOLLOW (FOLLOW/UNFOLLOW)
  //* ===================================================
  async toggleFollow(currentUserId: string, username: string) {
    const cacheKey = `user_profile:${username}`;
    await this.cacheService.del(cacheKey);
    const target = await this.userRepo.findOne({
      where: { username },
      select: { id: true, username: true },
    });
    if (!target) throw new NotFoundException('User not found');
    if (target.id === currentUserId)
      throw new ForbiddenException('You cannot follow yourself');

    //* A follow/unfollow only ever changes exactly one follower list (the target's)
    //* and one following list (the acting user's) — two single-key bumps, no fan-out.
    //* Also bumps the acting user's following-feed cache — their followed-author set
    //* (and therefore feed composition) just changed.
    await this.cacheService.bumpVersion(`user_followers:v:${target.id}`);
    await this.cacheService.bumpVersion(`user_following:v:${currentUserId}`);
    await this.cacheService.bumpVersion(`following_feed:v:${currentUserId}`);

    const existing = await this.followRepo.findOne({
      where: {
        follower: { id: currentUserId },
        following: { id: target.id },
      },
      withDeleted: true,
    });

    //* UNFOLLOW
    if (existing && !existing.deletedAt) {
      await this.followRepo.softDelete(existing.id);
      return { status: 'UNFOLLOWED', target: target.username };
    }

    //* RESTORE FOLLOW
    if (existing && existing.deletedAt) {
      await this.followRepo.restore(existing.id);
      //* SEND FOLLOW NOTIFICATION
      await this.notificationService.enqueueSingle({
        type: NotificationType.FOLLOW,
        recipientId: target.id,
        actorId: currentUserId,
      });
      return { status: 'FOLLOWED', target: target.username };
    }

    //* NEW FOLLOW. The (follower, following) unique index is the idempotency key — a
    //* concurrent duplicate follow loses the insert race but still resolves to a coherent
    //* "FOLLOWED" result instead of a raw 500.
    try {
      const newFollow = this.followRepo.create({
        follower: { id: currentUserId },
        following: { id: target.id },
      });
      await this.followRepo.save(newFollow);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return { status: 'FOLLOWED', target: target.username };
    }

    //* SEND FOLLOW NOTIFICATION(NEW)
    await this.notificationService.enqueueSingle({
      type: NotificationType.FOLLOW,
      recipientId: target.id,
      actorId: currentUserId,
    });

    return { status: 'FOLLOWED', target: target.username };
  }

  //* ===================================================
  //TODO=> GET FOLLOWERS OF ANY USER (OR MYSELF)
  //* ===================================================
  async getUserFollowers(
    username: string,
    viewerId: string,
    ip?: string,
    userAgent?: string,
    page: number = 1,
    limit: number = 10,
  ) {
    const targetUser = await this.userRepo.findOne({
      where: { username },
      select: { id: true, username: true },
    });
    if (!targetUser) throw new NotFoundException('User not found');

    //* Shared, viewer-independent part is cached (version-invalidated by
    //* toggleFollow); viewer-relative fields are always computed live on top — same
    //* pattern posts.service.ts uses for viewer status, so a follow doesn't need to
    //* invalidate every viewer's cache entry, only the one target-scoped list.
    const { members, total } = await this.getCachedFollowerList(
      targetUser.id,
      page,
      limit,
    );
    const memberIds = members.map((m) => m.id);

    const [viewerFollows, followsViewer] = await Promise.all([
      this.followRepo.find({
        where: { follower: { id: viewerId }, following: { id: In(memberIds) } },
        select: { following: { id: true } },
        relations: ['following'],
      }),
      this.followRepo.find({
        where: { following: { id: viewerId }, follower: { id: In(memberIds) } },
        select: { follower: { id: true } },
        relations: ['follower'],
      }),
    ]);
    const viewerFollowingSet = new Set(
      viewerFollows.map((f) => f.following.id),
    );
    const followsViewSet = new Set(followsViewer.map((f) => f.follower.id));

    //* Log viewed followers
    await this.auditService.createLog({
      action: AuditAction.PROFILE_VIEWED_FOLLOWERS,
      resource: AuditResource.USER,
      userId: viewerId,
      ip,
      userAgent,
      metadata: {
        viewedUser: targetUser.username,
        viewedUserId: targetUser.id,
      },
    });

    const enrichedFollowers = members.map((member) => ({
      ...member,
      viewerFollows: viewerFollowingSet.has(member.id),
      followsViewer: followsViewSet.has(member.id),
      isMutual:
        viewerFollowingSet.has(member.id) && followsViewSet.has(member.id),
    }));
    return {
      followers: enrichedFollowers,
      pagination: buildPageMeta({ page, limit, total }),
    };
  }

  /** Target-scoped shared part of the follower list (no viewer fields) — cached. */
  private async getCachedFollowerList(
    targetUserId: string,
    page: number,
    limit: number,
  ) {
    return this.cacheService.getOrSetVersioned(
      `user_followers:${targetUserId}:p${page}:l${limit}`,
      `user_followers:v:${targetUserId}`,
      300,
      async () => {
        const [followRows, total] = await this.followRepo.findAndCount({
          where: { following: { id: targetUserId } },
          relations: ['follower'],
          order: { createdAt: 'DESC' },
          skip: (page - 1) * limit,
          take: limit,
        });
        const followerUsers = followRows.map((f) => f.follower);
        const followerIds = followerUsers.map((f) => f.id);

        const [followersCountRows, followingCountRows] = await Promise.all([
          this.getFollowersCount(followerIds),
          this.getFollowingCounts(followerIds),
        ]);
        const followersCountMap = new Map(
          followersCountRows.map((r) => [r.userId, Number(r.count)]),
        );
        const followingCountMap = new Map(
          followingCountRows.map((r) => [r.userId, Number(r.count)]),
        );

        const members = followerUsers.map((user) => ({
          ...plainToInstance(UserResponseDto, user, {
            excludeExtraneousValues: true,
          }),
          followersCount: followersCountMap.get(user.id) ?? 0,
          followingCount: followingCountMap.get(user.id) ?? 0,
        }));

        return { members, total };
      },
    );
  }

  //* ===================================================
  //TODO => GET WHO A USER FOLLOWS (OR WHO I FOLLOW)
  //* ===================================================
  async getUserFollowing(
    username: string,
    viewerId: string,
    page: number = 1,
    limit: number = 20,
  ) {
    //* Get target user
    const targetUser = await this.userRepo.findOne({
      where: { username },
      select: { id: true, username: true },
    });
    if (!targetUser) throw new NotFoundException('User not found');

    //* Shared, viewer-independent part is cached (version-invalidated by
    //* toggleFollow); viewer-relative fields computed live on top — see
    //* getUserFollowers for the same pattern.
    const { members, total } = await this.getCachedFollowingList(
      targetUser.id,
      page,
      limit,
    );
    const memberIds = members.map((m) => m.id);

    const [viewerFollows, followsViewer] = await Promise.all([
      this.followRepo.find({
        where: { follower: { id: viewerId }, following: { id: In(memberIds) } },
        select: { following: { id: true } },
        relations: ['following'],
      }),
      this.followRepo.find({
        where: { follower: { id: In(memberIds) }, following: { id: viewerId } },
        select: { follower: { id: true } },
        relations: ['follower'],
      }),
    ]);
    const viewerFollowingSet = new Set(
      viewerFollows.map((f) => f.following.id),
    );
    const followsViewerSet = new Set(followsViewer.map((f) => f.follower.id));

    //* Enrich users
    const enrichedFollowing = members.map((member) => ({
      ...member,
      viewerFollows: viewerFollowingSet.has(member.id),
      followsViewer: followsViewerSet.has(member.id),
      isMutual:
        viewerFollowingSet.has(member.id) && followsViewerSet.has(member.id),
    }));

    return {
      following: enrichedFollowing,
      pagination: buildPageMeta({ page, limit, total }),
    };
  }

  /** Target-scoped shared part of the following list (no viewer fields) — cached. */
  private async getCachedFollowingList(
    targetUserId: string,
    page: number,
    limit: number,
  ) {
    return this.cacheService.getOrSetVersioned(
      `user_following:${targetUserId}:p${page}:l${limit}`,
      `user_following:v:${targetUserId}`,
      300,
      async () => {
        const [followingRows, total] = await this.followRepo.findAndCount({
          where: { follower: { id: targetUserId } },
          relations: ['following'],
          order: { createdAt: 'DESC' },
          skip: (page - 1) * limit,
          take: limit,
        });
        const followingUsers = followingRows.map((f) => f.following);
        const followingIds = followingUsers.map((u) => u.id);

        const [followersCountRows, followingCountRows] = await Promise.all([
          this.getFollowersCount(followingIds),
          this.getFollowingCounts(followingIds),
        ]);
        const followersCountMap = new Map(
          followersCountRows.map((r) => [r.userId, Number(r.count)]),
        );
        const followingCountMap = new Map(
          followingCountRows.map((r) => [r.userId, Number(r.count)]),
        );

        const members = followingUsers.map((user) => ({
          ...plainToInstance(UserResponseDto, user, {
            excludeExtraneousValues: true,
          }),
          followersCount: followersCountMap.get(user.id) ?? 0,
          followingCount: followingCountMap.get(user.id) ?? 0,
        }));

        return { members, total };
      },
    );
  }

  //todo ==================== PRIVATE METHODS ============
  private async getFollowersCount(followerIds: string[]) {
    const followersCounts = await this.followRepo
      .createQueryBuilder('f')
      .select('f.followingId', 'userId')
      .addSelect('COUNT(*)', 'count')
      .where('f.followingId IN (:...ids)', { ids: followerIds })
      .groupBy('f.followingId')
      .getRawMany();
    return followersCounts as Array<{ userId: string; count: string }>;
  }
  private async getFollowingCounts(followerIds: string[]) {
    const followingCounts = await this.followRepo
      .createQueryBuilder('f')
      .select('f.followerId', 'userId')
      .addSelect('COUNT(*)', 'count')
      .where('f.followerId IN (:...ids)', { ids: followerIds })
      .groupBy('f.followerId')
      .getRawMany();
    return followingCounts as Array<{ userId: string; count: string }>;
  }
}
