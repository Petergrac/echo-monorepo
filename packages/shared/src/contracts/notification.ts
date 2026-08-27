import { NotificationType } from '../enums';

export interface NotificationActorDto {
  id: string;
  username: string;
  firstName: string;
  avatar?: string;
}

export interface NotificationDto {
  id: string;
  createdAt: string;
  type: NotificationType;
  actor: NotificationActorDto;
  postId?: string;
  replyId?: string;
  conversationId?: string;
  messageId?: string;
  read: boolean;
}

export type NotificationDeliveryTiming = 'immediate' | 'digest' | 'off';

export interface NotificationPreferencesDto {
  id: string;
  userId: string;
  likes: boolean;
  posts: boolean;
  replies: boolean;
  reposts: boolean;
  follows: boolean;
  mentions: boolean;
  system: boolean;
  emailDigest: boolean;
  emailSystem: boolean;
  pushLikes: boolean;
  pushReplies: boolean;
  pushReposts: boolean;
  pushFollows: boolean;
  pushMentions: boolean;
  pushSystem: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  deliveryTiming: NotificationDeliveryTiming;
  mutedUsers: string[];
  mutedKeywords: string[];
}

/** Client -> server events on the notifications namespace. */
export interface NotificationClientToServerEvents {
  mark_notification_read: { notificationId: string };
  get_online_status: { userIds: string[] };
  ping: undefined;
}

/** Server -> client events on the notifications namespace. */
export interface NotificationServerToClientEvents {
  connected: { message: string; userId: string };
  sound_settings: { soundEnabled: boolean; vibrationEnabled: boolean };
  unread_count: { count: number };
  new_notification: NotificationDto & { timestamp: string };
  notification_marked_as_read: NotificationDto;
  mark_all_as_read: { updatedCount: number };
  clear_notifications: { message: string };
  online_status: Array<{ userId: string; isOnline: boolean }>;
  pong: { timestamp: string };
}

/**
 * Ack-style handlers (`get_muted_users`, `reset_notifications`, `check_permission`) return
 * a value from the Nest `@SubscribeMessage` handler instead of `.emit()`-ing a separate
 * event — they are request/response, not fire-and-forget broadcasts, and are intentionally
 * not modeled in `NotificationServerToClientEvents`.
 */
