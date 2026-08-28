import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { Post } from "@/types/post";
import HashTagClient from "./HashTagClient";

interface HashTagPageProps {
  params: Promise<{ tag: string }>;
}

export default async function HashTagPage({ params }: HashTagPageProps) {
  const { tag } = await params;
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<Post>(
      queryClient,
      ["hashtags", tag],
      `/hashtags/${tag}/posts`,
      15,
    );
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HashTagClient tag={tag} />
    </HydrationBoundary>
  );
}
