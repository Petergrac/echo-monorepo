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
import { soundManager } from "@/lib/sound";
import { useWebSocketStore } from "./websocket-store";
import { useAuthStore } from "./useStore";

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
  messages: Map<string, ChatMessage[]>; // conversationId -> messages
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

  //* Message actions
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateMessage: (
    conversationId: string,
    messageId: string,
    updates: Partial<ChatMessage>,
  ) => void;
  removeMessage: (conversationId: string, messageId: string) => void;
  clearMessages: (conversationId: string) => void;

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
  get: () => ChatState,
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
      get().updateMessage(conversationId, clientMessageId, {
        isError: true,
        isSending: false,
      });
    }
    //* On success the sender's own socket also receives the `new_message` echo
    //* (it's a room member), which reconciles the optimistic entry by clientMessageId.
  } catch {
    get().updateMessage(conversationId, clientMessageId, {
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
  messages: new Map(),
  typingUsers: new Map(),
  onlineUsers: new Set(),

  //* Actions
  initializeChatSocket: () => {
    const currentSocket = get().socket;
    if (currentSocket?.connected) {
      return;
    }

    const socket = initializeChatSocket();

    //* Connection events
    socket.on("connect", () => {
      console.log("Chat WebSocket Connected");
      set({ isConnected: true });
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
        get().addMessage(data.conversationId, chatMessage);
      } catch (error) {
        console.error(
          "Failed to reconcile incoming message — clearing isSending as a fallback:",
          error,
          data,
        );
        if (data.message?.clientMessageId) {
          get().updateMessage(
            data.conversationId,
            data.message.clientMessageId,
            { isSending: false },
          );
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
      }

      //* Show notification if not in active conversation
      if (get().activeConversation?.id !== conversationId) {
        const { soundEnabled, vibrationEnabled } = useWebSocketStore.getState();
        if (soundEnabled) {
          soundManager.play("./bubble-up.wav", 1);
        }
        if (vibrationEnabled) {
          navigator.vibrate(200);
        }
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
      const conversationId = get().activeConversation?.id;
      if (conversationId && data.reaction) {
        set(
          produce((state: ChatState) => {
            const messages = state.messages.get(conversationId) || [];
            const messageIndex = messages.findIndex(
              (m) => m.id === data.messageId,
            );

            if (messageIndex > -1) {
              if (!messages[messageIndex].reactions) {
                messages[messageIndex].reactions = [];
              }

              //* Remove existing reaction from same user
              messages[messageIndex].reactions = messages[
                messageIndex
              ].reactions!.filter(
                (r) =>
                  !(
                    r.userId === data.reaction!.userId &&
                    r.emoji === data.reaction!.emoji
                  ),
              );

              //* Add new reaction
              messages[messageIndex].reactions!.push({
                id: data.reaction.id,
                emoji: data.reaction.emoji,
                userId: data.reaction.userId,
                reactedAt: data.reaction.reactedAt,
              });
            }
          }),
        );
      }
    });

    socket.on("reaction_removed", (data) => {
      const conversationId = get().activeConversation?.id;
      if (conversationId) {
        set(
          produce((state: ChatState) => {
            const messages = state.messages.get(conversationId) || [];
            const messageIndex = messages.findIndex(
              (m) => m.id === data.messageId,
            );

            if (messageIndex > -1 && messages[messageIndex].reactions) {
              messages[messageIndex].reactions = messages[
                messageIndex
              ].reactions!.filter(
                (r) => !(r.userId === data.userId && r.emoji === data.emoji),
              );
            }
          }),
        );
      }
    });

    socket.on("messages_read", (data) => {
      //* Update read receipts
      const conversationId = get().activeConversation?.id;
      if (conversationId && data.conversationId === conversationId) {
        set(
          produce((state: ChatState) => {
            const messages = state.messages.get(conversationId) || [];
            messages.forEach((msg) => {
              if (data.messageIds.includes(msg.id)) {
                if (!msg.readBy) {
                  msg.readBy = [];
                }
                if (!msg.readBy.includes(data.userId)) {
                  msg.readBy.push(data.userId);
                }
              }
            });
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

  //* Message actions
  addMessage: (conversationId, message) => {
    set(
      produce((state: ChatState) => {
        if (!state.messages.has(conversationId)) {
          state.messages.set(conversationId, []);
        }
        const messages = state.messages.get(conversationId)!;

        //* Reconcile by clientMessageId — the server echoes it back, so this
        //* works even for two rapid identical messages from the same sender.
        const optimisticIndex = message.clientMessageId
          ? messages.findIndex(
              (m) => m.clientMessageId === message.clientMessageId,
            )
          : -1;

        if (optimisticIndex > -1) {
          //* REPLACE the optimistic message with the real one from the server
          messages[optimisticIndex] = message;
        } else {
          //* Otherwise, just add it if it's not a duplicate
          if (!messages.some((m) => m.id === message.id)) {
            messages.push(message);
          }
        }

        //* Keep messages sorted
        messages.sort(
          (a, b) =>
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
      }),
    );
  },

  updateMessage: (conversationId, messageId, updates) => {
    set(
      produce((state: ChatState) => {
        const messages = state.messages.get(conversationId);
        if (messages) {
          const index = messages.findIndex((m) => m.id === messageId);
          if (index > -1) {
            messages[index] = { ...messages[index], ...updates };
          }
        }
      }),
    );
  },

  removeMessage: (conversationId, messageId) => {
    set(
      produce((state: ChatState) => {
        const messages = state.messages.get(conversationId);
        if (messages) {
          const index = messages.findIndex((m) => m.id === messageId);
          if (index > -1) {
            messages.splice(index, 1);
          }
        }
      }),
    );
  },

  clearMessages: (conversationId) => {
    set(
      produce((state: ChatState) => {
        state.messages.delete(conversationId);
      }),
    );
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
    get().addMessage(conversationId, {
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
      get,
      conversationId,
      clientMessageId,
      content,
      type,
      replyTo?.id,
    );
  },

  retryMessage: (conversationId, messageId) => {
    const message = get()
      .messages.get(conversationId)
      ?.find((m) => m.id === messageId);
    if (!message?.clientMessageId) return;

    get().updateMessage(conversationId, messageId, {
      isError: false,
      isSending: true,
    });

    void performSend(
      get,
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
