/** True for a Postgres unique-constraint violation (SQLSTATE 23505), surfaced by the pg
 * driver/TypeORM as `error.code`. Used to treat a lost insert race on an idempotency-key
 * unique index (like/bookmark/repost/follow) as a no-op success instead of a raw 500. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}
