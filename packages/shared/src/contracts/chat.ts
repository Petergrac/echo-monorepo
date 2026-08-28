import { z } from 'zod';
import { ConversationType, MessageStatus, MessageType } from '../enums';
import { mediaMetaSchema } from '../upload';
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
 * the narrower `MediaResourceType` enum used by post/reply media. Populated server-side
 * only, from the verified Cloudinary resource — never from client input (see MEDIA-4).
 */
export const messageMediaDtoSchema = mediaMetaSchema
  .omit({ resourceType: true })
  .extend({ mimeType: z.string() });

export type MessageMediaDto = z.infer<typeof messageMediaDtoSchema>;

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
  clientMessageId?: string;
  createdAt: string;
  updatedAt: string;
  deletedForUserAt?: string;
  deletedForUserId?: string;
  /** Set when the sender deleted this message "for everyone" — content/media are
   * already stripped server-side; clients render a "This message was deleted"
   * placeholder rather than hiding the message outright (see MSG-DELETE-1). */
  deletedForEveryoneAt?: string;
}

/** Current edit target for the message composer — one shared shape (fixes FE-3). */
export type EditMessageState = { messageId: string; content: string } | null;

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
  lastMessage?: MessageDto;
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
  media: z.object({ publicId: z.string() }).optional(),
  /** Client-generated idempotency key — retries/reconnects safely dedupe on this. */
  clientMessageId: z.string().uuid(),
});

export type SendMessage = z.infer<typeof sendMessageSchema>;

/** Ack payload for the `send_message` socket.io callback (WS-5/WS-6). */
export type SendMessageAck =
  | { id: string; clientMessageId?: string; status: MessageStatus; createdAt: string }
  | { error: string };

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
  /** Acknowledged — the server persists then acks via the socket.io callback (see SendMessageAck). */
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
  reaction_added: { conversationId: string; messageId: string; reaction: ReactionDto };
  reaction_removed: {
    conversationId: string;
    messageId: string;
    userId: string;
    emoji: string;
  };
  messages_read: { conversationId: string; userId: string; messageIds: string[] };
  message_deleted: { conversationId: string; messageId: string };
  message_edited: { conversationId: string; message: MessageDto };
  error: { message: string };
}
