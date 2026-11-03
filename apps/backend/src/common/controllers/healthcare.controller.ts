import { Controller, Get } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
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

  @Get()
  @HealthCheck()
  check() {
    //* Http Indicator
    return this.health
      .check([
        () => this.http.pingCheck('nestjs-docs', 'https://docs.nestjs.com'),
        //* A cold connection from the EC2 to Prisma Postgres costs ~2 s (the
        //* pool drops idle connections), so the 1 s default reported a healthy
        //* database as down. 5 s still surfaces a real outage.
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
