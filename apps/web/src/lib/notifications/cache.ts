import type { QueryKey } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import type { Notification, UnreadCountResponse } from "@/types/notification";

/**
 * * Notification state lives in exactly one place: the React Query cache.
 *
 * `useNotifications` reads it, the mutations write to it optimistically, and the
 * socket handlers (which run outside React) write to it through these helpers. The
 * old design kept a second copy in the Zustand store and merged the two on render,
 * which is why a mark-read could look applied and then be reverted by the next
 * fetch — the list had two owners and no authority.
 *
 * Matching is by key *prefix*: `useUniversalInfiniteQuery` appends its encoded extra
 * params to the key, so the live entry is `["notifications", ""]`, never exactly
 * `["notifications"]`.
 */
export const NOTIFICATIONS_QUERY_KEY = "notifications";
export const UNREAD_COUNT_QUERY_KEY = "unreadCount";

type NotificationPage = { items: Notification[] };
type NotificationsCache = { pages: NotificationPage[]; pageParams: unknown[] };

/** The cached list queries and unread count, captured before an optimistic write so
 * `onError` can put them back exactly as they were. */
export interface NotificationsSnapshot {
  lists: Array<[QueryKey, NotificationsCache | undefined]>;
  count: UnreadCountResponse | undefined;
}

function updateLists(
  updater: (items: Notification[]) => Notification[],
): void {
  queryClient.setQueriesData<NotificationsCache>(
    { queryKey: [NOTIFICATIONS_QUERY_KEY] },
    (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: updater(page.items),
        })),
      };
    },
  );
}

export function snapshotNotifications(): NotificationsSnapshot {
  return {
    lists:
      queryClient.getQueriesData<NotificationsCache>({
        queryKey: [NOTIFICATIONS_QUERY_KEY],
      }) ?? [],
    count: queryClient.getQueryData<UnreadCountResponse>([
      UNREAD_COUNT_QUERY_KEY,
    ]),
  };
}

export function restoreNotifications(snapshot: NotificationsSnapshot): void {
  for (const [key, data] of snapshot.lists) {
    if (data !== undefined) queryClient.setQueryData(key, data);
  }
  if (snapshot.count !== undefined) {
    queryClient.setQueryData([UNREAD_COUNT_QUERY_KEY], snapshot.count);
  }
}

/** Looks a notification up across every cached page — used to decide whether an
 * optimistic action should also move the unread count. */
export function findNotification(
  notificationId: string,
): Notification | undefined {
  const lists = queryClient.getQueriesData<NotificationsCache>({
    queryKey: [NOTIFICATIONS_QUERY_KEY],
  });
  for (const [, data] of lists) {
    for (const page of data?.pages ?? []) {
      const found = page.items.find((n) => n.id === notificationId);
      if (found) return found;
    }
  }
  return undefined;
}

export function addNotificationToCache(notification: Notification): void {
  updateLists((items) =>
    items.some((n) => n.id === notification.id)
      ? items
      : [notification, ...items],
  );
}

export function markNotificationReadInCache(notificationId: string): void {
  updateLists((items) =>
    items.map((n) => (n.id === notificationId ? { ...n, read: true } : n)),
  );
}

export function markAllNotificationsReadInCache(): void {
  updateLists((items) =>
    items.map((n) => (n.read ? n : { ...n, read: true })),
  );
}

export function removeNotificationFromCache(notificationId: string): void {
  updateLists((items) => items.filter((n) => n.id !== notificationId));
}

/** Empties every cached page and stops pagination. Without the `hasNextPage: false`
 * part, the infinite-scroll trigger could fetch the next page while the delete
 * request is still in flight and briefly repopulate the list. */
export function clearNotificationsCache(): void {
  queryClient.setQueriesData<NotificationsCache>(
    { queryKey: [NOTIFICATIONS_QUERY_KEY] },
    (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page, index) => {
          const pagination = (
            page as { pagination?: { hasNextPage: boolean } }
          ).pagination;
          const isLast = index === old.pages.length - 1;
          return {
            ...page,
            items: [],
            ...(isLast && pagination
              ? { pagination: { ...pagination, hasNextPage: false } }
              : {}),
          };
        }),
      };
    },
  );
}

export function setUnreadCountInCache(count: number): void {
  queryClient.setQueryData<UnreadCountResponse>(
    [UNREAD_COUNT_QUERY_KEY],
    { count: Math.max(0, count) },
  );
}

/** Optimistic ±1. Does nothing while the count has never loaded — the socket's
 * authoritative `unread_count` event (and the mutation response) fill it in, and a
 * blind `0 + delta` would be worse than leaving it unknown. */
export function adjustUnreadCountInCache(delta: number): void {
  queryClient.setQueryData<UnreadCountResponse>(
    [UNREAD_COUNT_QUERY_KEY],
    (old) => (old ? { count: Math.max(0, old.count + delta) } : old),
  );
}
