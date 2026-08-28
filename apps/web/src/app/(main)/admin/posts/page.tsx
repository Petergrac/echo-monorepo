import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import type { AdminPost } from "@/types/admin";
import AdminPostsClient from "./AdminPostsClient";

export default async function AdminPostsPage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<AdminPost>(
      queryClient,
      ["admin", "posts"],
      "/admin/posts",
      20,
      "cursor",
    );
  } catch {
    // best-effort SSR prefetch
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AdminPostsClient />
    </HydrationBoundary>
  );
}
