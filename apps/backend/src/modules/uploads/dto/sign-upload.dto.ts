import { IsIn, IsInt, IsPositive, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { SignUploadRequest, UploadKind } from '@echo/shared';

export class SignUploadDto implements SignUploadRequest {
  @ApiProperty({ enum: ['post', 'chat'] })
  @IsIn(['post', 'chat'])
  kind: UploadKind;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  contentType: string;

  @ApiProperty({ example: 2_500_000 })
  @IsInt()
  @IsPositive()
  bytes: number;
}
