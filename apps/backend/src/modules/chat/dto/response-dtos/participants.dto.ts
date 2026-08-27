import { Expose, Type } from 'class-transformer';
import { IsString, IsBoolean, IsNumber, IsOptional } from 'class-validator';
import { UserDto } from './user-response.dto';
import { ParticipantDto as ParticipantContract } from '@echo/shared';

export class ParticipantDto implements ParticipantContract {
  @Expose()
  @IsString()
  id: string;

  @Expose()
  @IsString()
  userId: string;

  @Expose()
  @IsBoolean()
  isActive: boolean;

  @Expose()
  @IsBoolean()
  isAdmin: boolean;

  @Expose()
  @IsOptional()
  @IsString()
  joinedAt?: string;

  @Expose()
  @IsOptional()
  @IsNumber()
  unreadCount?: number;

  @Expose()
  @IsBoolean()
  notificationsEnabled: boolean;

  @Expose()
  @Type(() => UserDto)
  user: UserDto;
}
