import { NotificationType } from '../../modules/notifications/entities/notification.entity';

/**
 * Postgres unique indexes never collide on NULL, so a unique constraint directly on
 * the nullable postId/replyId/messageId columns silently fails to dedupe rows where
 * those are null (most rows). This builds a single non-null column instead, unique
 * per (type, recipient, actor, post, reply, message).
 */
export function buildNotificationDedupeKey(input: {
  type: NotificationType;
  recipientId: string;
  actorId: string;
  postId?: string | null;
  replyId?: string | null;
  messageId?: string | null;
}): string {
  return [
    input.type,
    input.recipientId,
    input.actorId,
    input.postId ?? '-',
    input.replyId ?? '-',
    input.messageId ?? '-',
  ].join(':');
}
