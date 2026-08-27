import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Post } from './post.entity';
import { Reply } from './reply.entity';
import { CoreEntity } from '../../../common/entities/common.entity';
import { EditSpec, MediaResourceType } from '@echo/shared';

export { MediaResourceType };

@Entity()
@Index(['postId'])
@Index(['replyId'])
export class Media extends CoreEntity {
  @Column()
  publicId: string;

  @Column()
  mediaUrl: string;

  // Narrowed from Cloudinary's raw resource_type/format by CloudinaryService.getResource
  // at verification time (image|video|gif) — never trusted from the client.
  @Column({ type: 'enum', enum: MediaResourceType })
  resourceType: MediaResourceType;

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

  // A validated, allow-listed non-destructive edit (crop/angle/brightness/contrast/filter).
  // The original asset at `publicId` is never mutated — this is applied at delivery time by
  // buildMediaDeliveryUrl (common/cloudinary/media-url.util.ts).
  @Column({ type: 'jsonb', nullable: true })
  editSpec: EditSpec | null;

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
