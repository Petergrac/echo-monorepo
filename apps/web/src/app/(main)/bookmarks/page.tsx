import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { Post } from "@/types/post";
import BookmarksClient from "./BookmarksClient";

export default async function BookmarksPage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<Post>(
      queryClient,
      ["bookmarks"],
      "/engagement/me/bookmarks",
      15,
    );
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <BookmarksClient />
    </HydrationBoundary>
  );
}
