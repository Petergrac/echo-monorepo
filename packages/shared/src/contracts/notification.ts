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

/**
 * * Every flag here is enforced somewhere. Email/push/delivery-timing toggles were
 * removed on 2026-11-03: nothing sent notification email, nothing implemented web
 * push, and no delivery path read a timing value — they were stored and rendered but
 * could never change behaviour. `posts` was removed too (the "a followed author
 * posted" fan-out is a SYSTEM notification and is gated by `system`).
 */
export interface NotificationPreferencesDto {
  id: string;
  userId: string;
  /** In-app notifications, enforced in NotificationPreferenceService.checkTypePreference. */
  likes: boolean;
  replies: boolean;
  reposts: boolean;
  follows: boolean;
  mentions: boolean;
  system: boolean;
  /** Client-side feedback, pushed to the socket on connect as `sound_settings`. */
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  /** Server-side fan-out filters (NotificationPreferenceService.filterAllowedRecipients). */
  mutedUsers: string[];
  mutedKeywords: string[];
}

/**
 * Client -> server events on the notifications namespace.
 *
 * Read markers are deliberately absent: marking a notification read is an HTTP
 * mutation (`PATCH /notifications/:id/read`). The server broadcasts the resulting
 * `notification_marked_as_read` / `mark_all_as_read` events back to the recipient's
 * room, so the socket only ever mirrors state — it never carries the command.
 */
export interface NotificationClientToServerEvents {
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
