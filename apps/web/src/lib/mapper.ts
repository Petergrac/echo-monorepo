import type { PageMeta } from "@echo/shared";
import {
  ApiConversation,
  ApiMessage,
  ChatMessage,
  Conversation,
  ConversationsPage,
} from "@/types/chat";

/** Shared by the client hook and the SSR prefetch — one mapping, no drift. */
export function mapConversationsPage(api: {
  conversations: ApiConversation[];
  pagination: PageMeta;
}): ConversationsPage {
  return {
    conversations: api.conversations.map(mapConversation),
    pagination: api.pagination,
  };
}

export function mapConversation(api: ApiConversation): Conversation {
  return {
    id: api.id,
    type: api.type,
    name: api.name,
    avatar: api.avatar,
    messageCount: api.messageCount,
    unreadCount: api.unreadCount ?? 0,
    lastMessage: api.lastMessage ? mapMessage(api.lastMessage) : undefined,
    lastMessageAt: api.lastMessageAt ?? api.createdAt,
    createdAt: api.createdAt,
    updatedAt: api.updatedAt,
    participants: api.participants.map((p) => ({
      id: p.user.id,
      username: p.user.username,
      avatar: p.user.avatar,
      isAdmin: p.isAdmin,
      isActive: p.isActive,
      notificationEnabled: p.notificationsEnabled,
      userId: p.userId,
      user: p.user,
      isOnline: false,
      joinedAt: p.joinedAt,
      unreadCount: p.unreadCount ?? 0,
    })),
    isOnline: false,
  };
}

export function mapMessage(api: ApiMessage): ChatMessage {
  return {
    id: api.id,
    content: api.content,
    type: api.type,
    conversationId: api.conversationId,
    createdAt: api.createdAt,
    updatedAt: api.updatedAt,
    status: api.status,
    sender: {
      id: api.sender.id,
      username: api.sender.username,
      avatar: api.sender.avatar,
    },
    reactions: api.reactions?.map((r) => ({
      id: r.id,
      emoji: r.emoji,
      userId: r.userId,
      reactedAt: r.reactedAt,
    })) ?? [],
    readBy: api.readReceipts?.map((r) => r.userId) ?? [],
    replyTo: api.replyTo ? mapMessage(api.replyTo) : null,
    clientMessageId: api.clientMessageId,
    media: api.media,
    deletedForEveryoneAt: api.deletedForEveryoneAt,
  };
}
