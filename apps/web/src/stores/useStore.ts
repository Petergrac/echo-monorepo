"use client";

import { create } from "zustand";
import api from "@/lib/api/axios";
import { UserType } from "@/types/user-type";
import { createContext, useContext, useMemo } from "react";
import { useWebSocketStore } from "./websocket-store";
import { useChatStore } from "./chat-store";

interface AuthState {
  //* User state
  user: UserType | null;
  isLoading: boolean;
  error: string | null;

  //* Auth state
  isAuthenticated: boolean;
  /** True once the client store holds this session's user; before that, `useCurrentUser`
   *  falls back to the server-provided user so SSR and hydration render the same tree. */
  seeded: boolean;
  lastFetched: number | null;

  //* Actions
  setUser: (user: UserType | null) => void;
  clearUser: () => void;
  fetchCurrentUser: (force?: boolean) => Promise<UserType | null>;
  updateUser: (updates: Partial<UserType>) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  getFullName: () => string;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  //* Initial state
  user: null,
  isLoading: false,
  error: null,
  isAuthenticated: false,
  seeded: false,
  lastFetched: null,

  //* Actions
  setUser: (user) => {
    set({
      user,
      isAuthenticated: !!user,
      seeded: true,
      lastFetched: user ? Date.now() : null,
      error: null,
    });
  },

  clearUser: () => {
    set({
      user: null,
      isAuthenticated: false,
      seeded: true,
      lastFetched: null,
      error: null,
    });
  },

  updateUser: (updates) => {
    const { user } = get();
    if (user) {
      set({
        user: { ...user, ...updates },
      });
    }
  },

  fetchCurrentUser: async (force = false) => {
    const state = get();

    //* Cache for 5 minutes unless forced
    const FIVE_MINUTES = 5 * 60 * 1000;
    const now = Date.now();
    if (
      !force &&
      state.user &&
      state.lastFetched &&
      now - state.lastFetched < FIVE_MINUTES
    ) {
      set({ seeded: true });
      return state.user;
    }

    set({ isLoading: true, error: null });

    try {
      const response = await api.get("/users/me");
      const userData = response.data;

      const user: UserType = {
        ...userData,
        createdAt: new Date(userData.createdAt),
      };

      set({
        user,
        isAuthenticated: true,
        seeded: true,
        isLoading: false,
        lastFetched: Date.now(),
        error: null,
      });

      return user;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error("Failed to fetch user:", error);

      let errorMessage = "Failed to load user profile";

      if (error.response?.status === 401) {
        errorMessage = "Session expired";
        set({ user: null, isAuthenticated: false, seeded: true });
      } else if (error.response?.status === 404) {
        errorMessage = "User profile not found";
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      }

      set({
        error: errorMessage,
        isLoading: false,
      });

      throw error;
    }
  },

  refreshUser: async () => {
    //* Force refresh user data
    await get().fetchCurrentUser(true);
  },

  logout: async () => {
    //* Clear local state
    set({
      user: null,
      isAuthenticated: false,
      seeded: true,
      lastFetched: null,
      error: null,
    });

    //* Drop the key left behind by the old persisted store.
    localStorage.removeItem("auth-storage");
    sessionStorage.clear();
    useWebSocketStore.getState().disconnectSocket();
    useChatStore.getState().disconnectSocket();

    return;
  },

  //* Helper methods
  getFullName: () => {
    const { user } = get();
    if (!user) return "";
    return `${user.firstName} ${user.lastName}`.trim();
  },
}));

/** The server-resolved user, available before the client store is seeded. */
export const AuthUserContext = createContext<UserType | null>(null);

//* Custom hooks
export const useCurrentUser = () => {
  const user = useAuthStore((state) => state.user);
  const seeded = useAuthStore((state) => state.seeded);
  const initialUser = useContext(AuthUserContext);
  //* Pre-seed the server value wins, so SSR and the hydration render agree.
  return seeded ? user : initialUser;
};
export const useIsAuthenticated = () =>
  useAuthStore((state) => state.isAuthenticated);
export const useAuthLoading = () => useAuthStore((state) => state.isLoading);
export const useAuthError = () => useAuthStore((state) => state.error);
export const useAuthActions = () => {
  const store = useAuthStore();

  return useMemo(
    () => ({
      fetchCurrentUser: store.fetchCurrentUser,
      logout: store.logout,
      updateUser: store.updateUser,
      refreshUser: store.refreshUser,
      setUser: store.setUser,
      clearUser: store.clearUser,
    }),
    [store],
  );
};
export const useUserFullName = () =>
  useAuthStore((state) => state.getFullName());
