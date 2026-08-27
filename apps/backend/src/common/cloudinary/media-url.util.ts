import { v2 as cloudinary } from 'cloudinary';
import { EditSpec, MediaResourceType } from '@echo/shared';

/**
 * Builds the delivery URL for a media asset. With no editSpec this is just the plain
 * asset URL; with one, it chains an allow-listed Cloudinary transformation (crop, angle,
 * brightness/contrast, filter) — the original asset at `publicId` is never mutated, only
 * the delivery URL differs. Reads Cloudinary's already-`config()`ured module singleton
 * (set up once in CloudinaryProvider), so this is a plain function, not a DI service.
 */
export function buildMediaDeliveryUrl(
  publicId: string,
  resourceType: MediaResourceType,
  editSpec?: EditSpec | null,
): string {
  const resource_type =
    resourceType === MediaResourceType.VIDEO ? 'video' : 'image';

  if (!editSpec) {
    return cloudinary.url(publicId, { resource_type, secure: true });
  }

  const transformation: Record<string, unknown>[] = [];

  if (editSpec.crop) {
    transformation.push({
      crop: 'crop',
      x: editSpec.crop.x,
      y: editSpec.crop.y,
      width: editSpec.crop.width,
      height: editSpec.crop.height,
    });
  }
  if (editSpec.angle !== undefined) {
    transformation.push({ angle: editSpec.angle });
  }
  if (editSpec.brightness !== undefined) {
    transformation.push({ effect: `brightness:${editSpec.brightness}` });
  }
  if (editSpec.contrast !== undefined) {
    transformation.push({ effect: `contrast:${editSpec.contrast}` });
  }
  if (editSpec.filter && editSpec.filter !== 'none') {
    transformation.push({ effect: editSpec.filter });
  }

  return cloudinary.url(publicId, {
    resource_type,
    secure: true,
    transformation,
  });
}
