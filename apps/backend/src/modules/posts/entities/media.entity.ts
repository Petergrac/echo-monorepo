import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Post } from './post.entity';
import { Reply } from './reply.entity';
import { CoreEntity } from '../../../common/entities/common.entity';
import { MediaResourceType } from '@echo/shared';

export { MediaResourceType };

@Entity()
@Index(['postId'])
@Index(['replyId'])
export class Media extends CoreEntity {
  @Column()
  publicId: string;

  @Column()
  mediaUrl: string;

  // Stored as the raw string Cloudinary's `resource_type` returns (currently broader than
  // MediaResourceType — e.g. 'raw'/'auto'). Narrowing this to a real MediaResourceType
  // column, verified server-side against Cloudinary, is Phase 3 (media uploads) work.
  @Column()
  resourceType: string;

  @Column({ type: 'int', nullable: true })
  width: number | null;

  @Column({ type: 'int', nullable: true })
  height: number | null;

  @Column({ type: 'int', nullable: true })
  durationMs: number | null;

  @Column({ type: 'int', nullable: true })
  bytes: number | null;

  @Column({ type: 'varchar', nullable: true })
  format: string | null;

  @Column({ nullable: true })
  postId: string;

  @Column({ nullable: true })
  replyId: string;

  /**
   * TODO ================ RELATIONS =======
   */
  @ManyToOne(() => Post, (post) => post.media, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn()
  post: Post;

  @ManyToOne(() => Reply, (reply) => reply.media, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn()
  reply: Reply;
}
