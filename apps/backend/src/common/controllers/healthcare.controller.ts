import { Controller, Get } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { SkipThrottle } from '@nestjs/throttler';
import {
  DiskHealthIndicator,
  HealthCheck,
  HealthCheckService,
  HttpHealthIndicator,
  MemoryHealthIndicator,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

@Controller('health')
export class HealthController {
  constructor(
    private health: HealthCheckService,
    private http: HttpHealthIndicator,
    private db: TypeOrmHealthIndicator,
    private readonly disk: DiskHealthIndicator,
    private memory: MemoryHealthIndicator,
  ) {}

  //* Liveness only: no DB or outbound calls, safe for container probes.
  @Get('live')
  @SkipThrottle()
  live() {
    return { status: 'ok' };
  }

  @Get()
  @HealthCheck()
  check() {
    //* Http Indicator
    return this.health
      .check([
        () => this.http.pingCheck('nestjs-docs', 'https://docs.nestjs.com'),
        //* Cold connections can take ~2 s, so allow 5 s for a real outage.
        () => this.db.pingCheck('database', { timeout: 5000 }),
        () =>
          this.disk.checkStorage('storage', {
            path: '/',
            thresholdPercent: 0.9,
          }),
        () => this.memory.checkHeap('memory-heap', 300 * 1024 * 1024),
        () => this.memory.checkRSS('memory_rss', 300 * 1024 * 1024),
      ])
      .catch((error) => {
        throw error;
      });
  }
  @Get('debug-sentry')
  getError() {
    //? Send a log before throwing the error
    Sentry.logger.info('User triggered test error', {
      action: 'test_error_endpoint',
    });
    //? Send a test metric before throwing the error
    Sentry.metrics.count('test_counter', 1);
    throw new Error('My first Sentry error!');
  }
}
