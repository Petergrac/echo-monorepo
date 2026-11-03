import * as Sentry from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

const isProduction = process.env.NODE_ENV === 'production';

/**
 * Read a 0..1 sample rate from the environment, falling back to `fallback`
 * when unset or invalid.
 */
function sampleRate(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;

  return Math.min(Math.max(parsed, 0), 1);
}

const dsn = process.env.SENTRY_DNS;

//* Errors are always captured; tracing and profiling are sampled because they
//* are the expensive part. Dev defaults to 0% — full sampling there only burns
//* CPU (and Sentry quota) without telling us anything production won't.
const tracesSampleRate = sampleRate(
  'SENTRY_TRACES_SAMPLE_RATE',
  isProduction ? 0.1 : 0,
);
const profileSessionSampleRate = sampleRate(
  'SENTRY_PROFILE_SESSION_SAMPLE_RATE',
  isProduction ? 0.1 : 0,
);
const profilingEnabled = profileSessionSampleRate > 0;

Sentry.init({
  dsn,
  //* No DSN means no Sentry client; keep every capture call a cheap no-op.
  enabled: Boolean(dsn),
  environment: process.env.NODE_ENV ?? 'development',

  integrations: profilingEnabled ? [nodeProfilingIntegration()] : [],

  //* Structured logs share the same transport as errors/transactions.
  enableLogs: process.env.SENTRY_ENABLE_LOGS !== 'false',

  //* Tracing
  tracesSampleRate,

  //* CPU profiling is tied to sampled traces so it can't run uninstrumented.
  profileSessionSampleRate,
  profileLifecycle: profilingEnabled ? 'trace' : undefined,

  //* Setting this option to true will send default PII data to Sentry.
  //* For example, automatic IP address collection on events.
  sendDefaultPii: true,
});
