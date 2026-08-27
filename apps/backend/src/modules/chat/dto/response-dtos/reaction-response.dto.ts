import { Expose } from 'class-transformer';
import { IsString, IsOptional } from 'class-validator';
import { ReactionDto } from '@echo/shared';

export class ReactionResponseDto implements ReactionDto {
  @Expose()
  @IsString()
  id: string;

  @Expose()
  @IsString()
  messageId: string;

  @Expose()
  @IsString()
  emoji: string;

  @Expose()
  @IsString()
  userId: string;

  @Expose()
  reactedAt: string;

  @Expose()
  @IsOptional()
  createdAt?: Date;

  @Expose()
  @IsOptional()
  updatedAt?: Date;
}
