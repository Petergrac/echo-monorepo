import { Expose, Type } from 'class-transformer';
import {
  IsString,
  IsOptional,
  IsNumber,
  IsArray,
  IsEnum,
  IsObject,
} from 'class-validator';
import { ConversationType } from '../../entities/conversation.entity';
import { ConversationDto } from '@echo/shared';
import { ParticipantDto } from './participants.dto';
import { UserDto } from './user-response.dto';
import { MessageResponseDto } from './message-response.dto';

export class ConversationResponseDto implements ConversationDto {
  @Expose()
  @IsString()
  id: string;

  @Expose()
  @IsEnum(ConversationType)
  type: ConversationType;

  @Expose()
  @IsOptional()
  @IsString()
  name?: string;

  @Expose()
  @IsOptional()
  @IsString()
  avatar?: string;

  @Expose()
  @IsNumber()
  messageCount: number;

  @Expose()
  @IsOptional()
  @IsNumber()
  unreadCount?: number;

  @Expose()
  @IsOptional()
  @IsString()
  lastMessageAt?: string;

  @Expose()
  @IsOptional()
  @IsString()
  lastMessageId?: string;

  @Expose()
  @IsOptional()
  @Type(() => MessageResponseDto)
  lastMessage?: MessageResponseDto;

  @Expose()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;

  @Expose()
  @IsString()
  createdAt: string;

  @Expose()
  @IsString()
  updatedAt: string;

  @Expose()
  @Type(() => ParticipantDto)
  @IsArray()
  participants: ParticipantDto[];

  @Expose()
  @Type(() => UserDto)
  createdBy: UserDto;
}
