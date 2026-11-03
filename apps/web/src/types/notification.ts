import type {
  NotificationActorDto,
  NotificationDto,
  NotificationPreferencesDto,
  NotificationType,
} from "@echo/shared";

export type NotPrefDto = NotificationPreferencesDto;

export type { NotificationType };

export type NotificationActor = NotificationActorDto;

export type Notification = NotificationDto;

export interface UnreadCountResponse {
  count: number;
}

export interface MarkReadResponse {
  notification: Notification;
  unreadCount: number;
}

export interface MarkAllReadResponse {
  updatedCount: number;
  unreadCount: number;
}
