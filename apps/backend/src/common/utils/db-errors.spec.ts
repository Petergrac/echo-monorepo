import { isUniqueViolation } from './db-errors';

describe('isUniqueViolation', () => {
  it('is true for a Postgres unique-violation error (SQLSTATE 23505)', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
  });

  it('is false for other Postgres error codes', () => {
    expect(isUniqueViolation({ code: '23503' })).toBe(false); // foreign_key_violation
  });

  it('is false for non-error values', () => {
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('boom')).toBe(false);
    expect(isUniqueViolation(new Error('boom'))).toBe(false);
  });
});
