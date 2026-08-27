import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service';

const SOCKET_TTL_SECONDS = 45;
const HEARTBEAT_INTERVAL_MS = 20_000;

/**
 * Redis-backed presence — replaces the per-process userSockets/socketUsers Maps
 * that can't be coherent across instances (CLAUDE.md §7 / WS-2).
 *
 * - presence:socket:{socketId} -> userId, TTL-refreshed by a heartbeat.
 * - presence:user:{userId}     -> Set of that user's live socketIds.
 * - presence:online-users      -> Set of userIds with >=1 live socket.
 *
 * Reads lazily prune socketIds whose TTL key has already expired (a crashed
 * instance never calls removeSocket), so presence self-heals within the TTL
 * window without a separate cron job.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);
  private readonly heartbeats = new Map<string, NodeJS.Timeout>();

  constructor(private readonly redis: RedisService) {}

  private userKey(userId: string): string {
    return `presence:user:${userId}`;
  }

  private socketKey(socketId: string): string {
    return `presence:socket:${socketId}`;
  }

  private readonly onlineUsersKey = 'presence:online-users';

  async addSocket(userId: string, socketId: string): Promise<void> {
    await this.redis.set(this.socketKey(socketId), userId, SOCKET_TTL_SECONDS);
    await this.redis.sadd(this.userKey(userId), socketId);
    const count = await this.redis.scard(this.userKey(userId));
    if (count === 1) {
      await this.redis.sadd(this.onlineUsersKey, userId);
    }
    this.startHeartbeat(socketId);
  }

  async removeSocket(userId: string, socketId: string): Promise<void> {
    this.stopHeartbeat(socketId);
    await this.redis.srem(this.userKey(userId), socketId);
    await this.redis.client.del(this.socketKey(socketId));
    const remaining = await this.redis.scard(this.userKey(userId));
    if (remaining === 0) {
      await this.redis.srem(this.onlineUsersKey, userId);
    }
  }

  /** Live socketIds for a user, pruning any that expired without a clean disconnect. */
  async getUserSockets(userId: string): Promise<string[]> {
    const socketIds = await this.redis.smembers(this.userKey(userId));
    if (socketIds.length === 0) return [];

    const liveFlags = await Promise.all(
      socketIds.map((id) => this.redis.exists(this.socketKey(id))),
    );
    const stale = socketIds.filter((_, i) => !liveFlags[i]);
    const live = socketIds.filter((_, i) => Boolean(liveFlags[i]));

    if (stale.length > 0) {
      await Promise.all(
        stale.map((id) => this.redis.srem(this.userKey(userId), id)),
      );
      if (live.length === 0) {
        await this.redis.srem(this.onlineUsersKey, userId);
      }
    }

    return live;
  }

  async isUserOnline(userId: string): Promise<boolean> {
    const sockets = await this.getUserSockets(userId);
    return sockets.length > 0;
  }

  getOnlineUserIds(): Promise<string[]> {
    return this.redis.smembers(this.onlineUsersKey);
  }

  private startHeartbeat(socketId: string): void {
    const handle = setInterval(() => {
      this.redis
        .expire(this.socketKey(socketId), SOCKET_TTL_SECONDS)
        .catch((err: Error) =>
          this.logger.error(
            `Failed to refresh presence heartbeat for ${socketId}: ${err.message}`,
          ),
        );
    }, HEARTBEAT_INTERVAL_MS);
    handle.unref?.();
    this.heartbeats.set(socketId, handle);
  }

  private stopHeartbeat(socketId: string): void {
    const handle = this.heartbeats.get(socketId);
    if (handle) {
      clearInterval(handle);
      this.heartbeats.delete(socketId);
    }
  }
}
