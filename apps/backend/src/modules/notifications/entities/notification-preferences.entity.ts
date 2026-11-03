import { Entity, Column, OneToOne, JoinColumn } from 'typeorm';
import { CoreEntity } from '../../../common/entities/common.entity';
import { User } from '../../auth/entities/user.entity';

@Entity()
export class NotificationPreferences extends CoreEntity {
  @OneToOne(() => User, (user) => user.notificationPreferences, {
    onDelete: 'CASCADE',
  })
  @JoinColumn()
  user: User;

  @Column()
  userId: string;

  //* 1.In-app notifications — each one is read by checkTypePreference() when a
  //*   notification is created (MESSAGE has no flag: it always lands in the bell,
  //*   and chat has its own sound/toast handling).
  @Column({ default: true })
  likes: boolean;

  @Column({ default: true })
  replies: boolean;

  @Column({ default: true })
  reposts: boolean;

  @Column({ default: true })
  follows: boolean;

  @Column({ default: true })
  mentions: boolean;

  @Column({ default: true })
  system: boolean;

  //* 2.Client feedback — pushed to the socket on connect (`sound_settings`) and
  //*   applied by the browser; never read server-side.
  @Column({ default: true })
  soundEnabled: boolean;

  @Column({ default: true })
  vibrationEnabled: boolean;

  //* 3.Muting — enforced in filterAllowedRecipients/isNotificationAllowed at
  //*   notification-creation time; `mutedUsers` also dims those authors' posts.
  @Column({ type: 'jsonb', default: () => "'[]'" })
  mutedUsers: string[]; //* Array of user IDs

  @Column({ type: 'jsonb', default: () => "'[]'" })
  mutedKeywords: string[]; //* Array of keywords to mute
}
