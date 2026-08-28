import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Request } from 'express';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { AUDIT_QUEUE } from '../queue/queue.module';
import {
  AUDIT_METADATA_KEY,
  AuditMetadata,
} from '../decorators/audit.decorator';
import { AUDIT_ROUTE_MAP } from './audit-route-map';
import { ActorType, AuditOutcome, AuditSeverity } from '../enums/audit.enums';
import type { AuditJobData } from '../queue/audit.processor';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const REDACT_KEYS = new Set([
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
  'secret',
  'authorization',
]);

function normalizeRouteKey(method: string, routePath: string): string {
  const withoutVersion = routePath.replace(/^\/?v\d+\//, '');
  return `${method} ${withoutVersion.replace(/^\/|\/$/g, '')}`;
}

function redact(
  input: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!input) return {};
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    output[key] = REDACT_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : value;
  }
  return output;
}

@Injectable()
export class AuditTrailInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditTrailInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    @InjectQueue(AUDIT_QUEUE) private readonly auditQueue: Queue,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<{ statusCode: number }>();
    const method = req.method;
    const routePath =
      (req.route as { path?: string } | undefined)?.path ?? req.path;
    const occurredAt = new Date();
    const start = Date.now();
    const isMutating = MUTATING_METHODS.has(method);

    return next.handle().pipe(
      tap((response) => {
        const durationMs = Date.now() - start;
        this.logger.debug(
          `${method} ${routePath} ${res.statusCode} ${durationMs}ms`,
        );
        if (isMutating) {
          void this.recordAudit(context, req, {
            success: true,
            statusCode: res.statusCode,
            response,
            durationMs,
            occurredAt,
          });
        }
      }),
      catchError((error: unknown) => {
        const durationMs = Date.now() - start;
        const statusCode =
          error instanceof HttpException ? error.getStatus() : 500;
        this.logger.debug(
          `${method} ${routePath} ${statusCode} ${durationMs}ms (error)`,
        );
        if (isMutating) {
          void this.recordAudit(context, req, {
            success: false,
            statusCode,
            error,
            durationMs,
            occurredAt,
          });
        }
        return throwError(() => error);
      }),
    );
  }

  private async recordAudit(
    context: ExecutionContext,
    req: Request,
    outcome: {
      success: boolean;
      statusCode: number;
      response?: unknown;
      error?: unknown;
      durationMs: number;
      occurredAt: Date;
    },
  ): Promise<void> {
    try {
      const routePath =
        (req.route as { path?: string } | undefined)?.path ?? req.path;
      const routeKey = normalizeRouteKey(req.method, routePath);

      const metadata = this.reflector.getAllAndOverride<
        AuditMetadata | undefined
      >(AUDIT_METADATA_KEY, [context.getHandler(), context.getClass()]);
      const mapped = AUDIT_ROUTE_MAP[routeKey];

      const resource = metadata?.resource ?? mapped?.resource;
      const actionSource = metadata?.action ?? mapped?.action;
      const action =
        typeof actionSource === 'function'
          ? actionSource(outcome)
          : actionSource;

      if (!action) {
        this.logger.warn(`No audit action resolved for route: ${routeKey}`);
        return;
      }

      const user = req.user as { userId?: string };
      const jobData: AuditJobData = {
        action,
        resource,
        userId: user?.userId,
        actorType: user?.userId ? ActorType.USER : ActorType.ANONYMOUS,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        httpMethod: req.method,
        path: routePath,
        resourceId: (req.params?.id ?? req.params?.username) as
          string | undefined,
        statusCode: outcome.statusCode,
        success: outcome.success,
        severity: outcome.success ? AuditSeverity.INFO : AuditSeverity.WARN,
        outcome: outcome.success ? AuditOutcome.SUCCESS : AuditOutcome.FAILURE,
        durationMs: outcome.durationMs,
        errorCode:
          outcome.error instanceof HttpException
            ? outcome.error.constructor.name
            : undefined,
        errorMessage:
          outcome.error instanceof Error ? outcome.error.message : undefined,
        occurredAt: outcome.occurredAt,
        metadata: {
          bodyKeys: Object.keys((req.body as object) ?? {}),
          params: redact(req.params),
          query: redact(req.query),
        },
      };

      await this.auditQueue.add('log', jobData);
    } catch (error) {
      //* Never let audit plumbing break the response — log and move on.
      this.logger.error('Failed to enqueue audit log', error);
    }
  }
}
