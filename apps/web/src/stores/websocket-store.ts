import { create } from "zustand";
import { Socket } from "socket.io-client";
import type { Notification } from "@/types/notification";
import { initializeSocket, disconnectSocket } from "@/lib/websocket/socket";
import { toast } from "sonner";
import React from "react";
import {
  NOTIFICATION_SOUND,
  playNotificationFeedback,
} from "@/lib/notifications/feedback";
import {
  addNotificationToCache,
  clearNotificationsCache,
  markAllNotificationsReadInCache,
  markNotificationReadInCache,
  setUnreadCountInCache,
} from "@/lib/notifications/cache";

/**
 * * The socket store owns the connection and the toast/sound side effects — not
 * notification data.
 *
 * The list and the unread badge live in the React Query cache only (see
 * `lib/notifications/cache.ts`). Keeping a second copy here meant the badge could
 * disagree with the list, and a mark-read could be "undone" by the next fetch. The
 * handlers below write into the cache; nothing reads notification state from here.
 */
export interface WebSocketState {
  //* 1.State
  socket: Socket | null;
  isConnected: boolean;
  onlineUsers: Map<string, boolean>;
  soundEnabled: boolean;
  vibrationEnabled: boolean;

  //* Actions
  initializeSocket: () => void;
  disconnectSocket: () => void;
  getOnlineStatus: (userIds: string[]) => void;
  getMutedUsers: () => Promise<unknown>;
  resetPreferences: () => Promise<unknown>;
  checkPermission: (type: string) => Promise<boolean>;
  setSoundSettings: (soundEnabled: boolean, vibrationEnabled: boolean) => void;
}

export const useWebSocketStore = create<WebSocketState>((set, get) => ({
  //* Initial state
  socket: null,
  isConnected: false,
  onlineUsers: new Map(),
  soundEnabled: true,
  vibrationEnabled: true,

  //* Actions
  setSoundSettings: (soundEnabled: boolean, vibrationEnabled: boolean) => {
    set({ soundEnabled, vibrationEnabled });
  },

  initializeSocket: () => {
    //* Guard on existence, not `.connected` — see the identical fix (and its
    //* rationale) in chat-store.ts's initializeChatSocket.
    const currentSocket = get().socket;
    if (currentSocket) {
      return;
    }
    const socket = initializeSocket();

    //* Connection events
    socket.on("connect", () => {
      console.log("WebSocket connected");
      set({ isConnected: true });
    });

    socket.on("disconnect", () => {
      console.log("WebSocket disconnected");
      set({ isConnected: false });
    });
    socket.on(
      "sound_settings",
      (data: { soundEnabled: boolean; vibrationEnabled: boolean }) => {
        set({
          soundEnabled: data.soundEnabled,
          vibrationEnabled: data.vibrationEnabled,
        });
      },
    );
    socket.on("new_notification", (notification: Notification) => {
      //* A payload without id/actor cannot be rendered, inserted or keyed — the
      //* fan-out used to emit exactly that. Drop it rather than poison the cache;
      //* the next list fetch is the source of truth.
      if (!notification?.id || !notification?.actor) return;

      //* Insert into the cached list. The badge is NOT touched here: the server
      //* always follows `new_notification` with an authoritative `unread_count`.
      addNotificationToCache(notification);

      //* Chat already shows its own toast/sound for a new message
      //* (message_notification, in chat-store.ts) — bell notifications for
      //* MESSAGE only update the badge/list here, not a second toast.
      if (notification.type === "MESSAGE") return;

      //* Sound + vibration are preferences the server pushed on connect
      //* (`sound_settings`); `playNotificationFeedback` honours both.
      const { soundEnabled, vibrationEnabled } = get();
      playNotificationFeedback(
        NOTIFICATION_SOUND,
        soundEnabled,
        vibrationEnabled,
      );
      const notificationTitle = getNotificationTitle(notification);
      toast.success(notificationTitle, {
        description: getNotificationBody(notification),
        icon: React.createElement("img", {
          src: notification.actor.avatar,
          style: {
            width: "80px",
            height: "40px",
            aspectRatio: "1/1",
            borderRadius: "50%",
            objectFit: "cover",
          },
        }),
      });
      //* Show browser notification
      if (
        typeof window !== "undefined" &&
        Notification.permission === "granted"
      ) {
        const title = getNotificationTitle(notification);
        const body = getNotificationBody(notification);
        new Notification(title, { body, icon: notification.actor.avatar });
      }
    });

    //* Authoritative unread badge, pushed on connect and after every write.
    socket.on("unread_count", (data: { count: number }) => {
      if (typeof data?.count === "number") setUnreadCountInCache(data.count);
    });

    //* Mirrors of read markers another tab/device made over HTTP. Both handlers are
    //* idempotent — the producing tab already applied them optimistically.
    socket.on("notification_marked_as_read", (notification: Notification) => {
      if (notification?.id) markNotificationReadInCache(notification.id);
    });

    socket.on("mark_all_as_read", () => {
      markAllNotificationsReadInCache();
      setUnreadCountInCache(0);
    });

    socket.on(
      "online_status",
      (statuses: Array<{ userId: string; isOnline: boolean }>) => {
        const newMap = new Map(get().onlineUsers);
        statuses.forEach(({ userId, isOnline }) => {
          newMap.set(userId, isOnline);
        });
        set({ onlineUsers: newMap });
      },
    );
    socket.on("clear_notifications", () => {
      clearNotificationsCache();
      setUnreadCountInCache(0);
    });

    set({ socket });
  },

  disconnectSocket: () => {
    const { socket } = get();
    if (socket) {
      disconnectSocket();
      set({ socket: null, isConnected: false });
    }
  },

  getOnlineStatus: (userIds: string[]) => {
    const { socket } = get();
    if (socket?.connected) {
      socket.emit("get_online_status", { userIds });
    }
  },

  getMutedUsers: () => {
    return new Promise((resolve, reject) => {
      const { socket } = get();
      if (!socket?.connected) {
        reject(new Error("WebSocket not connected"));
        return;
      }

      socket.emit("get_muted_users", (response: unknown) => {
        if (response && typeof response === "object" && "error" in response) {
          reject(new Error((response as { error: string }).error));
        } else {
          resolve(response);
        }
      });
    });
  },

  resetPreferences: () => {
    return new Promise((resolve, reject) => {
      const { socket } = get();
      if (!socket?.connected) {
        reject(new Error("WebSocket not connected"));
        return;
      }

      socket.emit("reset_notifications", (response: unknown) => {
        if (response && typeof response === "object" && "error" in response) {
          reject(new Error((response as { error: string }).error));
        } else {
          resolve(response);
        }
      });
    });
  },

  checkPermission: (type: string) => {
    return new Promise((resolve, reject) => {
      const { socket } = get();
      if (!socket?.connected) {
        reject(new Error("WebSocket not connected"));
        return;
      }

      socket.emit("check_permission", { type }, (response: unknown) => {
        if (response && typeof response === "object" && "error" in response) {
          reject(new Error((response as { error: string }).error));
        } else if (
          response &&
          typeof response === "object" &&
          "allowed" in response
        ) {
          resolve((response as { allowed: boolean }).allowed);
        } else {
          resolve(false);
        }
      });
    });
  },

}));

//* Helper functions to generate notification text
function getNotificationTitle(notification: Notification): string {
  const actorName = notification.actor.firstName || notification.actor.username;

  switch (notification.type) {
    case "LIKE":
      return `${actorName} liked your post`;
    case "REPLY":
      return `${actorName} replied to your post`;
    case "REPOST":
      return `${actorName} reposted your post`;
    case "FOLLOW":
      return `${actorName} followed you`;
    case "MENTION":
      return `${actorName} mentioned you`;
    case "MESSAGE":
      return `${actorName} sent you a message`;
    case "SYSTEM":
      return "System notification";
    default:
      return "New notification";
  }
}

function getNotificationBody(notification: Notification): string {
  switch (notification.type) {
    case "LIKE":
      return "Click to view the post";
    case "REPLY":
      return "Click to view the reply";
    case "REPOST":
      return "Click to view the repost";
    case "FOLLOW":
      return "Click to view their profile";
    case "MENTION":
      return "Click to view the post";
    case "MESSAGE":
      return "Click to view the conversation";
    case "SYSTEM":
      return "Check your notifications for details";
    default:
      return "View notification";
  }
}
