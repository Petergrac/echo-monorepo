import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bullmq';
import { AUDIT_QUEUE } from './queue.module';
import { AuditLog } from '../../modules/auth/entities/audit-log.entity';
import {
  ActorType,
  AuditAction,
  AuditOutcome,
  AuditResource,
  AuditSeverity,
} from '../enums/audit.enums';

export interface AuditJobData {
  action: AuditAction;
  resource?: AuditResource;
  userId?: string;
  actorType?: ActorType;
  ip?: string;
  userAgent?: string;
  httpMethod?: string;
  path?: string;
  resourceId?: string;
  statusCode?: number;
  success?: boolean;
  severity?: AuditSeverity;
  outcome?: AuditOutcome;
  durationMs?: number;
  errorCode?: string;
  errorMessage?: string;
  occurredAt?: Date;
  metadata?: Record<string, unknown>;
}

const FLUSH_SIZE = 50;
const FLUSH_INTERVAL_MS = 3000;

/**
 * Buffers completed audit jobs in memory and flushes with one bulk INSERT — the same
 * buffer+flush shape already used for view-count flushing (FlushViewCountsTask), not a
 * new pattern. A crash loses only the unflushed buffer, acceptable for audit rows (see
 * docs/refactor/07-performance-scale.md's reliability nuance).
 */
@Processor(AUDIT_QUEUE)
@Injectable()
export class AuditProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(AuditProcessor.name);
  private buffer: AuditJobData[] = [];
  private flushTimer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,
  ) {
    super();
  }

  async process(job: Job<AuditJobData>): Promise<void> {
    this.buffer.push(job.data);
    if (this.buffer.length >= FLUSH_SIZE) {
      await this.flush();
      return;
    }
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush().catch((error: unknown) =>
        this.logger.error('Audit flush failed', error),
      );
    }, FLUSH_INTERVAL_MS);
  }

  private async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (this.buffer.length === 0) return;
    const rows = this.buffer;
    this.buffer = [];
    await this.auditRepo
      .createQueryBuilder()
      .insert()
      .into(AuditLog)
      .values(rows as unknown as AuditLog[])
      .execute();
  }

  async onModuleDestroy(): Promise<void> {
    await this.flush();
  }
}
