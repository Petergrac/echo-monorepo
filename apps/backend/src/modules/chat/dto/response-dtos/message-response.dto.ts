import { Expose, Type } from 'class-transformer';
import {
  IsString,
  IsOptional,
  IsEnum,
  IsArray,
  IsObject,
} from 'class-validator';
import { UserDto } from './user-response.dto';
import { MessageStatus, MessageType } from '../../entities/message.entity';
import {
  MessageDto,
  ReactionDto as ReactionContract,
  ReadReceiptDto as ReadReceiptContract,
} from '@echo/shared';

class MediaInfo {
  @Expose()
  url: string;
  @Expose()
  publicId: string;
  @Expose()
  mimeType: string;
  @Expose()
  width: number;
  @Expose()
  height: number;
  @Expose()
  duration: number;
  @Expose()
  bytes: number;
  @Expose()
  format: string;
}

export class ReactionDto implements ReactionContract {
  @Expose()
  @IsString()
  id: string;

  @Expose()
  @IsString()
  emoji: string;

  @Expose()
  @IsString()
  userId: string;

  @Expose()
  @IsString()
  reactedAt: string;
}

export class ReadReceiptDto implements ReadReceiptContract {
  @Expose()
  @IsString()
  userId: string;

  @Expose()
  @IsString()
  readAt: string;
}

export class MessageResponseDto implements MessageDto {
  @Expose()
  @IsString()
  id: string;

  @Expose()
  @IsString()
  content: string;

  @Expose()
  @IsEnum(MessageType)
  type: MessageType;

  @Expose()
  @IsEnum(MessageStatus)
  status: MessageStatus;

  @Expose()
  @IsString()
  conversationId: string;

  @Expose()
  @Type(() => UserDto)
  sender: UserDto;

  @Expose()
  @Type(() => MessageResponseDto)
  @IsOptional()
  replyTo: MessageResponseDto;

  @Expose()
  @IsOptional()
  @IsObject()
  media?: MediaInfo;

  @Expose()
  @Type(() => ReactionDto)
  @IsArray()
  reactions: ReactionDto[];

  @Expose()
  @Type(() => ReadReceiptDto)
  @IsArray()
  readReceipts: ReadReceiptDto[];

  @Expose()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;

  @Expose()
  @IsOptional()
  @IsString()
  clientMessageId?: string;

  @Expose()
  @IsString()
  createdAt: string;

  @Expose()
  @IsString()
  updatedAt: string;

  @Expose()
  @IsOptional()
  @IsString()
  deletedForUserAt?: string;

  @Expose()
  @IsOptional()
  @IsString()
  deletedForUserId?: string;

  @Expose()
  @IsOptional()
  @IsString()
  deletedForEveryoneAt?: string;
}
