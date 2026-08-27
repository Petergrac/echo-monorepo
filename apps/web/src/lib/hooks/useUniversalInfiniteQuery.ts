import { useInfiniteQuery } from "@tanstack/react-query";
import api from "@/lib/api/axios";
import { PageMeta } from "@echo/shared";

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

export function useUniversalInfiniteQuery<T>(
  queryKey: string[],
  endpoint: string,
  limit: number = 10,
  options: object = {},
  paginationMode: PaginationMode = "offset",
) {
  return useInfiniteQuery({
    queryKey,
    queryFn: async ({
      pageParam,
    }: {
      pageParam: number | string | undefined;
    }): Promise<OffsetPage<T> | CursorPageResult<T>> => {
      if (paginationMode === "cursor") {
        const cursorParam = pageParam ? `cursor=${encodeURIComponent(String(pageParam))}&` : "";
        const { data } = await api.get(`${endpoint}?${cursorParam}limit=${limit}`);
        return {
          mode: "cursor",
          items: (data.items as T[]) ?? [],
          nextCursor: (data.nextCursor as string | null) ?? null,
          hasMore: Boolean(data.hasMore),
        };
      }

      const { data } = await api.get(`${endpoint}?page=${pageParam}&limit=${limit}`);
      const items = (Object.values(data).find(Array.isArray) as T[]) ?? [];
      return {
        mode: "offset",
        items,
        pagination: data.pagination as PageMeta,
      };
    },
    ...options,
    getNextPageParam: (lastPage: OffsetPage<T> | CursorPageResult<T>) =>
      lastPage.mode === "cursor"
        ? (lastPage.hasMore ? lastPage.nextCursor : undefined)
        : lastPage.pagination.hasNextPage
          ? lastPage.pagination.currentPage + 1
          : undefined,
    initialPageParam: paginationMode === "cursor" ? undefined : 1,
  });
}
