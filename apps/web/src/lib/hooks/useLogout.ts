"use client";

import api from "@/lib/api/axios";
import { useAuthStore } from "@/stores/useStore";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

/**
 * Ends the session and returns to /login. Local state and cached queries are
 * cleared in a finally block so a failed logout call can never leave the user
 * stranded on an empty feed.
 */
export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const logout = useAuthStore((state) => state.logout);

  return async () => {
    try {
      //* Bounded wait: a stalled request must not keep the user signed in.
      await api.post("/auth/logout", undefined, { timeout: 5000 });
    } finally {
      logout();
      queryClient.clear();
      router.replace("/login");
    }
  };
}
