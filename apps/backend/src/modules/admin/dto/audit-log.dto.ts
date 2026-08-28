import { Expose } from 'class-transformer';
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  ActorType,
  AuditAction,
  AuditLogDto as AuditLogContract,
  AuditOutcome,
  AuditResource,
  AuditSeverity,
  RiskEvent,
} from '@echo/shared';

/** Backend response DTO implementing the shared `AuditLogDto` contract (CLAUDE.md §2) —
 * the web's audit viewer imports the same interface from `@echo/shared`. */
export class AuditLogResponseDto implements AuditLogContract {
  @ApiProperty()
  @Expose()
  id: string;

  @ApiProperty()
  @Expose()
  createdAt: string;

  @ApiProperty({ enum: AuditAction })
  @Expose()
  action: AuditAction;

  @ApiPropertyOptional({ enum: AuditResource })
  @Expose()
  resource?: AuditResource;

  @ApiPropertyOptional({ enum: RiskEvent })
  @Expose()
  riskEvent?: RiskEvent;

  @ApiPropertyOptional()
  @Expose()
  userId?: string;

  @ApiPropertyOptional()
  @Expose()
  ip?: string;

  @ApiPropertyOptional()
  @Expose()
  userAgent?: string;

  @ApiPropertyOptional()
  @Expose()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @Expose()
  requestId?: string;

  @ApiPropertyOptional({ enum: ActorType })
  @Expose()
  actorType?: ActorType;

  @ApiPropertyOptional()
  @Expose()
  httpMethod?: string;

  @ApiPropertyOptional()
  @Expose()
  path?: string;

  @ApiPropertyOptional()
  @Expose()
  resourceId?: string;

  @ApiPropertyOptional()
  @Expose()
  statusCode?: number;

  @ApiPropertyOptional()
  @Expose()
  success?: boolean;

  @ApiPropertyOptional({ enum: AuditSeverity })
  @Expose()
  severity?: AuditSeverity;

  @ApiPropertyOptional({ enum: AuditOutcome })
  @Expose()
  outcome?: AuditOutcome;

  @ApiPropertyOptional()
  @Expose()
  durationMs?: number;

  @ApiPropertyOptional()
  @Expose()
  errorCode?: string;

  @ApiPropertyOptional()
  @Expose()
  errorMessage?: string;

  @ApiPropertyOptional()
  @Expose()
  occurredAt?: string;
}
