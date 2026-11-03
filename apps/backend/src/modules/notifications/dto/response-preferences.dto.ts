import { Expose } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { NotificationPreferencesDto } from '@echo/shared';

export class NotificationPreferencesResponseDto implements NotificationPreferencesDto {
  @ApiProperty({ description: 'Preferences ID' })
  @Expose()
  id: string;

  @ApiProperty({ description: 'User ID' })
  @Expose()
  userId: string;

  //* In-app preferences — enforced at notification-creation time
  @ApiProperty({ description: 'Receive like notifications' })
  @Expose()
  likes: boolean;

  @ApiProperty({ description: 'Receive reply notifications' })
  @Expose()
  replies: boolean;

  @ApiProperty({ description: 'Receive repost notifications' })
  @Expose()
  reposts: boolean;

  @ApiProperty({ description: 'Receive follow notifications' })
  @Expose()
  follows: boolean;

  @ApiProperty({ description: 'Receive mention notifications' })
  @Expose()
  mentions: boolean;

  @ApiProperty({ description: 'Receive system notifications' })
  @Expose()
  system: boolean;

  //* Client feedback preferences
  @ApiProperty({ description: 'Enable notification sounds' })
  @Expose()
  soundEnabled: boolean;

  @ApiProperty({ description: 'Enable vibration' })
  @Expose()
  vibrationEnabled: boolean;

  //* Muting preferences
  @ApiProperty({ description: 'List of muted user IDs' })
  @Expose()
  mutedUsers: string[];

  @ApiProperty({ description: 'List of muted keywords' })
  @Expose()
  mutedKeywords: string[];
}
