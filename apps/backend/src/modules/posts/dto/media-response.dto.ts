import { Exclude, Expose } from 'class-transformer';
import { MediaDto, MediaResourceType } from '@echo/shared';

export class MediaResponseDto implements MediaDto {
  @Expose()
  id: string;

  @Expose()
  mediaUrl: string;

  @Expose()
  resourceType: MediaResourceType;

  @Exclude()
  publicId: string;

  @Exclude()
  createdAt?: Date;

  @Exclude()
  postId?: string;
}
