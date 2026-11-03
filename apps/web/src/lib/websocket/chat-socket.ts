import type {
  ChatClientToServerEvents,
  ChatServerToClientEvents,
  SendMessage,
  SendMessageAck,
} from "@echo/shared";
import { io, Socket } from "socket.io-client";
import { fetchWsTicket } from "./ticket";

const CHAT_WS_URL = process.env.NEXT_PUBLIC_WS_URL || "http://localhost:3000";

//* Chat Socket instance
let chatSocket: Socket | null = null;

//* `emitChatEvent` drops joins while the socket is connecting, so the server never
//* sees the room membership it uses to pick `new_message` over `message_notification`.
let pendingJoinConversationId: string | null = null;

//* Event types specific to chat — reconciled against what chat.gateway.ts actually
//* emits/listens for (see @echo/shared's chat contract).
export type ChatWebSocketEventMap = ChatClientToServerEvents &
  ChatServerToClientEvents;

const SEND_MESSAGE_ACK_TIMEOUT_MS = 10_000;

//* 1. Initialize chat socket — authenticates with a fresh single-use ticket on
//*   every connect/reconnect attempt, never a client-held JWT.
export const initializeChatSocket = (): Socket => {
  //* Reuse the existing instance even while it's mid-handshake or backed off in
  //* its own reconnect loop — checking `.connected` here let two callers racing
  //* within that window (e.g. AuthProvider's mount effect and LeftBarPing's 10s
  //* poll) each spin up a brand-new `io()` client. Every extra client keeps
  //* reconnecting and re-fetching a ws-ticket independently, which is what was
  //* flooding `/auth/ws-ticket` into rate-limiting (see MSG-ARCH-2).
  if (chatSocket) {
    return chatSocket;
  }

  chatSocket = io(`${CHAT_WS_URL}/chat`, {
    withCredentials: true,
    auth: async (cb) => {
      try {
        cb({ ticket: await fetchWsTicket() });
      } catch {
        cb({});
      }
    },
    transports: ["websocket"],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  });

  //* Replay the held join on every connect — room membership dies with the socket.
  chatSocket.on("connect", () => {
    const pending = pendingJoinConversationId;
    pendingJoinConversationId = null;
    if (pending) {
      chatSocket?.emit("join_conversation", { conversationId: pending });
    }
  });

  return chatSocket;
};

//* 2. Get the chat socket instance
export const getChatSocket = (): Socket | null => {
  return chatSocket;
};

//* 3. Cleanup
export const disconnectChatSocket = (): void => {
  if (chatSocket) {
    chatSocket.disconnect();
    chatSocket = null;
  }
};

//* 4. Helper to emit chat events
export const emitChatEvent = <T extends keyof ChatWebSocketEventMap>(
  event: T,
  data: ChatWebSocketEventMap[T],
): void => {
  if (chatSocket?.connected) {
    chatSocket.emit(event, data);
  }
};

//* 5. Join conversation room
export const joinConversationRoom = (conversationId: string): void => {
  if (!chatSocket?.connected) {
    //* Held until `connect` instead of dropped, or an open conversation gets
    //* notifications rather than live messages.
    pendingJoinConversationId = conversationId;
    return;
  }
  pendingJoinConversationId = null;
  chatSocket.emit("join_conversation", { conversationId });
};

//* 6. Leave conversation room
export const leaveConversationRoom = (conversationId: string): void => {
  if (pendingJoinConversationId === conversationId) {
    pendingJoinConversationId = null;
  }
  emitChatEvent("leave_conversation", { conversationId });
};

//* 7. Send message — acknowledged: the server persists then acks via the
//*    socket.io callback, so the caller knows sent/failed instead of guessing.
export const sendChatMessage = (
  conversationId: string,
  message: SendMessage,
): Promise<SendMessageAck> => {
  return new Promise((resolve, reject) => {
    if (!chatSocket?.connected) {
      reject(new Error("Chat socket not connected"));
      return;
    }

    const timeout = setTimeout(() => {
      reject(new Error("Timed out waiting for send_message ack"));
    }, SEND_MESSAGE_ACK_TIMEOUT_MS);

    chatSocket.emit(
      "send_message",
      { conversationId, message },
      (ack: SendMessageAck) => {
        clearTimeout(timeout);
        resolve(ack);
      },
    );
  });
};

//* 8. Typing indicators
export const startTyping = (conversationId: string): void => {
  emitChatEvent("typing_start", { conversationId });
};

export const stopTyping = (conversationId: string): void => {
  emitChatEvent("typing_stop", { conversationId });
};

//* 9. Reactions
export const addReaction = (messageId: string, emoji: string): void => {
  emitChatEvent("add_reaction", { messageId, emoji });
};

//* 10. Mark messages as read
export const markMessagesAsRead = (
  conversationId: string,
  messageIds: string[],
): void => {
  emitChatEvent("mark_read", { conversationId, messageIds });
};
