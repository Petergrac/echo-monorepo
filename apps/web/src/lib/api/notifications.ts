import api from "./axios";
import {
  MarkAllReadResponse,
  MarkReadResponse,
  UnreadCountResponse,
} from "@/types/notification";

class NotificationsService {
  async getUnreadCount() {
    return api.get<UnreadCountResponse>("/notifications/unread-count");
  }

  /** Returns the updated notification *and* the recipient's new unread count, so the
   * caller never has to follow the mutation with a count refetch. */
  async markAsRead(notificationId: string) {
    return api.patch<MarkReadResponse>(`/notifications/${notificationId}/read`);
  }

  async markAllAsRead() {
    return api.patch<MarkAllReadResponse>("/notifications/read-all");
  }

  async deleteNotification(notificationId: string) {
    return api.delete<{ message: string }>(`/notifications/${notificationId}`);
  }

  async deleteAll() {
    return api.delete<{ message: string }>("/notifications/delete/delete-all");
  }
}

export const notificationsService = new NotificationsService();
