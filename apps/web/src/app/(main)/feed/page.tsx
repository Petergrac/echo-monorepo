import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { Post } from "@/types/post";
import FeedClient from "./FeedClient";

export default async function FeedPage() {
  const queryClient = new QueryClient();

  //* Best-effort SSR prefetch: on failure (e.g. transient backend hiccup) we
  //* simply skip hydration and let the client hook fetch itself, same as
  //* before this page was converted — never turn a prefetch failure into a
  //* 500 for the whole page.
  try {
    await prefetchUniversalInfiniteQuery<Post>(
      queryClient,
      ["posts", "forYou"],
      "/posts/feed/for-you",
      20,
      "cursor",
    );
  } catch {
    // handled by the fallback above
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <FeedClient />
    </HydrationBoundary>
  );
}
