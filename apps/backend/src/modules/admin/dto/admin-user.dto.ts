import { Expose } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@echo/shared';

/**
 * Admin-scoped user projection — deliberately narrower than the internal `User` entity
 * (no passwordHash, no full relation graph). `postCount` is populated by a separate batched
 * count query, not a `leftJoinAndSelect('user.posts')` (that join multiplied rows and broke
 * pagination — ADMIN-2).
 */
export class AdminUserDto {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  email: string;

  @ApiProperty()
  @Expose()
  username: string;

  @ApiProperty()
  @Expose()
  firstName: string;

  @ApiProperty()
  @Expose()
  lastName: string;

  @ApiPropertyOptional()
  @Expose()
  avatar?: string;

  @ApiProperty({ enum: UserRole })
  @Expose()
  role: UserRole;

  @ApiProperty()
  @Expose()
  isModerator: boolean;

  @ApiProperty()
  @Expose()
  isBanned: boolean;

  @ApiPropertyOptional()
  @Expose()
  bannedAt?: string;

  @ApiPropertyOptional()
  @Expose()
  banReason?: string;

  @ApiProperty()
  @Expose()
  emailVerified: boolean;

  @ApiProperty()
  @Expose()
  createdAt: string;

  @ApiProperty({
    description: 'Post count, loaded via a separate batched query',
  })
  @Expose()
  postCount: number;
}
