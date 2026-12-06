import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { normalizeUsername } from "@/lib/routes";
import { Post } from "@/types/post";
import UserPostsClient from "./UserPostsClient";

interface UserProfilePageProps {
  params: Promise<{ username: string }>;
}

export default async function UserProfilePage({ params }: UserProfilePageProps) {
  const { username } = await params;
  const name = normalizeUsername(username);
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<Post>(
      queryClient,
      ["posts", name],
      `/posts/user/${name}`,
      20,
      "cursor",
    );
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UserPostsClient username={name} />
    </HydrationBoundary>
  );
}
