import { Entity, Column, ManyToOne, OneToMany, Index } from 'typeorm';
import { CoreEntity } from '../../../common/entities/common.entity';
import { Conversation } from './conversation.entity';
import { User } from '../../auth/entities/user.entity';
import { MessageReadReceipt } from './message-read-receipt.entity';
import { MessageReaction } from './message-reaction.entity';
import { MessageMediaDto, MessageStatus, MessageType } from '@echo/shared';

export { MessageType, MessageStatus };

export interface MessageEditHistoryEntry {
  previousContent: string;
  editedAt: Date;
}

export interface MessageMetadata {
  editedAt?: Date;
  editHistory?: MessageEditHistoryEntry[];
}

@Entity()
@Index(['conversation', 'createdAt']) //? For message history
@Index(['conversation', 'createdAt', 'id']) //? For keyset pagination (Phase 5)
@Index(['sender', 'createdAt']) //? For user's sent messages
@Index(['conversation', 'status']) //? For status tracking
@Index(['senderId', 'clientMessageId'], {
  unique: true,
  where: '"client_message_id" IS NOT NULL',
}) //? Idempotency: a retried send with the same client key never inserts twice
export class Message extends CoreEntity {
  @Column('text')
  content: string;

  @Column({
    type: 'enum',
    enum: MessageType,
    default: MessageType.TEXT,
  })
  type: MessageType;

  @Column({
    type: 'enum',
    enum: MessageStatus,
    default: MessageStatus.SENT,
  })
  status: MessageStatus;

  @ManyToOne(() => Conversation, (conversation) => conversation.messages, {
    onDelete: 'CASCADE',
  })
  conversation: Conversation;

  @Column()
  conversationId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  sender: User;

  @Column()
  senderId: string;

  //? Client-generated idempotency key (see the unique index above)
  @Column({ type: 'varchar', nullable: true })
  clientMessageId: string | null;

  //? Reply functionality
  @ManyToOne(() => Message, { nullable: true, onDelete: 'SET NULL' })
  replyTo: Message;

  @Column({ nullable: true })
  replyToId: string;

  //? Media attachments
  @Column({ type: 'jsonb', nullable: true })
  media: MessageMediaDto | null;

  //? Relations
  @OneToMany(() => MessageReadReceipt, (receipt) => receipt.message)
  readReceipts: MessageReadReceipt[];

  @OneToMany(() => MessageReaction, (reaction) => reaction.message)
  reactions: MessageReaction[];

  //? Additional metadata
  @Column({ type: 'jsonb', default: {} })
  metadata: MessageMetadata;

  //? Soft delete for message deletion (delete for me only)
  @Column({ type: 'timestamptz', nullable: true })
  deletedForUserAt: Date;

  @Column({ nullable: true })
  deletedForUserId: string;

  //? "Delete for everyone" — a tombstone, not TypeORM's own @DeleteDateColumn
  //? (`deletedAt` on CoreEntity): that column makes a row invisible to every
  //? future query by default, but a WhatsApp-style delete keeps the message in
  //? place in the timeline with its content/media stripped, so every
  //? participant sees "This message was deleted" instead of a jarring gap.
  @Column({ type: 'timestamptz', nullable: true })
  deletedForEveryoneAt: Date | null;
}
