"use client";

import { useEffect } from "react";
import { AuthUserContext, useAuthStore } from "@/stores/useStore";
import { useWebSocketStore } from "@/stores/websocket-store";
import { useChatStore } from "@/stores/chat-store";
import type { UserType } from "@/types/user-type";

export function AuthProvider({
  initialUser,
  children,
}: {
  initialUser: UserType | null;
  children: React.ReactNode;
}) {
  const setUser = useAuthStore((state) => state.setUser);
  const fetchCurrentUser = useAuthStore((state) => state.fetchCurrentUser);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const initializeSocket = useWebSocketStore((state) => state.initializeSocket);
  const initializeChatSocket = useChatStore(
    (state) => state.initializeChatSocket,
  );

  useEffect(() => {
    //* The layout already resolved the session; this only mirrors it into the
    //* client store. A null result means SSR missed, so retry once in the background.
    if (initialUser) setUser(initialUser);
    else fetchCurrentUser().catch(() => {});
  }, [initialUser, setUser, fetchCurrentUser]);

  useEffect(() => {
    //* Sockets authenticate via a ticket minted from the httpOnly cookie — only
    //* worth attempting once we know the user is actually logged in.
    if (isAuthenticated) {
      initializeSocket();
      initializeChatSocket();
    }
  }, [isAuthenticated, initializeSocket, initializeChatSocket]);

  return (
    <AuthUserContext.Provider value={initialUser}>
      {children}
    </AuthUserContext.Provider>
  );
}
