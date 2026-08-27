import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  v2 as Cloudinary,
  UploadApiErrorResponse,
  UploadApiResponse,
} from 'cloudinary';
import { MediaMeta, MediaResourceType } from '@echo/shared';

interface CloudinaryDeleteResponse {
  result: string;
}

interface CloudinaryResourceResponse {
  public_id: string;
  secure_url: string;
  resource_type: string;
  format: string;
  width?: number;
  height?: number;
  duration?: number;
  bytes: number;
}

@Injectable()
export class CloudinaryService {
  constructor(
    @Inject('CLOUDINARY') private readonly cloudinary: typeof Cloudinary,
  ) {}

  /**
   * Server-proxied avatar upload — kept as-is. Small, always paired with a synchronous
   * profile update, and already applies a server-side face-crop transform, so there's
   * no benefit to moving it to the signed direct-upload flow.
   */
  async uploadImage(file: Express.Multer.File): Promise<UploadApiResponse> {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    return new Promise((resolve, reject) => {
      this.cloudinary.uploader
        .upload_stream(
          {
            folder: 'user_avatar',
            resource_type: 'image',
            transformation: [
              { width: 512, height: 512, crop: 'fill', gravity: 'face' },
            ],
          },
          (error?: UploadApiErrorResponse, result?: UploadApiResponse) => {
            if (error) {
              const err = new InternalServerErrorException(
                `Cloudinary upload failed: ${error.message}`,
              );
              (err as any).http_code = error.http_code;
              reject(err);
              return;
            }
            if (!result) {
              reject(
                new InternalServerErrorException(
                  'Cloudinary upload failed: No result returned',
                ),
              );
              return;
            }
            resolve(result);
          },
        )
        .end(file.buffer);
    });
  }

  async deleteFile(
    publicId: string,
    resource_type: string,
  ): Promise<CloudinaryDeleteResponse> {
    return new Promise((resolve, reject) => {
      this.cloudinary.uploader.destroy(
        publicId,
        {
          resource_type,
        },
        (error: any, result: CloudinaryDeleteResponse) => {
          if (error) {
            reject(
              new InternalServerErrorException(
                'Failed to delete the file from cloudinary',
              ),
            );
            return;
          }
          if (result.result === 'already deleted') {
            resolve(result);
            return;
          }
          if (result.result !== 'ok') {
            reject(
              new InternalServerErrorException(
                'Failed to delete file from cloudinary',
              ),
            );
            return;
          }
          resolve(result);
        },
      );
    });
  }

  //* Helper method to extract public_id from Cloudinary URL
  extractPublicId(imageUrl: string): string {
    const matches = imageUrl.match(/\/upload\/(?:v\d+\/)?(.+)\.\w+$/);
    return matches ? matches[1] : imageUrl;
  }

  /** Signs a direct-to-Cloudinary upload. Only the params Cloudinary actually receives
   * at upload time may be included — the SDK requires an exact match between the signed
   * params and the upload request. */
  signUpload(params: { folder: string; publicId: string; timestamp: number }): {
    signature: string;
  } {
    const signature = this.cloudinary.utils.api_sign_request(
      {
        folder: params.folder,
        public_id: params.publicId,
        timestamp: params.timestamp,
      },
      this.cloudinary.config().api_secret!,
    );
    return { signature };
  }

  /**
   * Reads the authoritative asset metadata back from Cloudinary by public_id. This is
   * the server's proof that an upload actually happened and actually belongs to the
   * caller (public_id is server-assigned at sign time, so a mismatched prefix means the
   * asset wasn't the one this caller was authorized to upload to). Never trust
   * client-supplied url/width/height/format — read them from here (MEDIA-4).
   */
  async getResource(
    publicId: string,
    expectedFolderPrefix: string,
  ): Promise<MediaMeta> {
    // Cloudinary's Admin API resource lookup doesn't accept resource_type: 'auto'
    // (that's an upload-time-only value) — it must be told 'image' or 'video'
    // explicitly. We don't know which the client uploaded, so try both.
    const result =
      (await this.lookupResource(publicId, 'image')) ??
      (await this.lookupResource(publicId, 'video'));
    if (!result?.public_id?.startsWith(expectedFolderPrefix)) {
      throw new NotFoundException('Uploaded asset not found or not verifiable');
    }
    return {
      url: result.secure_url,
      publicId: result.public_id,
      resourceType: this.mapResourceType(result.resource_type, result.format),
      width: result.width,
      height: result.height,
      duration: result.duration,
      bytes: result.bytes,
      format: result.format,
    };
  }

  private async lookupResource(
    publicId: string,
    resourceType: 'image' | 'video',
  ): Promise<CloudinaryResourceResponse | null> {
    try {
      return (await this.cloudinary.api.resource(publicId, {
        resource_type: resourceType,
      })) as CloudinaryResourceResponse;
    } catch {
      return null;
    }
  }

  async verifyMediaBatch(
    publicIds: string[],
    expectedFolderPrefix: string,
  ): Promise<MediaMeta[]> {
    return Promise.all(
      publicIds.map((id) => this.getResource(id, expectedFolderPrefix)),
    );
  }

  private mapResourceType(
    resourceType: string,
    format: string,
  ): MediaResourceType {
    if (resourceType === 'image' && format === 'gif') {
      return MediaResourceType.GIF;
    }
    if (resourceType === 'image') {
      return MediaResourceType.IMAGE;
    }
    if (resourceType === 'video') {
      return MediaResourceType.VIDEO;
    }
    throw new BadRequestException('Unsupported media type');
  }
}
