/** Keyset cursor — defined now as the Phase 5 anchor, not yet populated by any endpoint. */
export interface Cursor {
  createdAt: string;
  id: string;
}

export interface PageMeta {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
  limit: number;
}

export interface Paginated<T> {
  items: T[];
  meta: PageMeta;
}

/** A cursor over a decaying score (e.g. trending), tie-broken by id. */
export interface ScoreCursor {
  score: number;
  id: string;
}

/** Keyset page response: an opaque cursor instead of a page number. */
export interface CursorPage<T> {
  items: T[];
  /** Opaque, encoded cursor for the next page; null when there is no more data. */
  nextCursor: string | null;
  hasMore: boolean;
}
