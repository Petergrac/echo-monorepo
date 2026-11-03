// Single source of truth for the audit trail contract (CLAUDE.md §2). The backend's
// common/enums/audit.enums.ts re-exports these rather than declaring its own copies, and
// the web's admin/audit viewer (Phase 8) imports the same enums/DTO used to write the rows.

export enum AuditAction {
  //* Authentication
  SIGNUP = 'SIGNUP',
  LOGIN = 'LOGIN',
  LOGOUT = 'LOGOUT',
  REFRESH_TOKEN_ROTATED = 'REFRESH_TOKEN_ROTATED',
  PASSWORD_RESET_REQUEST = 'PASSWORD_RESET_REQUEST',
  PASSWORD_RESET_COMPLETED = 'PASSWORD_RESET_COMPLETED',
  EMAIL_VERIFICATION_SENT = 'EMAIL_VERIFICATION_SENT',
  EMAIL_VERIFIED = 'EMAIL_VERIFIED',
  BANNED_LOGIN_ATTEMPT = 'BANNED_LOGIN_ATTEMPT',

  //! Security / Risk
  FAILED_LOGIN = 'FAILED_LOGIN',
  REUSED_REFRESH_TOKEN = 'REUSED_REFRESH_TOKEN',
  RATE_LIMITED = 'RATE_LIMITED',
  SUSPICIOUS_ACTIVITY = 'SUSPICIOUS_ACTIVITY',

  //* User
  USER_UPDATED = 'USER_UPDATED',
  USER_ROLE_UPDATED = 'USER_ROLE_UPDATED',
  USER_DELETED = 'USER_DELETED',
  PROFILE_VIEWED = 'PROFILE_VIEWED',

  //* Follows
  USER_FOLLOWED = 'USER_FOLLOWED',
  USER_UNFOLLOWED = 'USER_UNFOLLOWED',
  PROFILE_VIEWED_FOLLOWERS = 'PROFILE_VIEWED_FOLLOWERS',

  //* Content
  POST_CREATED = 'POST_CREATED',
  POST_VIEWED = 'POST_VIEWED',
  POST_UPDATED = 'POST_UPDATED',
  POST_DELETED = 'POST_DELETED',
  REPLY_CREATED = 'REPLY_CREATED',
  REPOST_CREATED = 'REPOST_CREATED',
  POST_UNLIKED = 'POST_UNLIKED',
  POST_LIKED = 'POST_LIKED',
  POST_BOOKMARKED = 'POST_BOOKMARKED',
  POST_UNBOOKMARKED = 'POST_UNBOOKMARKED',
  POST_REPOSTED = 'POST_REPOSTED',
  POST_UNREPOSTED = 'POST_UNREPOSTED',
  REPLY_DELETED = 'REPLY_DELETED',
  REPLY_UPDATED = 'REPLY_UPDATED',

  //* Admin actions
  USER_BANNED = 'USER_BANNED',
  USER_UNBANNED = 'USER_UNBANNED',
  POST_DELETED_BY_ADMIN = 'POST_DELETED_BY_ADMIN',
  POST_HIDDEN_BY_ADMIN = 'POST_HIDDEN_BY_ADMIN',
  POST_RESTORED_BY_ADMIN = 'POST_RESTORED_BY_ADMIN',
  POST_PURGED_BY_ADMIN = 'POST_PURGED_BY_ADMIN',

  //* Messaging (AuditTrailInterceptor-covered, Phase 7)
  CONVERSATION_CREATED = 'CONVERSATION_CREATED',
  CONVERSATION_UPDATED = 'CONVERSATION_UPDATED',
  CONVERSATION_LEFT = 'CONVERSATION_LEFT',
  PARTICIPANT_ADDED = 'PARTICIPANT_ADDED',
  MESSAGE_SENT = 'MESSAGE_SENT',
  MESSAGE_UPDATED = 'MESSAGE_UPDATED',
  MESSAGE_DELETED = 'MESSAGE_DELETED',
  MESSAGE_REACTION_ADDED = 'MESSAGE_REACTION_ADDED',
  CONVERSATION_READ = 'CONVERSATION_READ',

  //* Notification preferences (AuditTrailInterceptor-covered, Phase 7)
  NOTIFICATION_READ = 'NOTIFICATION_READ',
  NOTIFICATIONS_READ_ALL = 'NOTIFICATIONS_READ_ALL',
  NOTIFICATION_DELETED = 'NOTIFICATION_DELETED',
  NOTIFICATIONS_DELETED_ALL = 'NOTIFICATIONS_DELETED_ALL',
  NOTIFICATION_PREFERENCES_UPDATED = 'NOTIFICATION_PREFERENCES_UPDATED',
  NOTIFICATION_PREFERENCES_RESET = 'NOTIFICATION_PREFERENCES_RESET',
  USER_MUTED = 'USER_MUTED',
  KEYWORD_MUTED = 'KEYWORD_MUTED',

  //* Fallback for a route the static map hasn't been taught yet — should never show up in
  //* practice; if it does, the route map needs a new entry.
  UNKNOWN_ACTION = 'UNKNOWN_ACTION',
}

export enum AuditResource {
  AUTH = 'AUTH',
  USER = 'USER',
  POST = 'POST',
  REPLY = 'REPLY',
  REPOST = 'REPOST',
  ENGAGEMENT = 'ENGAGEMENT',
  CHAT = 'CHAT',
  NOTIFICATION = 'NOTIFICATION',
  ADMIN = 'ADMIN',
  HASHTAG = 'HASHTAG',
  MENTION = 'MENTION',
}

export enum RiskEvent {
  //! Risk signals recorded by guards and the audit trail
  ABUSE = 'ABUSE',
  ANOMALY = 'ANOMALY',
  BRUTE_FORCE = 'BRUTE_FORCE',
  TOKEN_REUSE = 'TOKEN_REUSE',
  RATE_LIMIT_TRIGGERED = 'RATE_LIMIT_TRIGGERED',
  POSSIBLE_COMPROMISE = 'POSSIBLE_COMPROMISE',
}

export enum ActorType {
  USER = 'USER',
  API_KEY = 'API_KEY',
  ANONYMOUS = 'ANONYMOUS',
  SYSTEM = 'SYSTEM',
}

export enum AuditSeverity {
  INFO = 'INFO',
  WARN = 'WARN',
  CRITICAL = 'CRITICAL',
}

export enum AuditOutcome {
  SUCCESS = 'SUCCESS',
  FAILURE = 'FAILURE',
}

/** Typed row for the admin audit-log viewer (Phase 8) — mirrors `AuditLog` entity columns. */
export interface AuditLogDto {
  id: string;
  createdAt: string;
  action: AuditAction;
  resource?: AuditResource;
  riskEvent?: RiskEvent;
  userId?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
  requestId?: string;
  actorType?: ActorType;
  httpMethod?: string;
  path?: string;
  resourceId?: string;
  statusCode?: number;
  success?: boolean;
  severity?: AuditSeverity;
  outcome?: AuditOutcome;
  durationMs?: number;
  errorCode?: string;
  errorMessage?: string;
  occurredAt?: string;
}
