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
import { EditSpecDto } from './edit-spec.dto';

export class MediaPublicIdDto {
  @ApiPropertyOptional({
    description:
      'The publicId returned by POST /uploads/sign after a direct upload',
  })
  @IsString()
  publicId: string;

  @ApiPropertyOptional({
    description:
      'Non-destructive edit (crop/rotate/brightness/contrast/filter) applied at delivery time',
    type: EditSpecDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EditSpecDto)
  editSpec?: EditSpecDto;
}

export class CreatePostDto {
  @ApiPropertyOptional({
    description: 'Post content (max 200 characters)',
    example: 'Check out this amazing sunset!',
    maxLength: 200,
  })
  @IsString()
  @IsOptional()
  @MaxLength(200, { message: 'content can only be 200 characters or less' })
  content: string;

  @ApiPropertyOptional({
    description: 'Post visibility setting',
    enum: PostVisibility,
    default: PostVisibility.PUBLIC,
    example: PostVisibility.PUBLIC,
  })
  @IsEnum(PostVisibility)
  @IsOptional()
  visibility: PostVisibility;

  @ApiPropertyOptional({
    description:
      'Media attachments — publicIds obtained from direct-to-Cloudinary uploads via POST /uploads/sign (max 5)',
    type: [MediaPublicIdDto],
  })
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => MediaPublicIdDto)
  media?: MediaPublicIdDto[];

  @ApiPropertyOptional({
    description:
      'Mark this post as sensitive content. Media renders blurred with a reveal toggle until the viewer opts in.',
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  isSensitive?: boolean;
}
