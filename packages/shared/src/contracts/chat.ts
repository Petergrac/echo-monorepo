import { z } from 'zod';
import { ConversationType, MessageStatus, MessageType } from '../enums';
import type { UserSummary } from './user';

export interface ReactionDto {
  id: string;
  emoji: string;
  userId: string;
  reactedAt: string;
}

export interface ReadReceiptDto {
  userId: string;
  readAt: string;
}

/**
 * Chat attachments aren't limited to image/video/gif (unlike post media) — audio and
 * document uploads must stay renderable, so this carries the real MIME type rather than
 * the narrower `MediaResourceType` enum used by post/reply media.
 */
export interface MessageMediaDto {
  url: string;
  publicId: string;
  mimeType: string;
  width?: number;
  height?: number;
  duration?: number;
  bytes?: number;
}

export interface MessageDto {
  id: string;
  content: string;
  type: MessageType;
  status: MessageStatus;
  conversationId: string;
  sender: UserSummary;
  replyTo?: MessageDto;
  media?: MessageMediaDto;
  reactions: ReactionDto[];
  readReceipts: ReadReceiptDto[];
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedForUserAt?: string;
  deletedForUserId?: string;
}

export interface ParticipantDto {
  id: string;
  userId: string;
  isActive: boolean;
  isAdmin: boolean;
  joinedAt?: string;
  unreadCount?: number;
  notificationsEnabled: boolean;
  user: UserSummary;
}

export interface ConversationDto {
  id: string;
  type: ConversationType;
  name?: string;
  avatar?: string;
  messageCount: number;
  unreadCount?: number;
  lastMessageAt?: string;
  lastMessageId?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  participants: ParticipantDto[];
  createdBy: UserSummary;
}

export const sendMessageSchema = z.object({
  content: z.string(),
  type: z.nativeEnum(MessageType).optional(),
  replyToId: z.string().optional(),
  media: z
    .object({
      url: z.string(),
      publicId: z.string(),
      mimeType: z.string(),
      width: z.number().optional(),
      height: z.number().optional(),
      duration: z.number().optional(),
      bytes: z.number().optional(),
    })
    .optional(),
});

export type SendMessage = z.infer<typeof sendMessageSchema>;

export const createConversationSchema = z.object({
  type: z.nativeEnum(ConversationType),
  participantIds: z.array(z.string()),
  name: z.string().optional(),
  avatar: z.string().optional(),
});

export type CreateConversation = z.infer<typeof createConversationSchema>;

/** Client -> server events on the /chat namespace. */
export interface ChatClientToServerEvents {
  join_conversation: { conversationId: string };
  leave_conversation: { conversationId: string };
  send_message: { conversationId: string; message: SendMessage };
  typing_start: { conversationId: string };
  typing_stop: { conversationId: string };
  get_online_users: undefined;
  is_user_online: { userId: string };
  add_reaction: { messageId: string; emoji: string };
  mark_read: { conversationId: string; messageIds: string[] };
}

/** Server -> client events on the /chat namespace. */
export interface ChatServerToClientEvents {
  connected: { message: string; userId: string };
  joined_conversation: { conversationId: string };
  new_message: { conversationId: string; message: MessageDto };
  message_notification: {
    conversationId: string;
    message: MessageDto;
    unreadCount: number;
  };
  user_typing: {
    conversationId: string;
    userId: string;
    username: string;
    typing: boolean;
  };
  online_users: { onlineUsers: string[] };
  user_online_status: { userId: string; isOnline: boolean };
  reaction_added: { messageId: string; reaction: ReactionDto };
  reaction_removed: { messageId: string; userId: string; emoji: string };
  messages_read: { conversationId: string; userId: string; messageIds: string[] };
  error: { message: string };
}
