import { Expose, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  NotificationActorDto as NotificationActorContract,
  NotificationDto,
  NotificationType,
} from '@echo/shared';

export class NotificationActorDto implements NotificationActorContract {
  @ApiProperty({ description: 'User ID' })
  @Expose()
  id: string;

  @ApiProperty({ description: 'Username' })
  @Expose()
  username: string;

  @ApiProperty({ description: 'Display name' })
  @Expose()
  firstName: string;

  @ApiProperty({ description: 'Profile picture' })
  @Expose()
  avatar: string;
}

export class NotificationResponseDto implements NotificationDto {
  @ApiProperty({ description: 'Notification ID' })
  @Expose()
  id: string;

  @ApiProperty({ description: 'When notification was created' })
  @Expose()
  createdAt: string;

  @ApiProperty({ enum: NotificationType })
  @Expose()
  type: NotificationType;

  @ApiProperty({ type: NotificationActorDto })
  @Type(() => NotificationActorDto)
  @Expose()
  actor: NotificationActorDto;

  @ApiPropertyOptional({ description: 'Post ID (click to view)' })
  @Expose()
  postId?: string;

  @ApiPropertyOptional({ description: 'Reply ID (click to view)' })
  @Expose()
  replyId?: string;

  @ApiPropertyOptional({ description: 'Conversation ID (click to view)' })
  @Expose()
  conversationId?: string;

  @ApiPropertyOptional({ description: 'Message ID' })
  @Expose()
  messageId?: string;

  @ApiProperty({ description: 'Has the user read this notification' })
  @Expose()
  read: boolean;
}
