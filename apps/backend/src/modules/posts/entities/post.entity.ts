import {
  Entity,
  Column,
  ManyToOne,
  OneToMany,
  Index,
  JoinColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { CoreEntity } from '../../../common/entities/common.entity';
import { Like } from './post-like.entity';
import { Bookmark } from './bookmark.entity';
import { Reply } from './reply.entity';
import { Repost } from './repost.entity';
import { Media } from './media.entity';
import { PostHashtag } from './hashtag.entity';
import { Mention } from './mention.entity';
import { PostVisibility } from '@echo/shared';

export { PostVisibility };

@Entity()
@Index(['author', 'visibility', 'createdAt']) //* For feed queries
@Index(['createdAt']) //* For chronological sorting
@Index(['visibility']) //* For privacy filtering
@Index(['visibility', 'createdAt']) //* For public/discover feed
@Index(['createdAt', 'id']) //* For keyset pagination (Phase 5)
export class Post extends CoreEntity {
  @Column('text', { nullable: true })
  content: string;

  @Column({
    type: 'enum',
    enum: PostVisibility,
    default: PostVisibility.PUBLIC,
  })
  visibility: PostVisibility;

  @Column()
  authorId: string;

  @Column({ default: 0 })
  likeCount: number;

  @Column({ default: 0 })
  replyCount: number;

  @Column({ default: 0 })
  repostCount: number;

  @Column({ default: 0 })
  viewCount: number;

  @Column({ default: 0 })
  mediaCount: number;

  @Column({ default: false })
  isSensitive: boolean;

  /**
   * TODO ================ RELATIONS =======
   */
  //? onDelete lives on the owning ManyToOne side of each of these (CASCADE there).
  @OneToMany(() => Like, (like) => like.post)
  likes: Like[];

  @OneToMany(() => Bookmark, (bookmark) => bookmark.post)
  bookmarks: Bookmark[];

  @OneToMany(() => Reply, (reply) => reply.post)
  replies: Reply[];

  @OneToMany(() => Repost, (repost) => repost.originalPost)
  reposts: Repost[];

  @OneToMany(() => Media, (media) => media.post)
  media: Media[];

  @OneToMany(() => PostHashtag, (postHashtag) => postHashtag.post)
  postHashtags: PostHashtag[];

  @OneToMany(() => Mention, (mention) => mention.post)
  mentions: Mention[];

  @ManyToOne(() => User, (user) => user.posts, { onDelete: 'CASCADE' })
  @JoinColumn()
  author: User;

  //TODO ======> VIRTUAL FIELDS <==========
  hashtags?: string[];
}
