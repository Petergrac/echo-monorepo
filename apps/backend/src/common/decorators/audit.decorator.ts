import { SetMetadata } from '@nestjs/common';
import { AuditAction, AuditResource } from '../enums/audit.enums';

export const AUDIT_METADATA_KEY = 'audit:meta';

/** What the interceptor knows about the request's outcome by the time it needs to
 * pick an action — used by resolver-form `@Audit()` overrides. */
export interface AuditOutcomeContext {
  success: boolean;
  statusCode: number;
  response?: unknown;
  error?: unknown;
}

export interface AuditMetadata {
  resource?: AuditResource;
  /** Fixed action, or a resolver for routes where the same route produces different
   * actions depending on outcome (toggle endpoints, auth success/failure branches)
   * that generic method+path inference can't disambiguate. */
  action: AuditAction | ((ctx: AuditOutcomeContext) => AuditAction | undefined);
}

/** Precision escape hatch for `AuditTrailInterceptor`'s generic method+path inference —
 * see common/interceptors/audit-trail.interceptor.ts and CLAUDE.md §9. */
export const Audit = (metadata: AuditMetadata) =>
  SetMetadata(AUDIT_METADATA_KEY, metadata);
