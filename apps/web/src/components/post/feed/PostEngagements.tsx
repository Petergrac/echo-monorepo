"use client";

import { SetStateAction, useState } from "react";
import {
  MessageCircle,
  Repeat2,
  Heart,
  Bookmark,
  Share,
  BarChart3,
  PenIcon,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api/axios";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../ui/dropdown-menu";
import AutoResizeTextarea from "../create-post/AutoResizeTextArea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  isPostQuery,
  patchCachedPost,
  restoreCachedPosts,
  type EngagementAction,
} from "@/lib/optimistic/postEngagement";

interface PostEngagementsProps {
  postId: string;
  stats: {
    likeCount: number;
    replyCount: number;
    repostCount: number;
    bookmarkCount?: number;
    viewCount?: number;
  };
  initialStatus?: {
    hasLiked: boolean;
    hasReposted: boolean;
    hasBookmarked: boolean;
    hasReplied: boolean;
  };
  quote: string | null;
  setQuote: React.Dispatch<SetStateAction<string | null>>;
}

type ActionType = "hasLiked" | "hasReposted" | "hasBookmarked" | "hasReplied";

interface StatusState {
  hasLiked: boolean;
  hasReposted: boolean;
  hasBookmarked: boolean;
  hasReplied: boolean;
}

interface EngagementVariables {
  action: EngagementAction;
  /** The flag value being applied optimistically, i.e. what the post will be after this call. */
  active: boolean;
  content?: string | null;
}

interface ActionItem {
  id: string;
  icon: LucideIcon;
  label: string;
  color: string;
  activeColor?: string;
  count?: number;
  showCount: boolean;
  countLabel?: string;
  onClick?: () => void;
  active?: boolean;
  action?: EngagementAction;
}

const ACTION_BY_TYPE = {
  hasLiked: "like",
  hasReposted: "repost",
  hasBookmarked: "bookmark",
} as const;

export default function PostEngagement({
  postId,
  stats,
  quote,
  setQuote,
  initialStatus = {
    hasLiked: false,
    hasReposted: false,
    hasBookmarked: false,
    hasReplied: false,
  },
}: PostEngagementsProps) {
  const [quoteOpen, setQuoteOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();

  //* Both the icon state and the counts read straight from the cached post. The
  //* mutation below patches that cache before the request goes out, so they change
  //* together, immediately — no local mirror state to drift out of sync.
  const status: StatusState = {
    hasLiked: initialStatus.hasLiked,
    hasReposted: initialStatus.hasReposted,
    hasBookmarked: initialStatus.hasBookmarked,
    hasReplied: initialStatus.hasReplied,
  };
  const counts = stats;

  const formatCount = (count: number): string => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
    return count.toString();
  };

  //* Generic mutation for all post actions
  const actionMutation = useMutation({
    mutationFn: ({ action, content }: EngagementVariables) => {
      return api.post(`/engagement/posts/${postId}/${action}`, {
        ...(content && { content }),
      });
    },

    //* Flip the flag and its counter in every cached copy of this post (feeds,
    //* bookmarks, hashtag pages, search, the post detail view) before awaiting the
    //* server, and keep the replaced data in case it fails.
    onMutate: async ({ action, active }) => {
      await queryClient.cancelQueries({ predicate: isPostQuery });
      return patchCachedPost(queryClient, postId, action, active);
    },

    onError: (error, variables, snapshot) => {
      if (snapshot) restoreCachedPosts(queryClient, snapshot);
      toast.error(`Failed to ${variables.action} post. ${error.message}`);
    },

    onSuccess: (_, variables) => {
      const actionLabels = {
        like: variables.active ? "Post liked" : "Post disliked",
        bookmark: variables.active ? "Post bookmarked" : "Post unbookmarked",
        repost: variables.active ? "Post reposted" : "Repost deleted",
      };
      toast.success(actionLabels[variables.action]);
    },

    onSettled: (_, __, variables) => {
      //* Reconcile with the server once the request has landed. Bookmark lists only
      //* need it for bookmark changes — liking a post cannot add or remove one.
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      queryClient.invalidateQueries({ queryKey: ["hashtags"] });
      if (variables.action === "bookmark") {
        queryClient.invalidateQueries({ queryKey: ["bookmarks"] });
      }
    },
  });

  const isPending = (action: EngagementAction) =>
    actionMutation.isPending && actionMutation.variables?.action === action;

  const handleAction = (action: ActionType, content?: string | null) => {
    if (action === "hasReplied") {
      router.push(`/posts/${postId}`);
      return;
    }

    actionMutation.mutate({
      action: ACTION_BY_TYPE[action],
      active: !status[action],
      content,
    });
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({
        title: "Check out this post",
        url: `${window.location.origin}/post/${postId}`,
      });
    } else {
      navigator.clipboard.writeText(`${window.location.origin}/post/${postId}`);
      toast.success("Link copied to clipboard!");
    }
  };

  const actionItems: ActionItem[] = [
    {
      id: "reply",
      icon: MessageCircle,
      label: "Reply",
      color: "text-gray-500 hover:text-sky-500 hover:bg-sky-500/10",
      activeColor: "text-sky-500 bg-sky-500/10",
      count: counts.replyCount,
      showCount: true,
      onClick: () => router.push(`/posts/${postId}`),
      active: status.hasReplied,
    },
    {
      id: "repost",
      icon: Repeat2,
      label: "Repost",
      color: "text-gray-500 hover:text-green-500 hover:bg-green-500/10",
      activeColor: "text-green-500 bg-green-500/10",
      count: counts.repostCount,
      showCount: true,
      active: status.hasReposted,
      action: "repost",
    },
    {
      id: "like",
      icon: Heart,
      label: "Like",
      color: "text-gray-500 hover:text-red-500 hover:bg-red-500/10",
      activeColor: "text-red-500 bg-red-500/10",
      onClick: () => handleAction("hasLiked"),
      count: counts.likeCount,
      showCount: true,
      active: status.hasLiked,
      action: "like",
    },
    {
      id: "bookmark",
      icon: Bookmark,
      label: "Bookmark",
      color: "text-gray-500 hover:text-yellow-500 hover:bg-yellow-500/10",
      activeColor: "text-yellow-500 bg-yellow-500/10",
      onClick: () => handleAction("hasBookmarked"),
      showCount: false,
      active: status.hasBookmarked,
      action: "bookmark",
    },
    {
      id: "share",
      icon: Share,
      label: "Share",
      color: "text-gray-500 hover:text-blue-500 hover:bg-blue-500/10",
      onClick: handleShare,
      showCount: false,
    },
    {
      id: "analytics",
      icon: BarChart3,
      label: "Analytics",
      color: "text-gray-500 hover:text-purple-500 hover:bg-purple-500/10",
      count: counts.viewCount,
      showCount: true,
      countLabel: "Views",
    },
  ];

  return (
    <div className="flex items-center justify-between pt-3 px-5">
      {actionItems.map((item) => {
        const pending = item.action ? isPending(item.action) : false;

        if (item.id === "repost") {
          return (
            <DropdownMenu key={item.id}>
              <DropdownMenuTrigger asChild>
                <button
                  disabled={pending}
                  className={`group flex items-center space-x-2 p-2 rounded-full transition-colors ${
                    item.activeColor && item.active
                      ? item.activeColor
                      : item.color
                  } ${pending ? "opacity-50 cursor-not-allowed" : ""}`}
                  title={item.label}
                >
                  <item.icon
                    className={`w-5 h-5 transition-transform group-hover:scale-110 ${
                      item.active ? "fill-current" : ""
                    }`}
                  />
                  {item.showCount && item.count !== undefined && (
                    <span
                      className={`text-sm font-medium ${
                        item.active
                          ? "opacity-100"
                          : "opacity-70 group-hover:opacity-100"
                      }`}
                    >
                      {formatCount(item.count)}
                    </span>
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  onClick={() => handleAction("hasReposted")}
                  disabled={pending}
                >
                  <div className="flex gap-2">
                    <Repeat2 />
                    <p>Repost</p>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    if (!item.active) setQuoteOpen(true);
                  }}
                  className="flex gap-2 items-center"
                  disabled={item.active || pending}
                >
                  <PenIcon />
                  <p>Quote</p>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        }

        return (
          <button
            key={item.id}
            onClick={item.onClick}
            disabled={pending}
            className={`group flex items-center space-x-2 p-2 rounded-full transition-colors ${
              item.active && item.activeColor ? item.activeColor : item.color
            } ${pending ? "opacity-50 cursor-not-allowed" : ""}`}
            title={item.label}
          >
            <div className="relative">
              <item.icon
                className={`w-5 h-5 transition-transform group-hover:scale-110 ${
                  item.active ? "fill-current" : ""
                }`}
              />
              {item.active && item.id === "like" && (
                <div className="absolute inset-0 bg-red-500/20 rounded-full animate-ping" />
              )}
            </div>

            {item.showCount && item.count !== undefined && (
              <span
                className={`text-sm font-medium ${
                  item.active
                    ? "opacity-100"
                    : "opacity-70 group-hover:opacity-100"
                }`}
              >
                {item.id === "analytics" && item.countLabel ? (
                  <>
                    <span>{formatCount(item.count)}</span>
                    <span className="ml-1 text-xs opacity-70">
                      {item.countLabel}
                    </span>
                  </>
                ) : (
                  formatCount(item.count)
                )}
              </span>
            )}
          </button>
        );
      })}

      {/* Quote Dialog */}
      <Dialog open={quoteOpen} onOpenChange={setQuoteOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Quote Post</DialogTitle>
          </DialogHeader>

          <AutoResizeTextarea
            value={quote ?? ""}
            onChange={setQuote}
            placeholder="Add your thoughts"
            rows={3}
            className="text-base"
          />

          <div className="flex justify-end gap-2 mt-4">
            <button
              onClick={() => setQuoteOpen(false)}
              disabled={isPending("repost")}
              className="text-sm text-gray-500 disabled:opacity-50"
            >
              Cancel
            </button>

            <button
              onClick={() => {
                if (quote?.trim()) {
                  handleAction("hasReposted", quote);
                  setQuoteOpen(false);
                } else {
                  toast.warning("Quote cannot be empty");
                }
              }}
              disabled={!quote?.trim() || isPending("repost")}
              className="px-4 py-1 rounded-full bg-green-500 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
            >
              {isPending("repost") ? "Posting..." : "Quote"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
