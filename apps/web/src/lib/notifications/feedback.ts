import { soundManager } from "@/lib/sound";

/**
 * * The two audio assets live in `public/`, so they are served from the site root.
 *
 * A leading slash is load-bearing: `new Audio("./notification-sound.wav")` resolves
 * against the *current route*, so it silently 404'd on anything but the root-level
 * pages (`/posts/…`, `/messages/…`, `/profile/…`). Notification feedback has to be
 * path-independent — it fires wherever the user happens to be.
 */
export const NOTIFICATION_SOUND = "/notification-sound.wav";
export const MESSAGE_SOUND = "/bubble-up.wav";

/**
 * Plays the notification sound and/or vibrates, honouring the user's preferences.
 *
 * The settings are passed in rather than read from `useWebSocketStore` here: both
 * callers (the notification socket store and the chat store) already hold them, and
 * importing the store from this module would create an import cycle with
 * `websocket-store.ts`.
 */
export function playNotificationFeedback(
  soundPath: string,
  soundEnabled: boolean,
  vibrationEnabled: boolean,
): void {
  if (soundEnabled) {
    soundManager.play(soundPath, 1);
  }
  //* `navigator.vibrate` does not exist on desktop browsers (and is blocked on
  //* iOS Safari), so it must be feature-checked or the handler throws.
  if (
    vibrationEnabled &&
    typeof navigator !== "undefined" &&
    typeof navigator.vibrate === "function"
  ) {
    navigator.vibrate(200);
  }
}
