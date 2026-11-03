import type {
  ConversationDto,
  MessageDto,
  MessageMediaDto,
  PageMeta,
  ParticipantDto,
  ReactionDto,
  ReadReceiptDto,
  UserSummary,
} from "@echo/shared";

// Wire-shape aliases onto the shared contract — kept under their existing local names so
// the rest of the app doesn't need a rename sweep.
export type ApiUser = UserSummary;
export type ApiParticipant = ParticipantDto;
export type ApiConversation = ConversationDto;
export type ApiReaction = ReactionDto;
export type ApiReadReceipt = ReadReceiptDto;
export type ApiMessage = MessageDto;
export type MediaInfo = MessageMediaDto;

// UI-only view types: `mapper.ts` maps the wire types above onto these, layering in
// client-only state (isSending/isError/isOnline) the backend never sends.
export interface ChatMessage {
  /** Server-assigned id — null while the message is only optimistic. Never put a
   *  client-generated value here; server actions must be disabled instead. */
  id: string | null;
  content: string;
  type: ChatType;
  status: "sent" | "delivered" | "read" | "failed";
  sender: {
    id: string;
    username: string;
    avatar?: string;
  };
  conversationId: string;
  createdAt: string;
  updatedAt?: string;
  replyTo: ChatMessage | null;
  reactions: MessageReaction[];
  media?: MediaInfo;
  readBy: string[];
  isSending?: boolean;
  isError?: boolean;
  /** Idempotency key generated on send — used to reconcile the optimistic message with the server echo. */
  clientMessageId?: string;
  /** Client-only: live upload percent (0-100) while a media message is still `isSending`. */
  uploadProgress?: number;
  /** Set once the sender deletes this message "for everyone" — render a
   * "This message was deleted" placeholder instead of the real content/media. */
  deletedForEveryoneAt?: string;
}

export interface MessageReaction {
  id: string;
  emoji: string;
  userId: string;
  reactedAt: string;
}

// A gif is an IMAGE message whose media.resourceType is GIF, not its own message type —
// "system" added for MessageType.SYSTEM, which this union was missing entirely.
export type ChatType = "text" | "image" | "video" | "audio" | "file" | "system";

export interface ConversationParticipant {
  id: string;
  userId: string;
  isActive: boolean;
  isAdmin: boolean;
  joinedAt?: string;
  unreadCount?: number;
  notificationEnabled: boolean;
  user: ApiUser;
  isOnline: boolean;
}

/** Cached response shape for `GET /chat/conversations` (one entry per page/limit). */
export interface ConversationsPage {
  conversations: Conversation[];
  pagination: PageMeta;
}

export interface Conversation {
  id: string;
  type: "direct" | "group";
  name?: string;
  avatar?: string;
  lastMessage?: ChatMessage;
  lastMessageAt: string;
  unreadCount: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  isOnline: boolean;
  participants: ConversationParticipant[];
}
