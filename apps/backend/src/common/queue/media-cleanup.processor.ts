import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { MEDIA_CLEANUP_QUEUE } from './queue.module';
import { CloudinaryService } from '../cloudinary/cloudinary.service';

export interface MediaCleanupJobData {
  publicId: string;
  resourceType: string;
  postId: string;
}

/**
 * One job per Cloudinary asset. Unlike `AuditProcessor` this does NOT buffer — admin
 * hard-purges are low-volume, operator-triggered events, not a per-request hot path, so
 * there's no throughput reason to batch, and a purge should be reflected (deleted or
 * failed-and-logged) promptly rather than sitting in an in-memory buffer.
 */
@Processor(MEDIA_CLEANUP_QUEUE)
@Injectable()
export class MediaCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaCleanupProcessor.name);

  constructor(private readonly cloudinary: CloudinaryService) {
    super();
  }

  async process(job: Job<MediaCleanupJobData>): Promise<void> {
    const { publicId, resourceType, postId } = job.data;
    try {
      await this.cloudinary.deleteFile(publicId, resourceType);
      this.logger.log(
        `Purged media ${publicId} (post ${postId}) from Cloudinary`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to purge media ${publicId} (post ${postId}) from Cloudinary`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
