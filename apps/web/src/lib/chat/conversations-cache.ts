import { queryClient } from "@/lib/queryClient";
import { ChatMessage, Conversation, ConversationsPage } from "@/types/chat";

export const conversationsQueryKey = ["conversations"] as const;

/** Prefix-matched: entries are cached per page/limit (`["conversations", 1, 50]`),
 *  and a live event must reach whichever one is currently rendered. */
function mutate(updater: (conversations: Conversation[]) => Conversation[]) {
  queryClient.setQueriesData<ConversationsPage>(
    { queryKey: conversationsQueryKey },
    (old) => {
      if (!old?.conversations) return old;
      return { ...old, conversations: updater(old.conversations) };
    },
  );
}

function sortByNewest(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort(
    (a, b) =>
      new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
  );
}

/** Moves a live message into the list preview — previously a Zustand mirror that a
 *  background `["conversations"]` refetch could overwrite with stale data. */
export function applyLiveMessage(
  conversationId: string,
  message: ChatMessage,
) {
  mutate((conversations) =>
    sortByNewest(
      conversations.map((c) =>
        c.id === conversationId
          ? { ...c, lastMessage: message, lastMessageAt: message.createdAt }
          : c,
      ),
    ),
  );
}

export function applyEditedMessage(
  conversationId: string,
  message: ChatMessage,
) {
  mutate((conversations) =>
    conversations.map((c) =>
      c.id === conversationId && c.lastMessage?.id === message.id
        ? { ...c, lastMessage: message }
        : c,
    ),
  );
}

export function setUnreadCount(conversationId: string, count: number) {
  mutate((conversations) =>
    conversations.map((c) =>
      c.id === conversationId ? { ...c, unreadCount: count } : c,
    ),
  );
}

export function incrementUnread(conversationId: string) {
  mutate((conversations) =>
    conversations.map((c) =>
      c.id === conversationId ? { ...c, unreadCount: c.unreadCount + 1 } : c,
    ),
  );
}
