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
