import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import { Server, ServerOptions } from 'socket.io';
import { REDIS_PUB_CLIENT, REDIS_SUB_CLIENT } from './redis.constants';

/**
 * Wires the Socket.IO Redis adapter using the RedisModule's dedicated pub/sub
 * pair, so broadcasts/rooms work across N backend instances.
 *
 * Only installed when `WS_DISTRIBUTED=true` (see main.ts); a single-server
 * deployment uses Socket.IO's in-memory adapter instead. Applies to every
 * gateway (chat + notifications) — there's nothing per-gateway to configure.
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor!: ReturnType<typeof createAdapter>;

  constructor(private readonly app: INestApplicationContext) {
    super(app);
  }

  connectToRedis(): void {
    const pubClient = this.app.get<Redis>(REDIS_PUB_CLIENT);
    const subClient = this.app.get<Redis>(REDIS_SUB_CLIENT);
    this.adapterConstructor = createAdapter(pubClient, subClient);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    server.adapter(this.adapterConstructor);
    return server;
  }
}
