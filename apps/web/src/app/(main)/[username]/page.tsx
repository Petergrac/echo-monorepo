"use client";
import { Post } from "@/types/post";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import InfiniteScrollTrigger from "@/components/shared/infiniteScrollTrigger";
import { toast } from "sonner";
import PostDetailLoader from "@/components/post/post-detail/PostDetailLoader";
import PostCard from "@/components/post/feed/PostCard";
import { useParams } from "next/navigation";
import { useCurrentUser } from "@/stores/useStore";

export default function UserPosts() {
  const user = useCurrentUser();
  //* 1. Use the Universal Hook
  const { username } = useParams() as { username: string };
  const isCurrentUser = user?.username === username;
  const {
    data,
    isLoading,
    error,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useUniversalInfiniteQuery<Post>(
    ["posts", username], //* Unique key per feed type
    `posts/user/${username}`,
    20,
    {},
    "cursor"
  );

  //* 2. Flatten the nested pages into a single array
  const rawPosts = data?.pages.flatMap((page) => page.items) ?? [];

  //* 3. Deduplicate by post ID
  const allPosts = Array.from(
    new Map(rawPosts.map((post) => [post.id, post])).values()
  );
  //* Handle Initial Loading State
  if (isLoading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <PostDetailLoader key={i} />
        ))}
      </div>
    );
  }

  //* Handle Error State
  if (isError) {
    if (error.message === "AxiosError: Request failed with status code 429")
      toast.error("Too many requests, Try again after one minute");
    return (
      <div className="text-center py-10">
        <p className="text-red-500 mb-2">Failed to load posts</p>
        <button
          onClick={() => refetch()}
          className="text-sky-500 hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }

  //* Handle Empty State
  if (!allPosts.length) {
    return (
      <div className="text-center py-10 text-gray-500">
        {isCurrentUser
          ? "You haven't posted anything yet"
          : `${username} hasn't posted anything yet`}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/*//* 3. Render the flattened list */}
      {allPosts.map((post) => (
        <div
          key={post.id}
          className="cursor-pointer hover:opacity-95 transition-opacity"
        >
          <PostCard post={post} />
        </div>
      ))}

      {/*//*  4. The Observable Trigger for Infinite Scroll */}
      <InfiniteScrollTrigger
        hasNextPage={hasNextPage}
        fetchNextPage={fetchNextPage}
        isFetchingNextPage={isFetchingNextPage}
      />
    </div>
  );
}
