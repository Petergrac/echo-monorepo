import { useInfiniteQuery } from "@tanstack/react-query";
import api from "@/lib/api/axios";
import { PageMeta } from "@echo/shared";

export function useUniversalInfiniteQuery<T>(
  queryKey: string[],
  endpoint: string,
  limit: number = 10,
  options: object = {},
) {
  return useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam = 1 }) => {
      try {
        const { data } = await api.get(
          `${endpoint}?page=${pageParam}&limit=${limit}`,
        );
        const items = (Object.values(data).find(Array.isArray) as T[]) ?? [];
        return {
          items,
          pagination: data.pagination as PageMeta,
        };
      } catch (error) {
        throw error;
      }
    },
    ...options,
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage
        ? lastPage.pagination.currentPage + 1
        : undefined,
    initialPageParam: 1,
  });
}
