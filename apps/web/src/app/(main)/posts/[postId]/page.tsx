import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { serverApi } from "@/lib/server/api";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { PostReply } from "@/types/reply";
import PostDetailClient from "./PostDetailClient";

interface PostDetailPageProps {
  params: Promise<{ postId: string }>;
}

export default async function PostDetailPage({ params }: PostDetailPageProps) {
  const { postId } = await params;
  const queryClient = new QueryClient();

  try {
    await queryClient.prefetchQuery({
      queryKey: ["posts", postId],
      queryFn: () => serverApi.get(`/posts/${postId}`),
    });
    await prefetchUniversalInfiniteQuery<PostReply>(
      queryClient,
      ["replies", postId],
      `/engagement/posts/${postId}/replies`,
    );
  } catch {
    // best-effort — client hooks fetch on their own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PostDetailClient postId={postId} />
    </HydrationBoundary>
  );
}
