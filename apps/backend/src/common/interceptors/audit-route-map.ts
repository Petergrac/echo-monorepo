import { AuditAction, AuditResource } from '../enums/audit.enums';
import type { AuditOutcomeContext } from '../decorators/audit.decorator';

type ActionOrResolver =
  AuditAction | ((ctx: AuditOutcomeContext) => AuditAction | undefined);

export interface RouteAuditEntry {
  resource: AuditResource;
  action: ActionOrResolver;
}

/** Reads a `{ status: '...' }` discriminant off a toggle endpoint's response body —
 * toggleLike/toggleBookmark/createRepost/toggleFollow all already return one. */
function fromResponseStatus(
  map: Record<string, AuditAction>,
): (ctx: AuditOutcomeContext) => AuditAction | undefined {
  return (ctx) => {
    const status = (ctx.response as { status?: string } | undefined)?.status;
    return status ? map[status] : undefined;
  };
}

/** Generic method+normalized-route-pattern → { resource, action } map, built from the
 * full controller route surface (see Phase 7 research). Keys are `METHOD path` with
 * the `/v1` version prefix stripped and no leading/trailing slashes — see
 * normalizeRouteKey() in audit-trail.interceptor.ts. Only mutating verbs are looked
 * up here; GET routes are never audited by the interceptor (view-tracking audit, where
 * it still exists, stays as manual calls — see CLAUDE.md Phase 7 notes). */
export const AUDIT_ROUTE_MAP: Record<string, RouteAuditEntry> = {
  //* Posts
  'POST posts': {
    resource: AuditResource.POST,
    action: AuditAction.POST_CREATED,
  },
  'PATCH posts/:id': {
    resource: AuditResource.POST,
    action: AuditAction.POST_UPDATED,
  },
  'PATCH posts/:id/media/:mediaId': {
    resource: AuditResource.POST,
    action: AuditAction.POST_UPDATED,
  },
  'DELETE posts/:id': {
    resource: AuditResource.POST,
    action: AuditAction.POST_DELETED,
  },

  //* Engagement
  'POST engagement/posts/:id/like': {
    resource: AuditResource.ENGAGEMENT,
    action: fromResponseStatus({
      LIKED: AuditAction.POST_LIKED,
      UNLIKED: AuditAction.POST_UNLIKED,
    }),
  },
  'POST engagement/posts/:id/bookmark': {
    resource: AuditResource.ENGAGEMENT,
    action: fromResponseStatus({
      BOOKMARKED: AuditAction.POST_BOOKMARKED,
      UNBOOKMARKED: AuditAction.POST_UNBOOKMARKED,
    }),
  },
  'POST engagement/posts/:id/reply': {
    resource: AuditResource.REPLY,
    action: AuditAction.REPLY_CREATED,
  },
  'PATCH engagement/posts/:id/:replyId': {
    resource: AuditResource.REPLY,
    action: AuditAction.REPLY_UPDATED,
  },
  'DELETE engagement/replies/:id': {
    resource: AuditResource.REPLY,
    action: AuditAction.REPLY_DELETED,
  },
  'POST engagement/posts/:id/repost': {
    resource: AuditResource.REPOST,
    action: fromResponseStatus({
      REPOSTED: AuditAction.POST_REPOSTED,
      UNREPOSTED: AuditAction.POST_UNREPOSTED,
    }),
  },

  //* Follow
  'POST users/:username/follow': {
    resource: AuditResource.USER,
    action: fromResponseStatus({
      FOLLOWED: AuditAction.USER_FOLLOWED,
      UNFOLLOWED: AuditAction.USER_UNFOLLOWED,
    }),
  },

  //* Users
  'PATCH users/me': {
    resource: AuditResource.USER,
    action: AuditAction.USER_UPDATED,
  },
  'DELETE users/me': {
    resource: AuditResource.USER,
    action: AuditAction.USER_DELETED,
  },

  //* Chat
  'POST chat/conversations': {
    resource: AuditResource.CHAT,
    action: AuditAction.CONVERSATION_CREATED,
  },
  'PATCH chat/conversations/:id': {
    resource: AuditResource.CHAT,
    action: AuditAction.CONVERSATION_UPDATED,
  },
  'POST chat/conversations/:id/messages': {
    resource: AuditResource.CHAT,
    action: AuditAction.MESSAGE_SENT,
  },
  'POST chat/conversations/:id/participants': {
    resource: AuditResource.CHAT,
    action: AuditAction.PARTICIPANT_ADDED,
  },
  'DELETE chat/conversations/:id/leave': {
    resource: AuditResource.CHAT,
    action: AuditAction.CONVERSATION_LEFT,
  },
  'PATCH chat/messages/:id': {
    resource: AuditResource.CHAT,
    action: AuditAction.MESSAGE_UPDATED,
  },
  'DELETE chat/messages/:id': {
    resource: AuditResource.CHAT,
    action: AuditAction.MESSAGE_DELETED,
  },
  'POST chat/messages/:id/reactions': {
    resource: AuditResource.CHAT,
    action: AuditAction.MESSAGE_REACTION_ADDED,
  },
  'POST chat/conversations/:id/read': {
    resource: AuditResource.CHAT,
    action: AuditAction.CONVERSATION_READ,
  },

  //* Notifications
  'PATCH notifications/:id/read': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATION_READ,
  },
  'PATCH notifications/read-all': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATIONS_READ_ALL,
  },
  'DELETE notifications/:id': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATION_DELETED,
  },
  'DELETE notifications/delete/delete-all': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATIONS_DELETED_ALL,
  },
  'PATCH notifications/preferences': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATION_PREFERENCES_UPDATED,
  },
  'POST notifications/preferences/mute-user': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.USER_MUTED,
  },
  'POST notifications/preferences/mute-keyword': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.KEYWORD_MUTED,
  },
  'DELETE notifications/preferences/reset': {
    resource: AuditResource.NOTIFICATION,
    action: AuditAction.NOTIFICATION_PREFERENCES_RESET,
  },

  //* Auth — LOGIN/refresh use `@Audit()` resolvers on the controller (see
  //* auth.controller.ts) since the outcome hinges on the thrown exception's message,
  //* not just its status code (REUSED_REFRESH_TOKEN and SUSPICIOUS_ACTIVITY both throw
  //* a 403). Everything else here is unambiguous.
  'POST auth/signup': {
    resource: AuditResource.AUTH,
    action: AuditAction.SIGNUP,
  },
  'POST auth/logout': {
    resource: AuditResource.AUTH,
    action: AuditAction.LOGOUT,
  },
  'POST auth/logout-all': {
    resource: AuditResource.AUTH,
    action: AuditAction.LOGOUT,
  },
  'POST auth/request-password-reset': {
    resource: AuditResource.AUTH,
    action: AuditAction.PASSWORD_RESET_REQUEST,
  },
  'POST auth/reset-password': {
    resource: AuditResource.AUTH,
    action: AuditAction.PASSWORD_RESET_COMPLETED,
  },

  //* Admin
  'POST admin/users/:id/ban': {
    resource: AuditResource.ADMIN,
    action: AuditAction.USER_BANNED,
  },
  'POST admin/users/:id/unban': {
    resource: AuditResource.ADMIN,
    action: AuditAction.USER_UNBANNED,
  },
  'PATCH admin/users/:id/role': {
    resource: AuditResource.ADMIN,
    action: AuditAction.USER_ROLE_UPDATED,
  },
  'DELETE admin/posts/:id': {
    resource: AuditResource.ADMIN,
    action: AuditAction.POST_HIDDEN_BY_ADMIN,
  },
  'DELETE admin/posts/:id/purge': {
    resource: AuditResource.ADMIN,
    action: AuditAction.POST_PURGED_BY_ADMIN,
  },
  'POST admin/posts/:id/restore': {
    resource: AuditResource.ADMIN,
    action: AuditAction.POST_RESTORED_BY_ADMIN,
  },
};
