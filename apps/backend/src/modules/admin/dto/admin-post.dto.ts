import { Expose, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserResponseDto } from '../../auth/dto/user-response.dto';
import { MediaResponseDto } from '../../posts/dto/media-response.dto';

/** Admin-scoped post projection for the moderation queue. */
export class AdminPostDto {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiPropertyOptional()
  @Expose()
  content: string | null;

  @ApiProperty()
  @Expose()
  createdAt: string;

  @ApiProperty()
  @Expose()
  likeCount: number;

  @ApiProperty()
  @Expose()
  replyCount: number;

  @ApiProperty()
  @Expose()
  repostCount: number;

  @ApiProperty()
  @Expose()
  viewCount: number;

  @ApiPropertyOptional({
    description: 'Set when the post is soft-hidden/deleted',
  })
  @Expose()
  deletedAt?: string | null;

  @Type(() => UserResponseDto)
  @Expose()
  author: UserResponseDto;

  @Type(() => MediaResponseDto)
  @Expose()
  media: MediaResponseDto[];
}
