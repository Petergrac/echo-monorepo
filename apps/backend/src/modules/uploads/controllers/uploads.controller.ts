import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { UploadsService } from '../services/uploads.service';
import { SignUploadDto } from '../dto/sign-upload.dto';

@ApiTags('Uploads')
@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @ApiOperation({
    summary: 'Sign a direct-to-Cloudinary upload',
    description:
      'Returns a short-lived signature the browser uses to upload media directly to Cloudinary. Bytes never pass through this API.',
  })
  @ApiResponse({ status: 201, description: 'Signed upload payload' })
  @ApiResponse({
    status: 400,
    description: 'Unsupported content type or file too large',
  })
  @Post('sign')
  sign(@Req() req: Request, @Body() dto: SignUploadDto) {
    const userId = (req.user as { userId: string }).userId;
    return this.uploadsService.sign(userId, dto);
  }
}
