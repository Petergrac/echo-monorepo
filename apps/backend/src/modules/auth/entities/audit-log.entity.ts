import { CoreEntity } from '../../../common/entities/common.entity';
import {
  ActorType,
  AuditAction,
  AuditOutcome,
  AuditResource,
  AuditSeverity,
  RiskEvent,
} from '../../../common/enums/audit.enums';
import { Entity, Column, Index } from 'typeorm';

@Entity('audit_logs')
@Index(['createdAt'])
@Index(['userId', 'createdAt'])
@Index(['action'])
export class AuditLog extends CoreEntity {
  @Column({
    type: 'enum',
    enum: AuditAction,
  })
  action: AuditAction;

  @Column({
    type: 'enum',
    enum: AuditResource,
    nullable: true,
  })
  resource?: AuditResource;

  @Column({
    type: 'enum',
    enum: RiskEvent,
    nullable: true,
  })
  riskEvent?: RiskEvent;

  @Column({ nullable: true })
  userId?: string;

  @Column({ nullable: true })
  ip?: string;

  @Column({ nullable: true })
  userAgent?: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, any>;

  //* Populated by AuditTrailInterceptor for mutating requests — see
  //* common/interceptors/audit-trail.interceptor.ts.
  @Column({ nullable: true })
  requestId?: string;

  @Column({ type: 'enum', enum: ActorType, nullable: true })
  actorType?: ActorType;

  @Column({ nullable: true })
  httpMethod?: string;

  @Column({ nullable: true })
  path?: string;

  @Column({ nullable: true })
  resourceId?: string;

  @Column({ type: 'int', nullable: true })
  statusCode?: number;

  @Column({ nullable: true })
  success?: boolean;

  @Column({ type: 'enum', enum: AuditSeverity, nullable: true })
  severity?: AuditSeverity;

  @Column({ type: 'enum', enum: AuditOutcome, nullable: true })
  outcome?: AuditOutcome;

  @Column({ type: 'int', nullable: true })
  durationMs?: number;

  @Column({ nullable: true })
  errorCode?: string;

  @Column({ nullable: true })
  errorMessage?: string;

  /** When the request actually happened — distinct from `createdAt` (DB insert time),
   * since the audit worker buffers jobs before a bulk insert. */
  @Column({ type: 'timestamptz', nullable: true })
  occurredAt?: Date;
}
