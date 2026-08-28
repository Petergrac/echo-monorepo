import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import Redis from 'ioredis';

export const NOTIFICATIONS_QUEUE = 'notifications';
export const AUDIT_QUEUE = 'audit';
export const MEDIA_CLEANUP_QUEUE = 'media-cleanup';

/**
 * BullMQ on its own dedicated ioredis connection(s) — built from the same
 * REDIS_URL as common/redis/redis.module.ts, but never sharing those client
 * instances. BullMQ requires `maxRetriesPerRequest: null`, and the pub/sub
 * pair there can't run other commands anyway. See CLAUDE.md §7.
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      useFactory: (cfg: ConfigService) => ({
        connection: new Redis(cfg.getOrThrow<string>('REDIS_URL'), {
          maxRetriesPerRequest: null,
        }),
      }),
      inject: [ConfigService],
    }),
    BullModule.registerQueue(
      { name: NOTIFICATIONS_QUEUE },
      { name: AUDIT_QUEUE },
      { name: MEDIA_CLEANUP_QUEUE },
    ),
  ],
  exports: [BullModule],
})
export class QueueModule {}
