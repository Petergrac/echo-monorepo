/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Not, Repository } from 'typeorm';
import { CloudinaryService } from '../../common/cloudinary/cloudinary.service';
import { plainToInstance } from 'class-transformer';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { AuditLogService } from '../../common/services/audit.service';
import { AuditAction, AuditResource } from '../../common/enums/audit.enums';
import { User } from '../auth/entities/user.entity';
import { UpdateUserDto } from './dto/update-user.dto';
import { CacheService } from '../../common/services/cache.service';
import { Follow } from './follow/entities/follow.entity';
import { buildPageMeta } from '../../common/pagination/build-page-meta';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly cloudinary: CloudinaryService,
    private readonly auditService: AuditLogService,
    private readonly cacheService: CacheService,
  ) {}
  /**
   * TODO ==================== GET LOGGED USER PROFILE ============
   * @param userId
   * @param ip
   * @param userAgent
   * @returns
   */
  async getMe(userId: string, ip?: string, userAgent?: string) {
    //* 0.Check if the username is in the cache
    const cacheKey = `user_id:${userId}`;
    const cached = await this.cacheService.get(cacheKey);
    //* If so return it
    if (cached) return cached;
    //* 1.Perform read operation on the database
    try {
      const user = await this.userRepo
        .createQueryBuilder('user')
        .loadRelationCountAndMap('user.followersCount', 'user.followers')
        .loadRelationCountAndMap('user.followingCount', 'user.following')
        .loadRelationCountAndMap('user.postCount', 'user.posts')
        .where('user.id = :id', { id: userId })
        .getOne();

      //* 2.Audit
      await this.auditService.createLog({
        action: AuditAction.PROFILE_VIEWED,
        resource: AuditResource.USER,
        ip,
        userAgent,
        userId,
      });
      if (!user) throw new NotFoundException('User not found');
      const transformUser = plainToInstance(UserResponseDto, user, {
        excludeExtraneousValues: true,
      });
      // * 3. Cache the transformed User
      await this.cacheService.set(cacheKey, transformUser, 300);
      return transformUser;
    } catch (error) {
      console.log(error);
      throw error;
    }
  }
  /**
   * TODO ======================= FIND USER BY USERNAME ===============
   * @param username
   * @param ip
   * @param userAgent
   * @returns
   */
  async getUserProfile(
    username: string,
    currentUserId: string,
    ip?: string,
    userAgent?: string,
  ) {
    //* 0. Check the cache first and if is a hit, return it
    const cacheKey = `user_profile:${username}`;
    const cache = await this.cacheService.get(cacheKey);
    if (cache) return cache;
    try {
      //* 1.Fetch user by name
      const user = await this.userRepo
        .createQueryBuilder('user')
        .where('user.username = :username', { username })
        .loadRelationCountAndMap('user.followersCount', 'user.followers')
        .loadRelationCountAndMap('user.followingCount', 'user.following')
        .loadRelationCountAndMap('user.postCount', 'user.posts')
        .getOne();

      if (!user) throw new NotFoundException(`${username} is not found`);

      //* 2. Check if current user is following this user
      const followRecord = await this.userRepo
        .createQueryBuilder()
        .from(Follow, 'f')
        .where('f.followerId = :currentUserId', { currentUserId })
        .andWhere('f.followingId = :userId', { userId: user.id })
        .andWhere('f.deletedAt IS NULL')
        .select('1')
        .getRawOne();
      user.isFollowing = !!followRecord;

      //* 3.Audit the view
      await this.auditService.createLog({
        action: AuditAction.PROFILE_VIEWED,
        resource: AuditResource.USER,
        ip,
        userAgent,
      });
      //* 4.Transform and return the user
      const transformedUser = plainToInstance(UserResponseDto, user, {
        excludeExtraneousValues: true,
      });
      //* 5.Cache the transformed user
      await this.cacheService.set(cacheKey, transformedUser, 300); //? 5 minutes
      return transformedUser;
    } catch (error) {
      console.log(error);
      throw error;
    }
  }
  /**
   * TODO =============== UPDATE CURRENT USER PROFILE ==========
   * @param userId
   * @param dto
   * @param ip
   * @param userAgent
   * @returns ->//? This function returns user with updated fields
   */
  async updateProfile(
    userId: string,
    dto: UpdateUserDto,
    ip?: string,
    userAgent?: string,
    file?: Express.Multer.File,
  ) {
    try {
      //* 1.Get specific user by id
      const user = await this.userRepo.findOne({
        where: { id: userId },
        select: {
          id: true,
          emailVerified: true,
          avatarPublicId: true,
          username: true,
        },
      });
      if (!user) throw new NotFoundException('User not found');
      let avatarUrl: string | null = '';
      let publicId: string | null = '';
      let resourceType: string | null = '';

      //* 2. Upload the avatar to cloudinary
      if (file) {
        const uploadResult = (await this.cloudinary.uploadImage(file)) as {
          url: string;
          secure_url: string;
          public_id: string;
          resource_type: string;
        };
        avatarUrl = uploadResult?.secure_url;
        publicId = uploadResult.public_id;
        resourceType = uploadResult.resource_type;
        //! Delete the old avatar image if available
        if (user.avatarPublicId) {
          await this.cloudinary.deleteFile(
            user.avatarPublicId,
            user.resourceType,
          );
        }
      }
      //* 3.Prevent empty Updates
      if (
        Object.keys(dto).length === 0 &&
        (avatarUrl === '' || publicId === '')
      )
        throw new BadRequestException('No fields for update');
      //? Check if the user is updating the email.
      let emailVerified = user.emailVerified;
      if (dto.email) {
        emailVerified = false;
      }
      //* 4.Patch the user profile
      const updateData: any = {
        id: userId,
        ...dto,
        emailVerified,
      };
      if (file && avatarUrl) {
        updateData.avatar = avatarUrl;
        updateData.avatarPublicId = publicId;
        updateData.resourceType = resourceType;
      }
      await this.userRepo.save(updateData);
      //* 5. Fetch the user
      const updatedUser = await this.userRepo.findOneBy({ id: userId });

      //todo=> 6.Invalidate the cache
      if (updatedUser) {
        await this.cacheService.delMany([
          `user_profile:${user.username}`,
          `user_id:${updatedUser.id}`,
        ]);
      }

      //* 6.Transform and return the user
      return plainToInstance(UserResponseDto, updatedUser, {
        excludeExtraneousValues: true,
      });
    } catch (error) {
      console.log(error);
      throw error;
    }
  }
  async deleteAccount(userId: string) {
    try {
      //* 1.Check if the user exists
      const user = await this.userRepo.findOne({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          avatar: true,
          avatarPublicId: true,
          resourceType: true,
        },
        withDeleted: true,
      });
      if (!user) throw new NotFoundException('user not found');
      //* 2. Delete the image avatar if available
      if (user.avatarPublicId && user.resourceType) {
        await this.cloudinary.deleteFile(
          user.avatarPublicId,
          user.resourceType,
        );
      }
      //* 3. Delete user,refresh tokens and all audits for that user
      if (user) {
        const response = await this.userRepo.softDelete(user.id);
        return response;
      }
    } catch (error) {
      console.log(error);
      throw error;
    }
  }
  /**
   * TODO =============== GET ALL USERS FOR CONVERSATION ==============
   * @Param userId
   *
   */
  async getAllUsers(
    userId: string,
    page: number = 1,
    limit: number = 15,
    ip?: string,
    userAgent?: string,
    search?: string,
  ) {
    {
      try {
        //* Query params arrive as strings — coerce and clamp them so `skip`/`take`
        //* always get numbers and a crafted `limit` can't pull the whole table.
        const currentPage = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(Math.max(1, Number(limit) || 15), 50);
        const term = search?.trim();

        //* Three ILike branches are OR-ed by TypeORM. Ordering by username keeps
        //* offset pagination stable across pages (the table had no ORDER BY, so
        //* rows could repeat or vanish between requests).
        const baseWhere = { id: Not(userId), isBanned: false };
        const where = term
          ? [
              { ...baseWhere, username: ILike(`%${term}%`) },
              { ...baseWhere, firstName: ILike(`%${term}%`) },
              { ...baseWhere, lastName: ILike(`%${term}%`) },
            ]
          : baseWhere;

        const [users, totalUsers] = await this.userRepo.findAndCount({
          where,
          order: { username: 'ASC' },
          skip: (currentPage - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            username: true,
            avatar: true,
            firstName: true,
            lastName: true,
          },
        });
        //* Audit
        await this.auditService.createLog({
          action: AuditAction.PROFILE_VIEWED,
          resource: AuditResource.USER,
          ip,
          userAgent,
          userId,
        });
        const usersTransformed = plainToInstance(UserResponseDto, users, {
          excludeExtraneousValues: true,
        });
        return {
          users: usersTransformed,
          pagination: buildPageMeta({
            page: currentPage,
            limit: pageSize,
            total: totalUsers,
          }),
        };
      } catch (error) {
        this.logger.log(`Failed to get users :`, error.message);
      }
    }
  }
}
