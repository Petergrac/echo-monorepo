// Single source of truth for these enums lives in @echo/shared (CLAUDE.md §2) so the web's
// admin/audit viewer (Phase 8) can consume the exact same contract the backend writes rows
// with. Re-exported here rather than duplicated so existing backend imports keep working.
export {
  AuditAction,
  AuditResource,
  RiskEvent,
  ActorType,
  AuditSeverity,
  AuditOutcome,
} from '@echo/shared';
