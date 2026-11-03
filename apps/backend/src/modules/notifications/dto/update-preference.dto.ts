import { IsBoolean, IsOptional, IsString, IsArray } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * * Only fields the system actually honours are accepted here. Email, push and
 * delivery-timing preferences were removed on 2026-11-03 (no code path ever read
 * them); sending one now fails the global `forbidNonWhitelisted` validation instead
 * of being silently stored and ignored, which is what used to happen.
 */
export class UpdatePreferencesDto {
  @ApiPropertyOptional({
    description: 'Enable/disable like notifications',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  likes?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable reply notifications',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  replies?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable repost notifications',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  reposts?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable follow notifications',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  follows?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable mention notifications',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  mentions?: boolean;

  @ApiPropertyOptional({
    description:
      'Enable/disable system notifications (also gates the "a followed author posted" fan-out)',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  system?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable notification sounds',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  soundEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Enable/disable notification vibration',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  vibrationEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'List of muted user IDs or usernames',
    type: [String],
    example: ['john_doe', 'jane_doe'],
  })
  @IsArray()
  @IsOptional()
  mutedUsers?: string[];

  @ApiPropertyOptional({
    description: 'List of muted keywords',
    type: [String],
    example: ['spam', 'promotion'],
  })
  @IsArray()
  @IsOptional()
  mutedKeywords?: string[];
}

export class MuteUserDto {
  @ApiProperty({
    description: 'User ID to mute/unmute',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsString()
  userId: string;

  @ApiProperty({
    description: 'True to mute, false to unmute',
    example: true,
  })
  @IsBoolean()
  mute: boolean;
}

export class MuteKeywordDto {
  @ApiProperty({
    description: 'Keyword to mute/unmute',
    example: 'spam',
  })
  @IsString()
  keyword: string;

  @ApiProperty({
    description: 'True to mute, false to unmute',
    example: true,
  })
  @IsBoolean()
  mute: boolean;
}
