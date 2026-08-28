import type { AuditLogDto, MediaDto, UserProfile } from "@echo/shared";

// Mirrors apps/backend/src/modules/admin/dto/admin-user.dto.ts (AdminUserDto). Not part of
// @echo/shared since it's an admin-only projection, not a cross-cutting API contract.
export interface AdminUser {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  avatar?: string;
  role: "user" | "admin";
  isModerator: boolean;
  isBanned: boolean;
  bannedAt?: string;
  banReason?: string;
  emailVerified: boolean;
  createdAt: string;
  postCount: number;
}

// Mirrors apps/backend/src/modules/admin/dto/admin-post.dto.ts (AdminPostDto).
export interface AdminPost {
  id: string;
  content: string | null;
  createdAt: string;
  likeCount: number;
  replyCount: number;
  repostCount: number;
  viewCount: number;
  deletedAt?: string | null;
  author: UserProfile;
  media: MediaDto[];
}

export type AdminAuditLog = AuditLogDto;

export interface SystemMetrics {
  users: {
    total: number;
    activeToday: number;
    activeThisWeek: number;
    newToday: number;
    newThisWeek: number;
    banned: number;
    admins: number;
    moderators: number;
  };
  content: {
    posts: { total: number; today: number; thisWeek: number; withMedia: number; deleted: number };
    replies: { total: number; today: number };
    reposts: { total: number; today: number };
    likes: { total: number; today: number };
  };
  engagement: {
    averageLikesPerPost: number;
    averageRepliesPerPost: number;
    averageRepostsPerPost: number;
  };
  chat: { conversations: number; messages: number; activeChatsToday: number };
  system: { uptime: number; databaseSize: string };
}

export interface DailyStat {
  date: string;
  newUsers: number;
  newPosts: number;
  newLikes: number;
}
