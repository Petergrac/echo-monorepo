import {
  IsEnum,
  IsString,
  IsOptional,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MessageType } from '../entities/message.entity';

/**
 * Only the publicId a direct-to-Cloudinary upload produced is accepted from the client —
 * url/width/height/mimeType/etc are never trusted from the request (MEDIA-4). The server
 * looks the asset up by publicId via CloudinaryService.getResource and builds the stored
 * MessageMediaDto entirely from that verified result.
 */
export class MediaPublicIdDto {
  @ApiProperty({
    description:
      'The publicId returned by POST /uploads/sign after a direct upload',
  })
  @IsString()
  publicId: string;
}

export class SendMessageDto {
  @ApiProperty({
    description: 'Message content (max 5000 characters)',
    example: 'Hello, how are you?',
    maxLength: 5000,
  })
  @IsString()
  @MaxLength(5000)
  content: string;

  @ApiPropertyOptional({
    description: 'Message type',
    enum: MessageType,
    default: MessageType.TEXT,
    example: MessageType.TEXT,
  })
  @IsEnum(MessageType)
  @IsOptional()
  type?: MessageType;

  @ApiPropertyOptional({
    description: 'ID of message to reply to',
    example: '123e4567-e89b-12d3-a456-426614174001',
  })
  @IsString()
  @IsOptional()
  replyToId?: string;

  @ApiPropertyOptional({
    description:
      'Media attachment — publicId obtained from a direct-to-Cloudinary upload via POST /uploads/sign',
    type: MediaPublicIdDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MediaPublicIdDto)
  media?: MediaPublicIdDto;

  @ApiPropertyOptional({
    description:
      'Client-generated idempotency key (uuid) — a retried send with the same key never creates a duplicate message. Required on the socket path; optional on the HTTP fallback.',
  })
  @IsString()
  @IsOptional()
  clientMessageId?: string;
}
