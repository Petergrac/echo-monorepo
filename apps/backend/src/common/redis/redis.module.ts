import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import {
  REDIS_CLIENT,
  REDIS_PUB_CLIENT,
  REDIS_SUB_CLIENT,
} from './redis.constants';
import { RedisService } from './redis.service';
import { PresenceService } from './presence.service';

/**
 * Single ioredis layer for the whole backend: presence, WS tickets, the socket.io
 * adapter's pub/sub pair, and (Phase 5/7) view-count buffers, BullMQ, cache. One
 * client abstraction, not two — see CLAUDE.md §7.
 *
 * The pub/sub pair is kept separate from the general-purpose client because a
 * subscribed ioredis connection can't issue other commands. It is only used by
 * the Socket.IO Redis adapter when `WS_DISTRIBUTED=true`.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (cfg: ConfigService) =>
        new Redis(cfg.getOrThrow<string>('REDIS_URL')),
      inject: [ConfigService],
    },
    {
      provide: REDIS_PUB_CLIENT,
      useFactory: (cfg: ConfigService) =>
        new Redis(cfg.getOrThrow<string>('REDIS_URL')),
      inject: [ConfigService],
    },
    {
      provide: REDIS_SUB_CLIENT,
      useFactory: (cfg: ConfigService) =>
        new Redis(cfg.getOrThrow<string>('REDIS_URL')),
      inject: [ConfigService],
    },
    RedisService,
    PresenceService,
  ],
  exports: [RedisService, PresenceService, REDIS_PUB_CLIENT, REDIS_SUB_CLIENT],
})
export class RedisModule {}
