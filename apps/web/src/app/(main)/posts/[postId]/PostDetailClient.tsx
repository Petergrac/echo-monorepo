"use client";
import BackBar from "@/components/post/post-detail/Back-Bar";
import CommentSection from "@/components/post/post-detail/CommentSection";
import PostDetailLoader from "@/components/post/post-detail/PostDetailLoader";
import ReplyCompose from "@/components/post/post-detail/ReplyCompose";
import ReplyLoader from "@/components/post/post-detail/ReplyLoader";
import PostCard from "@/components/post/feed/PostCard";
import InfiniteScrollTrigger from "@/components/shared/infiniteScrollTrigger";
import api from "@/lib/api/axios";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import { uploadMediaFile } from "@/lib/upload/uploadMedia";
import { PostReply } from "@/types/reply";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

const PostDetailClient = ({ postId }: { postId: string }) => {
  const [, setReplyInput] = useState(false);
  const [value, setValue] = useState("");
  const [media, setMedia] = useState<File | null>(null);
  const queryClient = useQueryClient();

  //* 1.Fetch Single Post
  const {
    data: postDetails,
    isLoading: PostLoading,
    refetch,
    error,
    isError,
  } = useQuery({
    queryKey: ["posts", postId],
    queryFn: async () => {
      const response = await api.get(`posts/${postId}`);
      return response.data;
    },
  });
  //* 2.Fetch paginated replies
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useUniversalInfiniteQuery<PostReply>(
      ["replies", postId as string],
      `engagement/posts/${postId}/replies`
    );
  //* Mutate main reply
  const replyMutation = useMutation({
    mutationFn: async () => {
      //* Bytes go straight to Cloudinary; the API only accepts the verified publicId.
      const mediaMeta = media
        ? [{ publicId: (await uploadMediaFile("post", media)).publicId }]
        : undefined;
      return api.post(`engagement/posts/${postId}/reply`, {
        content: value,
        media: mediaMeta,
      });
    },
    onSuccess: () => {
      setValue("");
      setMedia(null);
      toast.success("Comment successful");
      queryClient.invalidateQueries({
        queryKey: ["posts", postId],
      });
      queryClient.invalidateQueries({
        queryKey: ["replies", postId],
      });
    },
    onError: () => {
      toast.error("Failed to comment");
    },
  });
  //* Handle Loading state
  if (PostLoading)
    return (
      <>
        <PostDetailLoader />
        {[1, 2, 3, 4].map((i) => (
          <ReplyLoader key={i} />
        ))}
      </>
    );
  //* Handle Error
  if (isError) {
    toast.error(error.message);
  }
  const allReplies = data?.pages.flatMap((page) => page.items) ?? [];
  if (!postDetails && !PostLoading)
    return (
      <div className="flex flex-col w-full items-center">
        <p className="text-center pt-30 w-full text-gray-300">
          Post not found.
        </p>
        <p
          className="text-center p-1 mt-2 bg-sky-500 cursor-pointer border rounded-sm"
          onClick={() =>refetch()}
        >
          Reload
        </p>
      </div>
    );
  return (
    <>
      <BackBar type="Post" />
      <div className="my-9" />
      <PostCard post={postDetails} />
      <ReplyCompose
        value={value}
        setValue={setValue}
        setMedia={setMedia}
        setReplyInput={setReplyInput}
        placeholder="Comment this reply"
        media={media}
        handleSubmit={() => replyMutation.mutate()}
      />
      <CommentSection topLevelReplies={allReplies} />
      <InfiniteScrollTrigger
        hasNextPage={hasNextPage}
        fetchNextPage={fetchNextPage}
        isFetchingNextPage={isFetchingNextPage}
      />
    </>
  );
};

export default PostDetailClient;
