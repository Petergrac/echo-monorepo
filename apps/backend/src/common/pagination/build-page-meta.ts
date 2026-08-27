import { PageMeta } from '@echo/shared';

interface BuildPageMetaInput {
  page: number;
  limit: number;
  total: number;
}

/**
 * One formula for pagination metadata, used by every offset-paginated endpoint. Replaces
 * the three different (and inconsistent) hand-rolled `hasNextPage` calculations that used
 * to be duplicated across services.
 */
export function buildPageMeta({
  page,
  limit,
  total,
}: BuildPageMetaInput): PageMeta {
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;
  return {
    currentPage: page,
    totalPages,
    totalItems: total,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
    limit,
  };
}
