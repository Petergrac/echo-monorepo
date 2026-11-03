import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { notificationsService } from "@/lib/api/notifications";
import {
  MarkAllReadResponse,
  MarkReadResponse,
  Notification,
  UnreadCountResponse,
} from "@/types/notification";
import { useUniversalInfiniteQuery } from "./useUniversalInfiniteQuery";
import { toast } from "sonner";
import api from "../api/axios";
import {
  NOTIFICATIONS_QUERY_KEY,
  UNREAD_COUNT_QUERY_KEY,
  adjustUnreadCountInCache,
  clearNotificationsCache,
  findNotification,
  markAllNotificationsReadInCache,
  markNotificationReadInCache,
  removeNotificationFromCache,
  restoreNotifications,
  setUnreadCountInCache,
  snapshotNotifications,
  type NotificationsSnapshot,
} from "../notifications/cache";

//* ============================= READS =============================

/** The list is read straight from the React Query cache — no merging with a second
 * client-side copy. Socket events and mutations write into that same cache. */
export function useNotifications() {
  const {
    data,
    hasNextPage,
    refetch,
    isFetchingNextPage,
    fetchNextPage,
    isError,
    isLoading,
  } = useUniversalInfiniteQuery<Notification>(
    [NOTIFICATIONS_QUERY_KEY],
    "notifications",
    20,
  );

  const notifications = data?.pages.flatMap((page) => page.items) ?? [];

  return {
    notifications,
    refetch,
    hasNextPage,
    totalItems: notifications.length,
    isError,
    isFetchingNextPage,
    isLoading,
    fetchNextPage,
  };
}

/** Unread count is a normal query. Socket `unread_count` events write into it via
 * `setUnreadCountInCache`, so there is a single value and a single owner. */
export function useUnreadCount() {
  const query = useQuery<UnreadCountResponse>({
    queryKey: [UNREAD_COUNT_QUERY_KEY],
    queryFn: async () => {
      const { data } = await notificationsService.getUnreadCount();
      return data;
    },
    refetchOnWindowFocus: false,
  });

  return {
    isLoading: query.isLoading,
    isError: query.isError,
    count: query.data?.count ?? 0,
  };
}

//* ============================ MUTATIONS ============================

interface MutationContext {
  snapshot: NotificationsSnapshot;
  wasUnread: boolean;
}

/** Marks one notification read. The PATCH is the only place the write happens;
 * the list and the badge move immediately and roll back together on failure. */
export function useMarkAsRead() {
  const queryClient = useQueryClient();

  return useMutation<MarkReadResponse, Error, string, MutationContext>({
    mutationFn: async (notificationId) => {
      const { data } = await notificationsService.markAsRead(notificationId);
      return data;
    },
    onMutate: async (notificationId) => {
      await queryClient.cancelQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
      await queryClient.cancelQueries({ queryKey: [UNREAD_COUNT_QUERY_KEY] });

      const snapshot = snapshotNotifications();
      const wasUnread = findNotification(notificationId)?.read === false;

      markNotificationReadInCache(notificationId);
      if (wasUnread) adjustUnreadCountInCache(-1);

      return { snapshot, wasUnread };
    },
    onError: (_error, _notificationId, context) => {
      if (context) restoreNotifications(context.snapshot);
      toast.error("Could not mark the notification as read");
    },
    onSuccess: (data) => {
      //* The server's count is authoritative — no follow-up refetch.
      if (data?.unreadCount !== undefined) {
        setUnreadCountInCache(data.unreadCount);
      }
    },
  });
}

export function useMarkAllAsRead() {
  const queryClient = useQueryClient();

  return useMutation<MarkAllReadResponse, Error, void, MutationContext>({
    mutationFn: async () => {
      const { data } = await notificationsService.markAllAsRead();
      return data;
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
      await queryClient.cancelQueries({ queryKey: [UNREAD_COUNT_QUERY_KEY] });

      const snapshot = snapshotNotifications();
      markAllNotificationsReadInCache();
      setUnreadCountInCache(0);

      return { snapshot, wasUnread: true };
    },
    onError: (_error, _variables, context) => {
      if (context) restoreNotifications(context.snapshot);
      toast.error("Could not mark all notifications as read");
    },
    onSuccess: (data) => {
      if (data?.unreadCount !== undefined) {
        setUnreadCountInCache(data.unreadCount);
      }
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string, MutationContext>({
    mutationFn: async (notificationId) => {
      await notificationsService.deleteNotification(notificationId);
    },
    onMutate: async (notificationId) => {
      await queryClient.cancelQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] });

      const snapshot = snapshotNotifications();
      const wasUnread = findNotification(notificationId)?.read === false;

      removeNotificationFromCache(notificationId);
      if (wasUnread) adjustUnreadCountInCache(-1);

      return { snapshot, wasUnread };
    },
    onError: (_error, _notificationId, context) => {
      if (context) restoreNotifications(context.snapshot);
      toast.error("Failed to delete notification");
    },
  });
}

export function useDeleteAllNotifications() {
  const queryClient = useQueryClient();

  return useMutation<{ message: string }, Error, void, MutationContext>({
    mutationFn: async () => {
      const { data } = await notificationsService.deleteAll();
      return data;
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
      await queryClient.cancelQueries({ queryKey: [UNREAD_COUNT_QUERY_KEY] });

      const snapshot = snapshotNotifications();
      clearNotificationsCache();
      setUnreadCountInCache(0);

      return { snapshot, wasUnread: true };
    },
    onSuccess: () => {
      toast.success("All notifications have been deleted");
      //* Refetch the (now empty) pages so pagination cursors match the server.
      queryClient.invalidateQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
    },
    onError: (_error, _variables, context) => {
      if (context) restoreNotifications(context.snapshot);
      toast.error("Notifications could not be deleted");
    },
  });
}

//* ============================ FOLLOW / MUTE ============================

export function useFollowToggle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (targetName: string) => {
      await api.post(`/users/${targetName}/follow`);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["posts"],
      }),
  });
}
export function useMuteToggle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, mute }: { userId: string; mute: boolean }) => {
      await api.post(`/notifications/preferences/mute-user`, {
        userId,
        mute,
      });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["user-preferences"],
      }),
  });
}
