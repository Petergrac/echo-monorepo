"use client";

import { useEffect } from "react";
import { useAuthStore } from "@/stores/useStore";
import LeftBarSkeleton from "../layout/LeftBarSkeleton";
import PostDetailLoader from "../post/post-detail/PostDetailLoader";
import { useWebSocketStore } from "@/stores/websocket-store";
import { useChatStore } from "@/stores/chat-store";
import RightBarSkeleton from "../layout/RightBarSkeleton";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const fetchCurrentUser = useAuthStore((state) => state.fetchCurrentUser);
  const isLoading = useAuthStore((state) => state.isLoading);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const initializeSocket = useWebSocketStore((state) => state.initializeSocket);
  const initializeChatSocket = useChatStore(
    (state) => state.initializeChatSocket,
  );

  useEffect(() => {
    //* Fetch user on mount. Signed-out visitors are redirected to /login by the
    //* axios interceptor, so the rejection is expected and already handled.
    fetchCurrentUser().catch(() => {});
  }, [fetchCurrentUser]);

  useEffect(() => {
    //* Sockets authenticate via a ticket minted from the httpOnly cookie — only
    //* worth attempting once we know the user is actually logged in.
    if (isAuthenticated) {
      initializeSocket();
      initializeChatSocket();
    }
  }, [isAuthenticated, initializeSocket, initializeChatSocket]);

  //* 1.Show loading state while checking auth
  if (isLoading) {
    return (
      <div className="flex w-full justify-center mx-auto">
        <div className="hidden md:block">
          <LeftBarSkeleton />
        </div>
        <div className="flex flex-col w-150">
          {[1, 2, 3, 4].map((i) => (
            <PostDetailLoader key={i} />
          ))}
        </div>
        <div className="hidden md:block">
          <RightBarSkeleton />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
