// dto/reply-response.dto.ts
import { Exclude, Expose, Type } from 'class-transformer';
import { ReplyDto } from '@echo/shared';
import { PostResponseDto } from './post-response.dto'; // we'll create this too
import { UserResponseDto } from '../../auth/dto/user-response.dto';
import { MediaResponseDto } from './media-response.dto';

export class ReplyResponseDto implements ReplyDto {
  @Expose()
  id: string;

  @Expose()
  content: string;

  @Expose()
  createdAt: string;

  @Expose()
  replyCount: number;

  @Expose()
  postId: string;

  @Expose()
  directDescendantsCount: number;

  @Expose()
  parentReplyId: string | null;

  @Type(() => UserResponseDto)
  @Expose()
  author: UserResponseDto;

  @Type(() => PostResponseDto)
  @Expose()
  post?: PostResponseDto;

  @Type(() => MediaResponseDto)
  @Expose()
  media: MediaResponseDto[];

  @Exclude()
  updatedAt?: Date;

  @Exclude()
  deletedAt?: Date | null;

  @Exclude()
  version?: number;

  @Exclude()
  authorId?: string;
}
