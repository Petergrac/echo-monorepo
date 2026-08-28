import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/entities/common.entity';
import { Post } from './post.entity';
import { User } from '../../auth/entities/user.entity';

@Entity()
@Index(['post', 'user'], { unique: true }) //* Prevent duplicate likes
@Index(['post', 'createdAt']) //* For a post's likes list (getPostLikes)
@Index(['user', 'createdAt']) //* For a user's liked-posts list (getUserLikedPosts)
export class Like extends CoreEntity {
  @Column()
  userId: string;

  @Column()
  postId: string;

  /**
   * TODO ================ RELATIONS =======
   */
  @ManyToOne(() => User, (user) => user.likes, { onDelete: 'CASCADE' })
  user: User;

  @ManyToOne(() => Post, (post) => post.likes, { onDelete: 'CASCADE' })
  post: Post;
}
