import { BadRequestException } from '@nestjs/common';
import { encodeCursor } from '@echo/shared';
import { buildCursorPage, decodeRequestCursor } from './apply-cursor';

describe('decodeRequestCursor', () => {
  it('returns undefined when no cursor is given', () => {
    expect(decodeRequestCursor(undefined)).toBeUndefined();
  });

  it('round-trips a cursor minted by encodeCursor', () => {
    const cursor = encodeCursor({
      createdAt: '2026-01-01T00:00:00.000Z',
      id: 'p1',
    });
    expect(decodeRequestCursor(cursor)).toEqual({
      createdAt: '2026-01-01T00:00:00.000Z',
      id: 'p1',
    });
  });

  it('400s on a malformed cursor instead of letting it reach the query', () => {
    expect(() => decodeRequestCursor('not-a-real-cursor-!!!')).toThrow(
      BadRequestException,
    );
  });
});

describe('buildCursorPage', () => {
  const toItem = (row: { id: string }) => row.id;
  const toCursor = (row: { id: string; createdAt: string }) => ({
    createdAt: row.createdAt,
    id: row.id,
  });

  it('returns hasMore: false and nextCursor: null for an empty page', () => {
    const result = buildCursorPage([], 20, toItem, toCursor);
    expect(result).toEqual({ items: [], nextCursor: null, hasMore: false });
  });

  it('returns hasMore: false when the fetch came back under the limit', () => {
    const rows = [{ id: 'a', createdAt: '2026-01-01T00:00:00.000Z' }];
    const result = buildCursorPage(rows, 20, toItem, toCursor);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
    expect(result.items).toEqual(['a']);
  });

  it('slices off the lookahead row and encodes a cursor when there is more', () => {
    // limit+1 rows fetched (the lookahead-row trick) — buildCursorPage should trim to `limit`.
    const rows = [
      { id: 'a', createdAt: '2026-01-03T00:00:00.000Z' },
      { id: 'b', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'c', createdAt: '2026-01-01T00:00:00.000Z' }, // lookahead row, past the limit
    ];
    const result = buildCursorPage(rows, 2, toItem, toCursor);
    expect(result.items).toEqual(['a', 'b']);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe(
      encodeCursor({ createdAt: '2026-01-02T00:00:00.000Z', id: 'b' }),
    );
  });

  it('handles an exact-tie createdAt by keying the cursor off the last row in the page, id included', () => {
    const tie = '2026-01-01T00:00:00.000Z';
    const rows = [
      { id: 'b', createdAt: tie },
      { id: 'a', createdAt: tie },
      { id: 'z', createdAt: tie }, // lookahead row
    ];
    const result = buildCursorPage(rows, 2, toItem, toCursor);
    expect(result.nextCursor).toBe(encodeCursor({ createdAt: tie, id: 'a' }));
  });
});
