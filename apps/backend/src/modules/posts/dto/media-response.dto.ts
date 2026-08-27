import { Exclude, Expose, Transform } from 'class-transformer';
import { EditSpec, MediaDto, MediaResourceType } from '@echo/shared';
import { buildMediaDeliveryUrl } from '../../../common/cloudinary/media-url.util';

interface MediaSource {
  publicId: string;
  mediaUrl: string;
  resourceType: MediaResourceType;
  editSpec?: EditSpec | null;
  width?: number | null;
  height?: number | null;
}

export class MediaResponseDto implements MediaDto {
  @Expose()
  id: string;

  // Only recompute the delivery URL from publicId when there's an edit to apply — the
  // stored mediaUrl (Cloudinary's own secure_url from verification time) is otherwise
  // already correct and cheaper/more robust than reconstructing it.
  @Expose()
  @Transform(({ obj }: { obj: MediaSource }) =>
    obj.editSpec
      ? buildMediaDeliveryUrl(obj.publicId, obj.resourceType, obj.editSpec)
      : obj.mediaUrl,
  )
  mediaUrl: string;

  @Expose()
  resourceType: MediaResourceType;

  @Expose()
  @Transform(({ obj }: { obj: MediaSource }) =>
    obj.editSpec?.crop ? obj.editSpec.crop.width : (obj.width ?? undefined),
  )
  width?: number;

  @Expose()
  @Transform(({ obj }: { obj: MediaSource }) =>
    obj.editSpec?.crop ? obj.editSpec.crop.height : (obj.height ?? undefined),
  )
  height?: number;

  @Expose({ name: 'durationMs' })
  duration?: number;

  @Expose()
  bytes?: number;

  @Expose()
  format?: string;

  // Angle/brightness/contrast/filter edits don't change the reported bounding box above —
  // Cloudinary's rotated-canvas bounding box isn't computed without a second round-trip, so
  // width/height stay a best-effort approximation for those edits (crop is exact).
  @Expose()
  editSpec?: EditSpec | null;

  @Exclude()
  publicId: string;

  @Exclude()
  createdAt?: Date;

  @Exclude()
  postId?: string;
}
