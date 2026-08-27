import { BadRequestException } from '@nestjs/common';
import { SelectQueryBuilder } from 'typeorm';
import {
  Cursor,
  CursorPage,
  ScoreCursor,
  decodeCursor,
  encodeCursor,
} from '@echo/shared';

/** Decodes an opaque request cursor, or 400s — never let a malformed cursor reach the query. */
export function decodeRequestCursor<T extends object>(
  cursor: string | undefined,
): T | undefined {
  if (!cursor) return undefined;
  try {
    return decodeCursor<T>(cursor);
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}

/**
 * Composite keyset predicate on (alias.createdAt, alias.id), DESC. Fetches one extra row
 * (limit + 1) so buildCursorPage can compute hasMore without a COUNT query.
 */
export function applyCreatedAtCursor<T extends object>(
  qb: SelectQueryBuilder<T>,
  alias: string,
  cursor: Cursor | undefined,
  limit: number,
): void {
  if (cursor) {
    qb.andWhere(
      `((${alias}.createdAt < :cCreatedAt) OR (${alias}.createdAt = :cCreatedAt AND ${alias}.id < :cId))`,
      { cCreatedAt: cursor.createdAt, cId: cursor.id },
    );
  }
  qb.orderBy(`${alias}.createdAt`, 'DESC')
    .addOrderBy(`${alias}.id`, 'DESC')
    .limit(limit + 1);
}

/**
 * Composite keyset predicate on a computed SQL score expression + id, DESC. Used by trending,
 * where a decaying score (not createdAt) is the stable-enough sort key over a bounded window —
 * see feed.service.ts's getTrendingFeed for why (createdAt, id) doesn't apply here.
 */
export function applyScoreCursor<T extends object>(
  qb: SelectQueryBuilder<T>,
  scoreExpr: string,
  idAlias: string,
  cursor: ScoreCursor | undefined,
  limit: number,
): void {
  if (cursor) {
    qb.andWhere(
      `((${scoreExpr}) < :cScore OR ((${scoreExpr}) = :cScore AND ${idAlias} < :cId))`,
      { cScore: cursor.score, cId: cursor.id },
    );
  }
  qb.limit(limit + 1);
}

/** Slices a limit+1-fetched row set into a page + nextCursor/hasMore. */
export function buildCursorPage<Row, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
  toCursor: (row: Row) => Cursor | ScoreCursor,
): CursorPage<Item> {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(toCursor(last)) : null;
  return { items: page.map(toItem), nextCursor, hasMore };
}
