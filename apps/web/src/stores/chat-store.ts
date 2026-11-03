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
import type { MessageType } from "@echo/shared";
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
  conversations: Conversation[];
  activeConversation: Conversation | null;
  //* Message data itself lives only in the TanStack Query cache (see
  //* lib/chat/messages-cache.ts) — this store no longer keeps a parallel copy.
  typingUsers: Map<string, UserTyping[]>; // conversationId -> typing users
  onlineUsers: Set<string>;

  //* Actions
  initializeChatSocket: () => void;
  disconnectSocket: () => void;

  //* Conversation actions
  setConversations: (conversations: Conversation[]) => void;
  addOrUpdateConversation: (conversation: Conversation) => void;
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

/** Emits send_message and awaits its ack, marking the optimistic message failed on error/timeout. */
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
    }
    //* On success the sender's own socket also receives the `new_message` echo
    //* (it's a room member), which reconciles the optimistic entry by clientMessageId.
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
  conversations: [],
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

      //* Update conversation last message
      const conversations = get().conversations;
      const conversationIndex = conversations.findIndex(
        (c) => c.id === conversationId,
      );

      if (conversationIndex > -1) {
        set(
          produce((state: ChatState) => {
            state.conversations[conversationIndex].lastMessage = chatMessage;
            state.conversations[conversationIndex].lastMessageAt =
              chatMessage.createdAt;

            //* If not active conversation, increment unread count
            if (state.activeConversation?.id !== conversationId) {
              state.conversations[conversationIndex].unreadCount += 1;
            }

            //* Sort conversations by last message
            state.conversations.sort(
              (a, b) =>
                new Date(b.lastMessageAt).getTime() -
                new Date(a.lastMessageAt).getTime(),
            );
          }),
        );
      }

      //* Already viewing this conversation — mark the live message read right
      //* away instead of leaving it to accumulate until the user re-opens it.
      const currentUser = useAuthStore.getState().user;
      if (
        get().activeConversation?.id === conversationId &&
        currentUser &&
        chatMessage.sender.id !== currentUser.id
      ) {
        markMessagesAsReadSocket(conversationId, [chatMessage.id]);
        //* Server's `messages_read` broadcast excludes the sender's own socket
        //* (see the identical note in useChat's markVisibleMessagesRead) — apply
        //* it locally too, or this message stays "unread" from this client's own
        //* point of view and gets re-marked on every unrelated cache update.
        applyMessagesRead(conversationId, currentUser.id, [chatMessage.id]);
      }

      //* Show notification if not in active conversation
      if (get().activeConversation?.id !== conversationId) {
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
        message: ChatMessage;
        unreadCount: number;
      }) => {
        set(
          produce((state: ChatState) => {
            const index = state.conversations.findIndex(
              (c) => c.id === data.conversationId,
            );
            if (index > -1) {
              state.conversations[index].unreadCount = data.unreadCount;
            }
          }),
        );
        //* This is the event for a message in a conversation the user is NOT
        //* currently viewing — i.e. the one that arrives while they are on
        //* /feed, /explore, anywhere. It used to toast silently: sound and
        //* vibration lived only in `new_message`, which requires the socket to
        //* already be in that conversation's room. `new_notification` (the bell
        //* event) skips audio for MESSAGE to avoid a double sound, so this is
        //* the only place feedback can come from here.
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

      //* Keep the conversation-list preview in sync if the edited message is
      //* the last one shown there — otherwise it only catches up on refetch.
      const conversations = get().conversations;
      const conversationIndex = conversations.findIndex(
        (c) => c.id === data.conversationId,
      );
      if (
        conversationIndex > -1 &&
        conversations[conversationIndex].lastMessage?.id === edited.id
      ) {
        set(
          produce((state: ChatState) => {
            state.conversations[conversationIndex].lastMessage = edited;
          }),
        );
      }
    });

    socket.on("conversation_updated", (conversation) => {
      get().addOrUpdateConversation(conversation);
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
  setConversations: (conversations) => {
    set({ conversations });
  },

  addOrUpdateConversation: (conversation) => {
    set(
      produce((state: ChatState) => {
        const index = state.conversations.findIndex(
          (c) => c.id === conversation.id,
        );
        if (index > -1) {
          state.conversations[index] = conversation;
        } else {
          state.conversations.unshift(conversation);
        }

        //* Sort by last message
        state.conversations.sort(
          (a, b) =>
            new Date(b.lastMessageAt).getTime() -
            new Date(a.lastMessageAt).getTime(),
        );
      }),
    );
  },

  setActiveConversation: (conversation) => {
    set({ activeConversation: conversation });

    //* Clear unread count for this conversation
    if (conversation) {
      set(
        produce((state: ChatState) => {
          const convIndex = state.conversations.findIndex(
            (c) => c.id === conversation.id,
          );
          if (convIndex > -1) {
            state.conversations[convIndex].unreadCount = 0;
          }
        }),
      );
    }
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
    const clientMessageId = crypto.randomUUID();

    //* Optimistic update
    upsertMessage(conversationId, {
      id: clientMessageId,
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
      replyTo?.id,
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
      message.replyTo?.id,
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
