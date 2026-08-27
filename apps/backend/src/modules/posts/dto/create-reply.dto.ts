import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { MediaPublicIdDto } from './create-post.dto';

export class CreateReplyDto {
  @ApiPropertyOptional({
    description: 'Reply content (max 280 characters)',
    example: 'Great post! I completely agree.',
    maxLength: 280,
  })
  @IsString()
  @IsOptional()
  @MaxLength(280, { message: 'reply size exceeded 280 characters' })
  content?: string;

  @ApiPropertyOptional({
    description: 'Parent reply ID if replying to another reply',
    example: '123e4567-e89b-12d3-a456-426614174001',
  })
  @IsString()
  @IsOptional()
  parentReplyId?: string;

  @ApiPropertyOptional({
    description:
      'Media attachment — publicId obtained from a direct-to-Cloudinary upload via POST /uploads/sign (max 1)',
    type: [MediaPublicIdDto],
  })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(1)
  @ValidateNested({ each: true })
  @Type(() => MediaPublicIdDto)
  media?: MediaPublicIdDto[];
}

export class UpdateReplyDto {
  @ApiPropertyOptional({
    description: 'Updated reply content (max 280 characters)',
    example: 'Updated reply text',
    maxLength: 280,
  })
  @IsString()
  @IsOptional()
  @MaxLength(280, { message: 'reply size exceeded 280 characters' })
  content?: string;

  @ApiPropertyOptional({
    description: 'Parent reply ID if replying to another reply',
    example: '123e4567-e89b-12d3-a456-426614174001',
  })
  @IsString()
  @IsOptional()
  parentReplyId?: string;

  @ApiPropertyOptional({
    description:
      'Media attachment — publicId obtained from a direct-to-Cloudinary upload via POST /uploads/sign (max 1)',
    type: [MediaPublicIdDto],
  })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(1)
  @ValidateNested({ each: true })
  @Type(() => MediaPublicIdDto)
  media?: MediaPublicIdDto[];
}
