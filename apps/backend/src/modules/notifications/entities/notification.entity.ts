import { Entity, Column, ManyToOne, Index } from 'typeorm';
import { CoreEntity } from '../../../common/entities/common.entity';
import { User } from '../../auth/entities/user.entity';
import { Post } from '../../posts/entities/post.entity';
import { Reply } from '../../posts/entities/reply.entity';
import { Conversation } from '../../chat/entities/conversation.entity';
import { Message } from '../../chat/entities/message.entity';
import { NotificationType } from '@echo/shared';

export { NotificationType };

export interface NotificationMetadata {
  content?: string;
}

@Entity()
@Index(['recipient', 'read', 'createdAt'])
@Index(['recipient', 'type', 'createdAt'])
@Index(['recipient', 'createdAt']) //? For getUserNotifications' plain, unfiltered list
@Index(['conversationId']) //? For markConversationNotificationsAsRead's filter
export class Notification extends CoreEntity {
  /** Non-null idempotency key — see common/utils/notification-dedupe-key.ts for why
   * this exists instead of a unique constraint on the nullable FK columns. */
  @Column({ unique: true })
  dedupeKey: string;

  @Column({
    type: 'enum',
    enum: NotificationType,
  })
  type: NotificationType;

  @Column()
  recipientId: string;

  @Column()
  actorId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  recipient: User;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  actor: User;

  @ManyToOne(() => Post, { onDelete: 'CASCADE', nullable: true })
  post: Post;

  @Column({ nullable: true })
  postId: string;

  @ManyToOne(() => Reply, { onDelete: 'CASCADE', nullable: true })
  reply: Reply;

  @Column({ nullable: true })
  replyId: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE', nullable: true })
  conversation: Conversation;

  @Column({ nullable: true })
  conversationId: string;

  @ManyToOne(() => Message, { onDelete: 'CASCADE', nullable: true })
  message: Message;

  @Column({ nullable: true })
  messageId: string;

  @Column({ default: false })
  read: boolean;

  @Column({ type: 'jsonb', nullable: true })
  metadata: NotificationMetadata;

  shouldSendRealTime(): boolean {
    return this.type !== NotificationType.SYSTEM;
  }
}
