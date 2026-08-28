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

  /** Version-invalidation primitives: a write bumps one counter instead of enumerating
   * and deleting every cache key it might affect. Reads key off `base:v{version}`, so a
   * bump just makes the old versioned key unreachable — it ages out via its own TTL
   * rather than needing an explicit delete. See docs/refactor/07-performance-scale.md §5. */
  async getVersion(versionKey: string): Promise<number> {
    const raw = await this.redisService.get(versionKey);
    return raw ? Number(raw) : 0;
  }

  async bumpVersion(versionKey: string): Promise<void> {
    await this.redisService.incrby(versionKey, 1);
  }

  /** TTL here is a memory safety net for abandoned versions, not the invalidation
   * mechanism — that's the version bump. Two round trips (version read, then value
   * read/write); not pipelined — no other code path in this app pipelines reads, and
   * it's not worth the complexity until profiling says otherwise. */
  async getOrSetVersioned<T>(
    baseKey: string,
    versionKey: string,
    ttlSeconds: number,
    compute: () => Promise<T>,
  ): Promise<T> {
    const version = await this.getVersion(versionKey);
    const key = `${baseKey}:v${version}`;
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;
    const value = await compute();
    await this.set(key, value, ttlSeconds);
    return value;
  }
}
