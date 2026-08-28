import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { Post } from "@/types/post";
import ExploreClient from "./ExploreClient";

export default async function ExplorePage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<Post>(
      queryClient,
      ["posts", "for-you"],
      "/posts/feed/for-you",
      20,
      "cursor",
    );
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ExploreClient />
    </HydrationBoundary>
  );
}
