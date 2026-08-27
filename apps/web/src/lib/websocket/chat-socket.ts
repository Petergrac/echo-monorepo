import type {
  ChatClientToServerEvents,
  ChatServerToClientEvents,
  SendMessage,
} from "@echo/shared";
import { io, Socket } from "socket.io-client";

const CHAT_WS_URL = process.env.NEXT_PUBLIC_WS_URL || "http://localhost:3000";

//* Chat Socket instance
let chatSocket: Socket | null = null;

//* Event types specific to chat — reconciled against what chat.gateway.ts actually
//* emits/listens for (see @echo/shared's chat contract).
export type ChatWebSocketEventMap = ChatClientToServerEvents &
  ChatServerToClientEvents;

//* 1. Initialize chat socket
export const initializeChatSocket = (accessToken: string): Socket => {
  if (chatSocket?.connected) {
    return chatSocket;
  }

  chatSocket = io(`${CHAT_WS_URL}/chat`, {
    withCredentials: true,
    auth: {
      token: accessToken,
    },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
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
  emitChatEvent("join_conversation", { conversationId });
};

//* 6. Leave conversation room
export const leaveConversationRoom = (conversationId: string): void => {
  emitChatEvent("leave_conversation", { conversationId });
};

//* 7. Send message
export const sendChatMessage = (
  conversationId: string,
  message: SendMessage,
): void => {
  emitChatEvent("send_message", { conversationId, message });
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
