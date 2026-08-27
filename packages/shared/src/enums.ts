export enum PostVisibility {
  PUBLIC = 'public',
  FOLLOWERS = 'followers',
  PRIVATE = 'private',
}

export enum MediaResourceType {
  IMAGE = 'image',
  VIDEO = 'video',
  GIF = 'gif',
}

export enum MessageType {
  TEXT = 'text',
  IMAGE = 'image',
  VIDEO = 'video',
  AUDIO = 'audio',
  FILE = 'file',
  SYSTEM = 'system',
}

export enum MessageStatus {
  SENT = 'sent',
  DELIVERED = 'delivered',
  READ = 'read',
  FAILED = 'failed',
}

export enum ConversationType {
  DIRECT = 'direct',
  GROUP = 'group',
}

export enum NotificationType {
  LIKE = 'LIKE',
  REPLY = 'REPLY',
  REPOST = 'REPOST',
  FOLLOW = 'FOLLOW',
  MENTION = 'MENTION',
  MESSAGE = 'MESSAGE',
  SYSTEM = 'SYSTEM',
}

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
}
