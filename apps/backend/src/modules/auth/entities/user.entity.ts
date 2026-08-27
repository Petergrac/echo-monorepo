import { Column, Entity, OneToMany, OneToOne } from 'typeorm';
import { CoreEntity } from '../../../common/entities/common.entity';
import { EmailToken } from './email-token.entity';
import { RefreshToken } from './refresh-token.entity';
import { Follow } from '../../users/follow/entities/follow.entity';
import { Post } from '../../posts/entities/post.entity';
import { Like } from '../../posts/entities/post-like.entity';
import { Bookmark } from '../../posts/entities/bookmark.entity';
import { Reply } from '../../posts/entities/reply.entity';
import { Repost } from '../../posts/entities/repost.entity';
import { Mention } from '../../posts/entities/mention.entity';
import { NotificationPreferences } from '../../notifications/entities/notification-preferences.entity';
import { UserRole } from '@echo/shared';

export { UserRole };

@Entity('users')
export class User extends CoreEntity {
  @Column({ unique: true })
  email: string;

  @Column({ unique: true, length: 100 })
  username: string;

  @Column()
  firstName: string;

  @Column({ nullable: true })
  avatar: string;

  @Column({ nullable: true })
  avatarPublicId: string;

  @Column()
  lastName: string;

  @Column({ nullable: true })
  bio?: string;

  @Column({ nullable: true })
  website?: string;

  @Column({ nullable: true })
  location?: string;

  @Column({ nullable: true })
  resourceType: string;

  @Column({ select: false })
  passwordHash: string;

  @Column({ default: false })
  emailVerified: boolean;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.USER })
  role: UserRole;

  @Column({ default: false })
  isModerator: boolean;

  @Column({ default: false })
  isBanned: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  bannedAt: Date;

  @Column({ nullable: true })
  banReason: string;

  /**
   * Admin-set flags/notes; no fixed shape is in use yet.
   * `Record<string, any>` (not `unknown`) is deliberate: TypeORM's QueryDeepPartialEntity
   * can't structurally match an index-signature `unknown` value through manager.update()/save()
   * on entities several relations deep (e.g. Reply -> post -> likes -> user).
   */
  @Column({ type: 'jsonb', default: {} })
  adminMetadata: Record<string, any>;

  /**
   * TODO ================ RELATIONS =======
   */
  @OneToOne(() => NotificationPreferences, (preference) => preference.user, {
    cascade: true,
    eager: true,
  })
  notificationPreferences: NotificationPreferences;

  @OneToMany(() => RefreshToken, (t) => t.user, {
    cascade: ['soft-remove', 'recover'],
  })
  refreshTokens: RefreshToken[];

  @OneToMany(() => EmailToken, (e) => e.user, {
    cascade: ['soft-remove', 'recover'],
  })
  emailTokens: EmailToken[];

  @OneToMany(() => Follow, (follow) => follow.follower)
  followers: Follow[];

  @OneToMany(() => Follow, (follow) => follow.following)
  following: Follow[];

  @OneToMany(() => Post, (post) => post.author)
  posts: Post[];

  @OneToMany(() => Like, (like) => like.user)
  likes: Like[];

  @OneToMany(() => Bookmark, (bookmark) => bookmark.user)
  bookmarks: Bookmark[];

  @OneToMany(() => Reply, (reply) => reply.author)
  replies: Reply[];

  @OneToMany(() => Repost, (repost) => repost.user)
  reposts: Repost[];

  @OneToMany(() => Mention, (mention) => mention.mentionedUser)
  mentions: Mention[];

  //todo ======> virtual fields
  followersCount: number;
  followingCount: number;
  postCount: number;
  isFollowing: boolean;
}
