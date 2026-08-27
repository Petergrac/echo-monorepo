import type {
  NotificationClientToServerEvents,
  NotificationServerToClientEvents,
} from "@echo/shared";
import { io, Socket } from "socket.io-client";
import { fetchWsTicket } from "./ticket";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "http://localhost:3000";

//* Socket instance (will be initialized in the provider)
let socket: Socket | null = null;

//* Event types — reconciled against what notifications.gateway.ts actually emits/listens
//* for (see @echo/shared's notification contract). `get_muted_users`/`reset_notifications`/
//* `check_permission` are ack-style handlers (a return value, not a separate emitted event)
//* and are intentionally not modeled here.
export type WebSocketEventMap = NotificationClientToServerEvents &
  NotificationServerToClientEvents;

//* 1.Initialize socket — authenticates with a fresh single-use ticket on every
//*   connect/reconnect attempt, never a client-held JWT.
export const initializeSocket = (): Socket => {
  //* Reuse the existing instance even while it's mid-handshake or backed off in
  //* its own reconnect loop — see the identical fix (and its rationale) in
  //* chat-socket.ts's initializeChatSocket.
  if (socket) {
    return socket;
  }

  socket = io(WS_URL, {
    withCredentials: true,
    transports: ["websocket"],
    auth: async (cb) => {
      try {
        cb({ ticket: await fetchWsTicket() });
      } catch {
        cb({});
      }
    },
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  });

  return socket;
};

//* 2.Get the socket instance
export const getSocket = (): Socket | null => {
  return socket;
};

//* 3.Cleanup
export const disconnectSocket = (): void => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};
