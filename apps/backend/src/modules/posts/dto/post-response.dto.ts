import { Exclude, Expose, Type } from 'class-transformer';
import { PostDto, PostVisibility } from '@echo/shared';
import { MediaResponseDto } from './media-response.dto';
import { UserResponseDto } from '../../auth/dto/user-response.dto';

export class PostResponseDto implements PostDto {
  @Expose()
  id: string;

  @Expose()
  content: string | null;

  @Expose()
  visibility: PostVisibility;

  @Expose()
  createdAt: string;

  @Expose()
  likeCount: number;

  @Expose()
  replyCount: number;

  @Expose()
  repostCount: number;

  @Expose()
  viewCount: number;

  @Expose()
  mediaCount: number;

  @Type(() => UserResponseDto)
  @Expose()
  author: UserResponseDto;

  //* Transform media array
  @Type(() => MediaResponseDto)
  @Expose()
  media: MediaResponseDto[];

  //* User interaction status
  @Expose()
  hasLiked: boolean;

  @Expose()
  hasBookmarked: boolean;

  @Expose()
  hasReposted: boolean;

  @Expose()
  hasReplied: boolean;

  @Expose()
  repostContent: string | null;

  @Expose()
  isSensitive: boolean;

  @Exclude()
  updatedAt?: Date;

  @Exclude()
  deletedAt?: Date | null;

  @Exclude()
  version?: number;

  @Exclude()
  authorId?: string;
}
