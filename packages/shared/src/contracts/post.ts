import { z } from 'zod';
import { MediaResourceType, PostVisibility } from '../enums';
import { editSpecSchema } from '../upload';
import type { UserSummary } from './user';

export const mediaDtoSchema = z.object({
  id: z.string(),
  mediaUrl: z.string(),
  resourceType: z.nativeEnum(MediaResourceType),
  width: z.number().optional(),
  height: z.number().optional(),
  duration: z.number().optional(),
  bytes: z.number().optional(),
  format: z.string().optional(),
  editSpec: editSpecSchema.nullable().optional(),
});

export type MediaDto = z.infer<typeof mediaDtoSchema>;

export interface PostDto {
  id: string;
  content: string | null;
  visibility: PostVisibility;
  createdAt: string;
  likeCount: number;
  replyCount: number;
  repostCount: number;
  viewCount: number;
  mediaCount: number;
  author: UserSummary;
  media: MediaDto[];
  hasLiked: boolean;
  hasBookmarked: boolean;
  hasReposted: boolean;
  hasReplied: boolean;
  repostContent: string | null;
  isSensitive: boolean;
}

export interface ReplyDto {
  id: string;
  content: string;
  createdAt: string;
  replyCount: number;
  postId: string;
  directDescendantsCount: number;
  parentReplyId: string | null;
  author: UserSummary;
  post?: PostDto;
  media: MediaDto[];
}

export const createPostSchema = z.object({
  content: z.string().max(200).optional(),
  visibility: z.nativeEnum(PostVisibility),
  media: z
    .array(z.object({ publicId: z.string(), editSpec: editSpecSchema.optional() }))
    .max(5)
    .optional(),
  isSensitive: z.boolean().optional(),
});

export type CreatePost = z.infer<typeof createPostSchema>;

export const updatePostSchema = z.object({
  content: z.string().max(200).optional(),
  visibility: z.nativeEnum(PostVisibility).optional(),
  isSensitive: z.boolean().optional(),
  /** Ids of existing media rows to retain, unmodified. Anything not listed is removed. */
  keepMediaIds: z.array(z.string()).optional(),
  /** New media to attach, verified against Cloudinary the same way createPost does. */
  addMedia: z
    .array(z.object({ publicId: z.string(), editSpec: editSpecSchema.optional() }))
    .max(5)
    .optional(),
});

export type UpdatePost = z.infer<typeof updatePostSchema>;
