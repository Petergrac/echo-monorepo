import { create } from "zustand";

interface UniversalType {
  //* States
  mutedUsers: string[];

  //* Actions
  setMutedUsers: (mutedUsers: string[]) => void;
}

/** `mutedUsers` is read by the feed/list views to dim posts from muted authors.
 * Sound/vibration settings live in `websocket-store`, which the server fills via
 * `sound_settings` — the duplicate `soundEnabled` field that used to sit here was
 * never read and never written. */
export const useUniversalStore = create<UniversalType>((set) => ({
  mutedUsers: [],
  setMutedUsers: (mutedUsers) => set({ mutedUsers }),
}));
