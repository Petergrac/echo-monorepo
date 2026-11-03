import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../api/axios";
import { useUniversalInfiniteQuery } from "../useUniversalInfiniteQuery";
import { uploadMediaFile } from "@/lib/upload/uploadMedia";
import {
  ApiConversation,
  ChatMessage,
  Conversation,
  ConversationsPage,
} from "@/types/chat";
import { mapConversation, mapConversationsPage } from "@/lib/mapper";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { removeMessage } from "@/lib/chat/messages-cache";
interface UpdateConversationType {
  name?: string;
  avatar?: string;
  notificationsEnabled?: boolean;
}
//* Conversation endpoints
export const useConversations = (page = 1, limit = 50) => {
  return useQuery<ConversationsPage>({
    queryKey: ["conversations", page, limit],
    queryFn: async () => {
      const { data } = await api.get(
        `chat/conversations?page=${page}&limit=${limit}`,
      );
      //* Cache stores the UI shape, so socket patches and the REST refetch agree.
      return mapConversationsPage(
        data as {
          conversations: ApiConversation[];
          pagination: ConversationsPage["pagination"];
        },
      );
    },
  });
};

export const useConversation = (id: string) => {
  return useQuery<Conversation>({
    queryKey: ["conversation", id],
    queryFn: async () => {
      const { data } = await api.get(`chat/conversations/${id}`);
      return mapConversation(data as ApiConversation);
    },
    enabled: !!id,
  });
};

export const useCreateConversation = () => {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (data: {
      participantIds: string[];
      name?: string;
      type: "direct" | "group";
    }) => {
      try {
        const response = await api.post("chat/conversations", data);
        return response.data;
      } catch (error) {
        throw error;
      }
    },
    onSuccess: (data: Conversation) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      router.push(`/messages/${data.id}`);
    },
    onError: (error) => {
      console.error("Error creating conversation:", error);
    },
  });
};

export const useUpdateConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: UpdateConversationType;
    }) => {
      const response = await api.patch(`chat/conversations/${id}`, data);
      return response.data;
    },
    onSuccess: (variables) => {
      queryClient.invalidateQueries({
        queryKey: ["conversation", variables.id],
      });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
};

export const useLeaveConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const response = await api.delete(`chat/conversations/${id}/leave`);
      return response.data;
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.removeQueries({ queryKey: ["conversation", id] });
    },
  });
};

//* Message endpoints
export const useMessages = (conversationId: string, limit = 50) => {
  return useUniversalInfiniteQuery<ChatMessage>(
    ["messages", conversationId],
    `chat/conversations/${conversationId}/messages`,
    limit,
    {
      enabled: !!conversationId,
    },
    "cursor",
  );
};

export const useSendMessage = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      content,
      type = "text",
      replyToId,
      file,
      onProgress,
      clientMessageId,
      signal,
    }: {
      conversationId: string;
      content: string;
      type?: string;
      replyToId?: string;
      file?: File;
      onProgress?: (percent: number) => void;
      clientMessageId?: string;
      signal?: AbortSignal;
    }) => {
      //* Upload the attachment directly to Cloudinary first, then send metadata-only JSON
      const media = file
        ? await uploadMediaFile("chat", file, onProgress, signal)
        : undefined;

      const response = await api.post(
        `chat/conversations/${conversationId}/messages`,
        {
          content,
          type,
          replyToId,
          media: media ? { publicId: media.publicId } : undefined,
          clientMessageId,
        },
        { signal },
      );
      return response.data;
    },
    //* `useChat` reconciles the returned message into the cache itself, so only the
    //* denormalized conversation preview needs a refetch.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
};

export const useEditMessage = (conversationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      messageId,
      content,
    }: {
      messageId: string;
      content: string;
    }) => {
      try {
        const response = await api.patch(`chat/messages/${messageId}`, {
          content,
        });
        return response.data;
      } catch (error) {
        throw error;
      }
    },
    onSuccess: () => {
      toast.success("Message updated successfully");
      //* The old `["conversations", conversationId]` key matched no cached entry
      //* (the list is keyed by page/limit) — the edit also changes the preview.
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({
        queryKey: ["messages", conversationId],
      });
    },
    onError: (error: { response: { data: { message: string } } }) => {
      toast.error(error?.response?.data?.message);
    },
  });
};

export const useDeleteMessage = (conversationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      messageId,
      forEveryone = false,
    }: {
      messageId: string;
      conversationId: string;
      forEveryone?: boolean;
    }) => {
      const response = await api.delete(`chat/messages/${messageId}`, {
        params: { forEveryone },
      });
      return response.data;
    },
    onSuccess: (data, variables) => {
      toast.success(data.message);
      if (variables.forEveryone) {
        //* No local cache patch here — the backend broadcasts `message_deleted`
        //* to the whole room (including the deleter's own sockets), and
        //* chat-store's handler turns it into a tombstone. Refetching the whole
        //* message page too would just be a redundant round-trip.
      } else {
        //* "Delete for me" only affects this user's own view — nothing to
        //* broadcast, so apply it to the local cache directly instead of
        //* invalidating (and refetching) the whole message list for one row.
        removeMessage(conversationId, variables.messageId);
      }
      //* The conversation list's `lastMessage` preview is a separate denormalized
      //* read that isn't touched by the per-message cache update above.
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
    },
  });
};

export const useAddReaction = () => {
  return useMutation({
    mutationFn: async ({
      messageId,
      emoji,
    }: {
      messageId: string;
      emoji: string;
    }) => {
      const response = await api.post(`chat/messages/${messageId}/reactions`, {
        emoji,
      });
      return response.data;
    },
  });
};

export const useMarkAsRead = () => {
  return useMutation({
    mutationFn: async ({
      conversationId,
      messageIds,
    }: {
      conversationId: string;
      messageIds: string[];
    }) => {
      const response = await api.post(
        `chat/conversations/${conversationId}/read`,
        { messageIds },
      );
      return response.data;
    },
  });
};
