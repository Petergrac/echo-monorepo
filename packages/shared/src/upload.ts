import type { MediaResourceType } from './enums.js';

/**
 * The shape Cloudinary returns and the shape the web renders.
 * Anchor type for Phase 3 (signed direct upload) — width/height/duration/bytes/format
 * are not yet populated by any backend entity/DTO as of Phase 1; declared optional so
 * DTOs can implement this type today and start returning real values in Phase 3.
 */
export interface MediaMeta {
  url: string;
  publicId: string;
  resourceType: MediaResourceType;
  width?: number;
  height?: number;
  duration?: number;
  bytes?: number;
  format?: string;
}
