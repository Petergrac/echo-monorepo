"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api/axios";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { AdminPost } from "@/types/admin";

const QUERY_KEY = ["admin", "posts"];

function errorMessage(e: unknown, fallback: string): string {
  if (e && typeof e === "object" && "response" in e) {
    const response = (e as { response?: { data?: { message?: string } } }).response;
    if (response?.data?.message) return response.data.message;
  }
  return fallback;
}

function usePostMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });

  const hide = useMutation({
    mutationFn: (id: string) => api.delete(`admin/posts/${id}`),
    onSuccess: () => {
      toast.success("Post hidden (restorable)");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not hide post")),
  });

  const restore = useMutation({
    mutationFn: (id: string) => api.post(`admin/posts/${id}/restore`),
    onSuccess: () => {
      toast.success("Post restored");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not restore post")),
  });

  const purge = useMutation({
    mutationFn: (id: string) => api.delete(`admin/posts/${id}/purge`),
    onSuccess: () => {
      toast.success("Post permanently deleted");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not purge post")),
  });

  return { hide, restore, purge };
}

function PostRow({ post }: { post: AdminPost }) {
  const { hide, restore, purge } = usePostMutations();
  const isHidden = !!post.deletedAt;

  return (
    <div className="flex items-start gap-3 border-b py-3">
      <div className="flex-1 min-w-0">
        <p className="text-sm">
          <span className="font-medium">@{post.author?.username}</span>{" "}
          {isHidden && <Badge variant="destructive">Hidden</Badge>}
        </p>
        <p className="text-sm text-muted-foreground line-clamp-2">{post.content}</p>
        <div className="flex gap-3 text-xs text-muted-foreground mt-1">
          <span>{post.likeCount} likes</span>
          <span>{post.replyCount} replies</span>
          <span>{post.repostCount} reposts</span>
        </div>
      </div>

      <div className="flex gap-2 shrink-0">
        {isHidden ? (
          <Button size="sm" variant="outline" onClick={() => restore.mutate(post.id)}>
            Restore
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => hide.mutate(post.id)}>
            Hide
          </Button>
        )}

        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="destructive">
              Purge
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Permanently delete this post?</DialogTitle>
              <DialogDescription>
                Admin-only. This hard-deletes the row and queues its media for deletion from
                Cloudinary — it cannot be restored, unlike &quot;Hide&quot;.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="destructive" onClick={() => purge.mutate(post.id)}>
                Permanently delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}

export default function AdminPostsClient() {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useUniversalInfiniteQuery<AdminPost>(QUERY_KEY, "admin/posts", 20, {}, "cursor");

  const posts = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-3">
      {isLoading && <p className="text-sm text-muted-foreground">Loading posts…</p>}

      <div>
        {posts.map((post) => (
          <PostRow key={post.id} post={post} />
        ))}
      </div>

      {hasNextPage && (
        <Button
          variant="outline"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
        >
          {isFetchingNextPage ? "Loading…" : "Load more"}
        </Button>
      )}
    </div>
  );
}
