import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

/**
 * The one cache layer, on the one ioredis client (CLAUDE.md §7). Replaces the old
 * `@nestjs/cache-manager` + Keyv/CacheableMemory/@keyv/redis stack, which ran a
 * second, independent Redis connection behind a per-instance in-memory tier that other
 * instances couldn't invalidate (Phase 7 OPT-15). Redis-only, no in-memory L1 — nothing
 * in this app's access patterns needs one; add pub/sub L1 invalidation only if
 * profiling shows Redis round-trips are actually hot (see docs/refactor/07-performance-scale.md).
 */
@Injectable()
export class CacheService {
  constructor(private readonly redisService: RedisService) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redisService.get(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  }

  set(key: string, value: unknown, ttlSeconds: number): Promise<'OK'> {
    return this.redisService.set(key, JSON.stringify(value), ttlSeconds);
  }

  del(key: string): Promise<number> {
    return this.redisService.delMany([key]);
  }

  /** One round trip for multiple keys — replaces sequential `cacheManager.del(...)`
   * calls on write paths that invalidate more than one key (like/reply/repost/edit/delete). */
  delMany(keys: string[]): Promise<number> {
    return this.redisService.delMany(keys);
  }
}
