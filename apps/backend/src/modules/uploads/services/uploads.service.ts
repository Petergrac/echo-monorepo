import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  SignUploadRequest,
  SignUploadResponse,
  UploadKind,
} from '@echo/shared';
import { CloudinaryService } from '../../../common/cloudinary/cloudinary.service';

interface KindLimits {
  maxBytes: number;
  allowedMimeTypes: string[];
}

const LIMITS: Record<UploadKind, KindLimits> = {
  post: {
    maxBytes: 30 * 1024 * 1024,
    allowedMimeTypes: [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/quicktime',
      'video/webm',
    ],
  },
  chat: {
    maxBytes: 30 * 1024 * 1024,
    allowedMimeTypes: [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/quicktime',
      'video/webm',
      //* The file input's `accept="audio/*"` is permissive, so the allow-list needs
      //* to cover what browsers actually report for common audio files/recordings,
      //* not just mp3 — a mismatch here rejects a mechanically-successful upload
      //* right after the fact (see MEDIA-4 verification in message.service.ts).
      'audio/mp3',
      'audio/mpeg',
      'audio/wav',
      'audio/x-wav',
      'audio/mp4',
      'audio/m4a',
      'audio/x-m4a',
      'audio/ogg',
      'audio/webm',
    ],
  },
};

@Injectable()
export class UploadsService {
  constructor(
    private readonly cloudinary: CloudinaryService,
    private readonly config: ConfigService,
  ) {}

  sign(userId: string, dto: SignUploadRequest): SignUploadResponse {
    const limits = LIMITS[dto.kind];
    if (!limits.allowedMimeTypes.includes(dto.contentType)) {
      throw new BadRequestException(
        `Unsupported content type for ${dto.kind} upload: ${dto.contentType}`,
      );
    }
    if (dto.bytes > limits.maxBytes) {
      throw new BadRequestException(
        `File too large — max ${limits.maxBytes} bytes for ${dto.kind} uploads`,
      );
    }

    // Cloudinary prepends `folder` to `public_id` itself when both are present in the
    // upload request — sending an already-folder-qualified public_id here would double it
    // up (echo/posts/x/echo/posts/x/uuid). Keep this bare; the folder is applied once, by
    // Cloudinary, at upload time.
    const folder = `echo/${dto.kind}s/${userId}`;
    const publicId = randomUUID();
    const timestamp = Math.round(Date.now() / 1000);

    const { signature } = this.cloudinary.signUpload({
      folder,
      publicId,
      timestamp,
    });

    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME')!;

    return {
      cloudName,
      apiKey: this.config.get<string>('CLOUDINARY_API_KEY')!,
      timestamp,
      signature,
      folder,
      publicId,
      resourceType: 'auto',
      maxBytes: limits.maxBytes,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`,
    };
  }
}
