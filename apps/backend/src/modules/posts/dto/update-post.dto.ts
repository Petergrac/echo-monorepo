import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PostVisibility } from '../entities/post.entity';
import { MediaPublicIdDto } from './create-post.dto';

export class UpdatePostDto {
  @ApiPropertyOptional({
    description: 'Post content (max 200 characters)',
    maxLength: 200,
  })
  @IsString()
  @IsOptional()
  @MaxLength(200, { message: 'content can only be 200 characters or less' })
  content?: string;

  @ApiPropertyOptional({
    description: 'Post visibility setting',
    enum: PostVisibility,
  })
  @IsEnum(PostVisibility)
  @IsOptional()
  visibility?: PostVisibility;

  @ApiPropertyOptional({
    description: 'Mark this post as sensitive content.',
  })
  @IsBoolean()
  @IsOptional()
  isSensitive?: boolean;

  @ApiPropertyOptional({
    description:
      'Ids of existing media rows to retain, unmodified. Any existing media not listed ' +
      'here is removed. Omit entirely to leave all existing media untouched.',
    type: [String],
  })
  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  keepMediaIds?: string[];

  @ApiPropertyOptional({
    description:
      'New media to attach — publicIds from POST /uploads/sign, verified the same way ' +
      'createPost does (max 5, combined with keepMediaIds).',
    type: [MediaPublicIdDto],
  })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => MediaPublicIdDto)
  addMedia?: MediaPublicIdDto[];
}
