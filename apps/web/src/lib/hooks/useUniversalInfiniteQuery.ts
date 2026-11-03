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
  /** Extra, already-encoded `key=value` query params (e.g. admin audit-log filters) —
   * appended alongside cursor/page/limit, never interpolated raw into a URL string. */
  extraParams: Record<string, string | undefined> = {},
) {
  const extraQuery = Object.entries(extraParams)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`)
    .join("&");
  const extraSuffix = extraQuery ? `&${extraQuery}` : "";

  return useInfiniteQuery({
    queryKey: [...queryKey, extraQuery],
    queryFn: async ({
      pageParam,
    }: {
      pageParam: number | string | undefined;
    }): Promise<OffsetPage<T> | CursorPageResult<T>> => {
      if (paginationMode === "cursor") {
        const cursorParam = pageParam ? `cursor=${encodeURIComponent(String(pageParam))}&` : "";
        const { data } = await api.get(`${endpoint}?${cursorParam}limit=${limit}${extraSuffix}`);
        return {
          mode: "cursor",
          items: (data.items as T[]) ?? [],
          nextCursor: (data.nextCursor as string | null) ?? null,
          hasMore: Boolean(data.hasMore),
        };
      }

      const { data } = await api.get(
        `${endpoint}?page=${pageParam}&limit=${limit}${extraSuffix}`,
      );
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
