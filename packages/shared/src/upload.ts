import { z } from 'zod';
import { MediaResourceType } from './enums';

/**
 * The shape Cloudinary returns and the shape the web renders. Populated server-side only —
 * from CloudinaryService.getResource, never from client-supplied fields (see MEDIA-4).
 */
export const mediaMetaSchema = z.object({
  url: z.string(),
  publicId: z.string(),
  resourceType: z.nativeEnum(MediaResourceType),
  width: z.number().optional(),
  height: z.number().optional(),
  duration: z.number().optional(),
  bytes: z.number().optional(),
  format: z.string().optional(),
});

export type MediaMeta = z.infer<typeof mediaMetaSchema>;

export const uploadKindSchema = z.enum(['post', 'chat']);

export type UploadKind = z.infer<typeof uploadKindSchema>;

/** Request body for POST /uploads/sign. */
export const signUploadRequestSchema = z.object({
  kind: uploadKindSchema,
  contentType: z.string().min(1),
  bytes: z.number().int().positive(),
});

export type SignUploadRequest = z.infer<typeof signUploadRequestSchema>;

/**
 * Everything the browser needs to upload directly to Cloudinary. publicId/folder are
 * server-assigned (never client-chosen) so the backend can verify ownership by prefix
 * after the upload completes.
 */
export const signUploadResponseSchema = z.object({
  cloudName: z.string(),
  apiKey: z.string(),
  timestamp: z.number(),
  signature: z.string(),
  folder: z.string(),
  publicId: z.string(),
  resourceType: z.enum(['image', 'video', 'auto']),
  maxBytes: z.number(),
  uploadUrl: z.string(),
});

export type SignUploadResponse = z.infer<typeof signUploadResponseSchema>;

export const mediaFilterSchema = z.enum(['none', 'sepia', 'grayscale', 'vignette']);

export type MediaFilter = z.infer<typeof mediaFilterSchema>;

/**
 * A validated, allow-listed set of non-destructive edits applied to media at delivery time
 * (via a Cloudinary transformation URL built server-side from the stored publicId). The
 * original asset is never mutated — every field here is bounded so this can never become an
 * arbitrary Cloudinary transformation string from the client.
 */
export const editSpecSchema = z.object({
  crop: z
    .object({
      x: z.number().min(0),
      y: z.number().min(0),
      width: z.number().positive(),
      height: z.number().positive(),
    })
    .optional(),
  angle: z.number().min(-180).max(180).optional(),
  brightness: z.number().min(-100).max(100).optional(),
  contrast: z.number().min(-100).max(100).optional(),
  filter: mediaFilterSchema.optional(),
});

export type EditSpec = z.infer<typeof editSpecSchema>;

/** Request body for PATCH /posts/:postId/media/:mediaId — `null` clears an existing edit. */
export const patchMediaEditSchema = z.object({
  editSpec: editSpecSchema.nullable(),
});

export type PatchMediaEdit = z.infer<typeof patchMediaEditSchema>;
