import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from './redis.constants';

/**
 * Thin wrapper around the general-purpose ioredis client. Presence, WS tickets and
 * (later phases) view-count buffers all go through this — the one Redis layer
 * mandated by CLAUDE.md §7. The socket.io adapter's dedicated pub/sub pair is
 * injected separately (REDIS_PUB_CLIENT/REDIS_SUB_CLIENT) since a subscribed
 * connection can't run other commands; it is only wired when WS_DISTRIBUTED=true.
 */
@Injectable()
export class RedisService {
  constructor(@Inject(REDIS_CLIENT) readonly client: Redis) {}

  set(key: string, value: string, ttlSeconds: number): Promise<'OK'> {
    return this.client.set(key, value, 'EX', ttlSeconds);
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /** Atomically read-and-delete — used to make tickets single-use. */
  getdel(key: string): Promise<string | null> {
    return this.client.getdel(key);
  }

  expire(key: string, ttlSeconds: number): Promise<number> {
    return this.client.expire(key, ttlSeconds);
  }

  exists(key: string): Promise<number> {
    return this.client.exists(key);
  }

  sadd(key: string, member: string): Promise<number> {
    return this.client.sadd(key, member);
  }

  srem(key: string, member: string): Promise<number> {
    return this.client.srem(key, member);
  }

  smembers(key: string): Promise<string[]> {
    return this.client.smembers(key);
  }

  scard(key: string): Promise<number> {
    return this.client.scard(key);
  }

  incrby(key: string, amount: number): Promise<number> {
    return this.client.incrby(key, amount);
  }

  /** One pipelined round trip for N keys instead of N sequential DELs. */
  async delMany(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const results = await this.client
      .pipeline(keys.map((key) => ['del', key]))
      .exec();
    return (results ?? []).reduce(
      (total, [, count]) => total + (typeof count === 'number' ? count : 0),
      0,
    );
  }
}
