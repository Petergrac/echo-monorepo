import { create } from "zustand";
import { enableMapSet, produce } from "immer";
import { Socket } from "socket.io-client";

enableMapSet();
import {
  initializeChatSocket,
  disconnectChatSocket,
  joinConversationRoom,
  leaveConversationRoom,
  sendChatMessage,
  startTyping as startTypingSocket,
  stopTyping as stopTypingSocket,
  addReaction as addReactionSocket,
  markMessagesAsRead as markMessagesAsReadSocket,
} from "@/lib/websocket/chat-socket";
import { toast } from "sonner";
import { ChatMessage, ChatType, Conversation } from "@/types/chat";
import type { MessageDto, MessageType } from "@echo/shared";
import { mapMessage } from "@/lib/mapper";
import {
  MESSAGE_SOUND,
  playNotificationFeedback,
} from "@/lib/notifications/feedback";
import { useWebSocketStore } from "./websocket-store";
import { useAuthStore } from "./useStore";
import {
  upsertMessage,
  patchMessage,
  getMessage,
  applyReactionAdded,
  applyReactionRemoved,
  applyMessagesRead,
  applyMessageDeleted,
} from "@/lib/chat/messages-cache";
import {
  applyLiveMessage,
  applyEditedMessage,
  incrementUnread,
  setUnreadCount,
} from "@/lib/chat/conversations-cache";
import { createUuid } from "@/lib/uuid";

export interface UserTyping {
  userId: string;
  username: string;
  typing: boolean;
  lastTypingAt: Date;
}

interface ChatState {
  //* State
  socket: Socket | null;
  isConnected: boolean;
  activeConversation: Conversation | null;
  //* Message data itself lives only in the TanStack Query cache (see
  //* lib/chat/messages-cache.ts) — this store no longer keeps a parallel copy.
  typingUsers: Map<string, UserTyping[]>; // conversationId -> typing users
  onlineUsers: Set<string>;

  //* Actions
  initializeChatSocket: () => void;
  disconnectSocket: () => void;

  //* Conversation actions
  setActiveConversation: (conversation: Conversation | null) => void;
  joinConversation: (conversationId: string) => void;
  leaveConversation: (conversationId: string) => void;

  //* Typing actions
  setTyping: (
    conversationId: string,
    userId: string,
    username: string,
    typing: boolean,
  ) => void;
  clearTyping: (conversationId: string) => void;

  //* Online status
  getOnlineUsers: () => void;
  addOnlineUser: (userId: string) => void;
  removeOnlineUser: (userId: string) => void;

  //* Socket actions
  sendMessage: (
    conversationId: string,
    content: string,
    type: ChatType,

    sender: {
      id: string;
      username: string;
      avatar?: string;
    },
    replyTo: ChatMessage | null,
  ) => void;
  retryMessage: (conversationId: string, messageId: string) => void;
  startTyping: (conversationId: string) => void;
  stopTyping: (conversationId: string) => void;
  addReaction: (messageId: string, emoji: string) => void;
  markMessagesRead: (conversationId: string, messageIds: string[]) => void;
}

/** Emits send_message and awaits its ack, adopting the server id on success and
 *  marking the optimistic message failed on error/timeout. */
async function performSend(
  conversationId: string,
  clientMessageId: string,
  content: string,
  type: ChatType,
  replyToId: string | undefined,
) {
  try {
    const ack = await sendChatMessage(conversationId, {
      content,
      type: type as MessageType,
      replyToId,
      clientMessageId,
    });
    if ("error" in ack) {
      patchMessage(conversationId, clientMessageId, {
        isError: true,
        isSending: false,
      });
      return;
    }
    //* Adopt the server id even if the room echo already did — a missed echo
    //* otherwise leaves the optimistic UUID as `id` for react/delete/edit.
    patchMessage(conversationId, clientMessageId, {
      id: ack.id,
      clientMessageId: ack.clientMessageId ?? clientMessageId,
      isSending: false,
      isError: false,
    });
  } catch {
    patchMessage(conversationId, clientMessageId, {
      isError: true,
      isSending: false,
    });
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  //* Initial state
  socket: null,
  isConnected: false,
  activeConversation: null,
  typingUsers: new Map(),
  onlineUsers: new Set(),

  //* Actions
  initializeChatSocket: () => {
    //* Guard on existence, not `.connected` — this action also registers every
    //* `.on()` listener below. Gating on `.connected` let two racing callers
    //* both pass while the (single, correctly-reused) socket was still mid-
    //* handshake, each attaching its own full set of listeners — every event
    //* then fired twice, three times, etc., compounding with however many
    //* extra socket instances the module-level singleton bug (see
    //* chat-socket.ts) had also created at the same moment.
    const currentSocket = get().socket;
    if (currentSocket) {
      return;
    }

    const socket = initializeChatSocket();

    //* Connection events
    socket.on("connect", () => {
      console.log("Chat WebSocket Connected");
      set({ isConnected: true });
      //* Socket.IO room membership doesn't survive a reconnect — a fresh
      //* underlying connection starts in no rooms. Without this, a reconnect
      //* while a conversation is open silently stops `new_message` from
      //* arriving for it (the server no longer sees this socket as "in the
      //* room" and falls back to `message_notification`, which updates the
      //* unread badge/toast but never touches the messages themselves).
      const activeConversationId = get().activeConversation?.id;
      if (activeConversationId) {
        joinConversationRoom(activeConversationId);
      }
    });

    socket.on("disconnect", () => {
      console.log("Chat WebSocket Disconnected");
      set({ isConnected: false });
    });

    socket.on("new_message", (data) => {
      //* An uncaught error anywhere below silently kills this handler with no
      //* console output and no retry — the optimistic bubble it was meant to
      //* reconcile is then stuck "Sending..." forever (ack already resolved
      //* successfully, so performSend's own error path never runs either).
      //* Reconcile first, defensively, before anything that could throw.
      let chatMessage: ChatMessage;
      try {
        chatMessage = mapMessage(data.message);
        upsertMessage(data.conversationId, chatMessage);
      } catch (error) {
        console.error(
          "Failed to reconcile incoming message — clearing isSending as a fallback:",
          error,
          data,
        );
        if (data.message?.clientMessageId) {
          patchMessage(data.conversationId, data.message.clientMessageId, {
            isSending: false,
          });
        }
        return;
      }
      const conversationId = data.conversationId;
      const isActive = get().activeConversation?.id === conversationId;

      //* Conversation previews live in the query cache now — no Zustand mirror
      //* for a background refetch to overwrite with stale data.
      applyLiveMessage(conversationId, chatMessage);

      //* The room includes the sender's other sockets and the server never counts
      //* a sender as unread, so own messages must not bump the badge or notify.
      const currentUser = useAuthStore.getState().user;
      const isOwn = !!currentUser && chatMessage.sender.id === currentUser.id;
      if (!isActive && !isOwn) incrementUnread(conversationId);

      //* Already viewing this conversation — mark the live message read right
      //* away instead of leaving it to accumulate until the user re-opens it.
      if (isActive && chatMessage.id && currentUser && !isOwn) {
        markMessagesAsReadSocket(conversationId, [chatMessage.id]);
        //* Server's `messages_read` broadcast excludes the sender's own socket
        //* (see the identical note in useChat's markVisibleMessagesRead) — apply
        //* it locally too, or this message stays "unread" from this client's own
        //* point of view and gets re-marked on every unrelated cache update.
        applyMessagesRead(conversationId, currentUser.id, [chatMessage.id]);
      }

      //* Show notification if not in active conversation
      if (!isActive && !isOwn) {
        const { soundEnabled, vibrationEnabled } = useWebSocketStore.getState();
        playNotificationFeedback(
          MESSAGE_SOUND,
          soundEnabled,
          vibrationEnabled,
        );
        toast.info("New message", {
          description: `${
            chatMessage.sender.username
          }: ${chatMessage.content.substring(0, 50)}...`,
        });
      }
    });

    socket.on(
      "message_notification",
      (data: {
        conversationId: string;
        /** Wire shape (`MessageDto`), not the mapped `ChatMessage`. */
        message: MessageDto;
        unreadCount: number;
      }) => {
        //* Also sent when the timeline is open but the room join never landed
        //* (cold-load race, reconnect) — reconcile, don't just bump the badge.
        let chatMessage: ChatMessage | null = null;
        try {
          chatMessage = mapMessage(data.message);
          upsertMessage(data.conversationId, chatMessage);
        } catch (error) {
          console.error("Failed to apply message_notification:", error, data);
        }

        const isActive = get().activeConversation?.id === data.conversationId;

        //* The list preview used to move only on `new_message`.
        if (chatMessage) applyLiveMessage(data.conversationId, chatMessage);
        //* Viewing it means read — the server's count predates our mark_read.
        setUnreadCount(data.conversationId, isActive ? 0 : data.unreadCount);

        if (chatMessage?.id && isActive) {
          const currentUser = useAuthStore.getState().user;
          if (currentUser && chatMessage.sender.id !== currentUser.id) {
            markMessagesAsReadSocket(data.conversationId, [chatMessage.id]);
            applyMessagesRead(data.conversationId, currentUser.id, [
              chatMessage.id,
            ]);
          }
          //* Already on screen — no toast, no sound (matches `new_message`).
          return;
        }

        //* The only feedback source for messages outside the room — the bell's
        //* `new_notification` handler deliberately skips audio for MESSAGE.
        const { soundEnabled, vibrationEnabled } = useWebSocketStore.getState();
        playNotificationFeedback(
          MESSAGE_SOUND,
          soundEnabled,
          vibrationEnabled,
        );
        toast.info("New message", {
          description: `${data.message.sender.username}: ${data.message.content.substring(0, 50)}...`,
        });
      },
    );

    socket.on("user_typing", (data) => {
      get().setTyping(
        data.conversationId,
        data.userId,
        data.username,
        data.typing,
      );
    });

    socket.on("reaction_added", (data) => {
      if (data.reaction) {
        applyReactionAdded(data.conversationId, data.messageId, data.reaction);
      }
    });

    socket.on("reaction_removed", (data) => {
      applyReactionRemoved(
        data.conversationId,
        data.messageId,
        data.userId,
        data.emoji,
      );
    });

    socket.on("messages_read", (data) => {
      applyMessagesRead(data.conversationId, data.userId, data.messageIds);
    });

    socket.on("message_deleted", (data) => {
      applyMessageDeleted(data.conversationId, data.messageId);
    });

    socket.on("message_edited", (data) => {
      const edited = mapMessage(data.message);
      upsertMessage(data.conversationId, edited);
      //* Keeps the list preview in sync when the edited message is the last one.
      applyEditedMessage(data.conversationId, edited);
    });

    socket.on("error", (error) => {
      console.error("Chat WebSocket error:", error);
      toast.error("Chat error", {
        description: error.message,
      });
    });

    socket.on("online_users", (data: { onlineUsers: string[] }) => {
      set({ onlineUsers: new Set(data.onlineUsers) });
    });

    set({ socket });
  },

  disconnectSocket: () => {
    const { socket } = get();
    if (socket) {
      disconnectChatSocket();
      set({ socket: null, isConnected: false });
    }
  },

  //* Conversation actions
  setActiveConversation: (conversation) => {
    set({ activeConversation: conversation });
    //* Opening a conversation clears its badge in the cached list.
    if (conversation) setUnreadCount(conversation.id, 0);
  },

  joinConversation: (conversationId) => {
    joinConversationRoom(conversationId);
  },

  leaveConversation: (conversationId) => {
    leaveConversationRoom(conversationId);
  },

  //* Typing actions
  setTyping: (conversationId, userId, username, typing) => {
    set(
      produce((state: ChatState) => {
        if (!state.typingUsers.has(conversationId)) {
          state.typingUsers.set(conversationId, []);
        }

        const typingList = state.typingUsers.get(conversationId)!;
        const existingIndex = typingList.findIndex((u) => u.userId === userId);

        if (typing) {
          if (existingIndex > -1) {
            typingList[existingIndex] = {
              userId,
              username,
              typing,
              lastTypingAt: new Date(),
            };
          } else {
            typingList.push({
              userId,
              username,
              typing,
              lastTypingAt: new Date(),
            });
          }
        } else if (existingIndex > -1) {
          typingList.splice(existingIndex, 1);
        }
      }),
    );
  },

  clearTyping: (conversationId) => {
    set(
      produce((state: ChatState) => {
        state.typingUsers.delete(conversationId);
      }),
    );
  },

  //* Online status
  getOnlineUsers: () => {
    const { socket } = get();
    if (socket) {
      socket.emit("get_online_users");
    }
  },

  addOnlineUser: (userId) => {
    set(
      produce((state: ChatState) => {
        state.onlineUsers.add(userId);
      }),
    );
  },

  removeOnlineUser: (userId) => {
    set(
      produce((state: ChatState) => {
        state.onlineUsers.delete(userId);
      }),
    );
  },

  //* Socket actions
  sendMessage: (
    conversationId,
    content,
    type: ChatType = "text",
    sender,
    replyTo,
  ) => {
    //* Idempotency key — reused on retry so a duplicate send never creates two messages.
    const clientMessageId = createUuid();

    //* Optimistic update — `id` stays null until the server ack supplies the real
    //* one, so nothing can mistake a client key for a server message id.
    upsertMessage(conversationId, {
      id: null,
      clientMessageId,
      content,
      type: type,
      status: "sent",
      sender: {
        id: sender.id,
        avatar: sender.avatar,
        username: sender.username,
      },
      conversationId,
      replyTo: replyTo,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reactions: [],
      readBy: [],
      isSending: true,
    });

    void performSend(
      conversationId,
      clientMessageId,
      content,
      type,
      replyTo?.id ?? undefined,
    );
  },

  retryMessage: (conversationId, messageId) => {
    const message = getMessage(conversationId, messageId);
    if (!message?.clientMessageId) return;

    patchMessage(conversationId, messageId, {
      isError: false,
      isSending: true,
    });

    void performSend(
      conversationId,
      message.clientMessageId,
      message.content,
      message.type,
      message.replyTo?.id ?? undefined,
    );
  },

  startTyping: (conversationId) => {
    startTypingSocket(conversationId);
  },

  stopTyping: (conversationId) => {
    stopTypingSocket(conversationId);
  },

  addReaction: (messageId, emoji) => {
    addReactionSocket(messageId, emoji);
  },

  markMessagesRead: (conversationId, messageIds) => {
    markMessagesAsReadSocket(conversationId, messageIds);
  },
}));
