"use client";
import { useEffect } from "react";
import { useWebSocketStore } from "@/stores/websocket-store";
import { useChatStore } from "@/stores/chat-store";

/**
 * Nudges a dropped socket back up if it's exhausted its own reconnection
 * attempts. Each (re)connect mints its own fresh ticket (see chat-socket.ts /
 * socket.ts), so there's no token to refresh here anymore — just retry.
 */
export function LeftBarPing() {
  const { isConnected, initializeSocket } = useWebSocketStore();
  const { isConnected: isChatConnected, initializeChatSocket } =
    useChatStore();

  useEffect(() => {
    const interval = setInterval(() => {
      if (!isConnected) initializeSocket();
      if (!isChatConnected) initializeChatSocket();
    }, 10000);

    return () => clearInterval(interval);
  }, [isConnected, isChatConnected, initializeSocket, initializeChatSocket]);

  return null;
}
