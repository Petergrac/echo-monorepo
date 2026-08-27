import {
  IsIn,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import type { EditSpec, MediaFilter } from '@echo/shared';

const MEDIA_FILTERS: MediaFilter[] = ['none', 'sepia', 'grayscale', 'vignette'];

export class CropSpecDto {
  @IsNumber()
  @Min(0)
  x: number;

  @IsNumber()
  @Min(0)
  y: number;

  @IsNumber()
  width: number;

  @IsNumber()
  height: number;
}

/**
 * Mirrors @echo/shared's editSpecSchema — every field is bounded (min/max) or a closed
 * enum, so this can never carry an arbitrary Cloudinary transformation string from the
 * client (see buildMediaDeliveryUrl, which is the only thing that reads this).
 */
export class EditSpecDto implements EditSpec {
  @ApiPropertyOptional({ type: CropSpecDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CropSpecDto)
  crop?: CropSpecDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  angle?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-100)
  @Max(100)
  brightness?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-100)
  @Max(100)
  contrast?: number;

  @ApiPropertyOptional({ enum: MEDIA_FILTERS })
  @IsOptional()
  @IsIn(MEDIA_FILTERS)
  filter?: MediaFilter;
}
