import { useEffect } from "react";
import { useWebSocketStore } from "../../stores/websocket-store";

export const useWebSocket = () => {
  //* Notification list/badge state is not part of this store any more — read it with
  //* `useNotifications()` / `useUnreadCount()` (React Query owns it).
  const {
    socket,
    isConnected,
    onlineUsers,
    initializeSocket,
    getOnlineStatus,
    resetPreferences,
    checkPermission,
  } = useWebSocketStore();

  //* Auto-initialize socket on mount
  useEffect(() => {
    initializeSocket();

    return () => {
      // We might not want to disconnect on unmount
      // because other components might still need it
      // So we'll leave it connected
    };
  }, [initializeSocket]);

  return {
    socket,
    isConnected,
    onlineUsers,
    getOnlineStatus,
    resetPreferences,
    checkPermission,
  };
};

//* Hook for checking online status of specific users
export const useOnlineStatus = (userIds: string[]) => {
  const { onlineUsers, getOnlineStatus } = useWebSocket();

  useEffect(() => {
    if (userIds.length > 0) {
      getOnlineStatus(userIds);
    }
  }, [userIds, getOnlineStatus]);

  return userIds.map((userId) => ({
    userId,
    isOnline: onlineUsers.get(userId) || false,
  }));
};

//* Hook for notification preferences
export const useNotificationPreferences = () => {
  const { resetPreferences, checkPermission } = useWebSocket();

  return {
    resetPreferences,
    checkPermission,
  };
};
