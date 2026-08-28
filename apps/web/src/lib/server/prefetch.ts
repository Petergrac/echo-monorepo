import "server-only";
import { QueryClient } from "@tanstack/react-query";
import { PageMeta } from "@echo/shared";
import { serverApi } from "@/lib/server/api";

type PaginationMode = "offset" | "cursor";

interface OffsetPage<T> {
  mode: "offset";
  items: T[];
  pagination: PageMeta;
}

interface CursorPageResult<T> {
  mode: "cursor";
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Server-side mirror of useUniversalInfiniteQuery's first page — same
 * queryKey/queryFn shape, so the client hook picks up the hydrated cache
 * entry without an immediate refetch.
 */
export async function prefetchUniversalInfiniteQuery<T>(
  queryClient: QueryClient,
  queryKey: unknown[],
  endpoint: string,
  limit = 10,
  paginationMode: PaginationMode = "offset",
): Promise<void> {
  await queryClient.prefetchInfiniteQuery({
    queryKey,
    queryFn: async (): Promise<OffsetPage<T> | CursorPageResult<T>> => {
      if (paginationMode === "cursor") {
        const data = await serverApi.get<{
          items: T[];
          nextCursor: string | null;
          hasMore: boolean;
        }>(`${endpoint}?limit=${limit}`);
        return {
          mode: "cursor",
          items: data.items ?? [],
          nextCursor: data.nextCursor ?? null,
          hasMore: Boolean(data.hasMore),
        };
      }
      const data = await serverApi.get<Record<string, unknown>>(
        `${endpoint}?page=1&limit=${limit}`,
      );
      const items = (Object.values(data).find(Array.isArray) as T[]) ?? [];
      return {
        mode: "offset",
        items,
        pagination: data.pagination as PageMeta,
      };
    },
    initialPageParam: paginationMode === "cursor" ? undefined : 1,
  });
}
