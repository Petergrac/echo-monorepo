import type { InfiniteData } from "@tanstack/react-query";
import type { PageMeta } from "@echo/shared";
import { queryClient } from "@/lib/queryClient";
import { ChatMessage } from "@/types/chat";

/**
 * The TanStack Query cache for `["messages", conversationId]` (see `useMessages`) is
 * the single source of truth for message data — REST history and live socket events
 * both land here. Nothing else (no parallel Zustand map) holds a copy, so a reaction/
 * read-receipt/edit on a message loaded from history is never applied to a copy the
 * screen isn't reading from (see MSG-ARCH-1).
 */
export interface MessagesPage {
  items: ChatMessage[];
  pagination: PageMeta;
}
type MessagesData = InfiniteData<MessagesPage>;

export const messagesQueryKey = (conversationId: string) => [
  "messages",
  conversationId,
];

function mutate(
  conversationId: string,
  updater: (pages: MessagesPage[]) => MessagesPage[],
) {
  queryClient.setQueryData<MessagesData>(
    messagesQueryKey(conversationId),
    (old) => {
      //* No cached history for this conversation (not opened yet, or evicted) —
      //* nothing to merge a live update into; it'll be fetched fresh when opened.
      if (!old) return old;
      return { ...old, pages: updater(old.pages) };
    },
  );
}

/** Finds a message by id (or `clientMessageId`, for reconciling an optimistic send)
 *  across all pages. */
function findMessage(
  pages: MessagesPage[],
  predicate: (m: ChatMessage) => boolean,
): { pageIndex: number; itemIndex: number } | null {
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const itemIndex = pages[pageIndex].items.findIndex(predicate);
    if (itemIndex > -1) return { pageIndex, itemIndex };
  }
  return null;
}

function replaceAt(
  pages: MessagesPage[],
  pageIndex: number,
  itemIndex: number,
  message: ChatMessage,
): MessagesPage[] {
  return pages.map((page, i) =>
    i === pageIndex
      ? {
          ...page,
          items: page.items.map((m, j) => (j === itemIndex ? message : m)),
        }
      : page,
  );
}

function patchAt(
  pages: MessagesPage[],
  pageIndex: number,
  itemIndex: number,
  patch: (m: ChatMessage) => ChatMessage,
): MessagesPage[] {
  return pages.map((page, i) =>
    i === pageIndex
      ? {
          ...page,
          items: page.items.map((m, j) => (j === itemIndex ? patch(m) : m)),
        }
      : page,
  );
}

/**
 * Adds a brand-new message (optimistic send or live socket echo). If a message
 * with the same `id` or `clientMessageId` already exists (the optimistic bubble
 * this is reconciling), it's replaced in place instead of appended — otherwise it's
 * pushed onto the first page, which holds the most recent batch (`getConversationMessages`
 * returns page 1 = newest N messages, oldest→newest within the page; final on-screen
 * order still comes from a chronological sort at render time).
 */
export function upsertMessage(conversationId: string, message: ChatMessage) {
  mutate(conversationId, (pages) => {
    const found = findMessage(
      pages,
      (m) =>
        m.id === message.id ||
        (!!message.clientMessageId &&
          m.clientMessageId === message.clientMessageId),
    );
    if (found) {
      //* The optimistic bubble's media preview was a local blob: URL — release it
      //* now that the server-hosted URL takes over.
      const localUrl = pages[found.pageIndex].items[found.itemIndex].media?.url;
      if (localUrl?.startsWith("blob:")) URL.revokeObjectURL(localUrl);
      return replaceAt(pages, found.pageIndex, found.itemIndex, message);
    }
    if (pages.length === 0) return pages;
    const [first, ...rest] = pages;
    return [{ ...first, items: [...first.items, message] }, ...rest];
  });
}

/** Drops an optimistic message outright — used when a send is cancelled. */
export function removeMessage(conversationId: string, messageId: string) {
  mutate(conversationId, (pages) => {
    const found = findMessage(pages, (m) => m.id === messageId);
    if (!found) return pages;
    const localUrl = pages[found.pageIndex].items[found.itemIndex].media?.url;
    if (localUrl?.startsWith("blob:")) URL.revokeObjectURL(localUrl);
    return pages.map((page, i) =>
      i === found.pageIndex
        ? { ...page, items: page.items.filter((_, j) => j !== found.itemIndex) }
        : page,
    );
  });
}

/** Partial update to a single message already in the cache (e.g. clearing `isSending`). */
export function patchMessage(
  conversationId: string,
  messageId: string,
  updates: Partial<ChatMessage>,
) {
  mutate(conversationId, (pages) => {
    const found = findMessage(pages, (m) => m.id === messageId);
    if (!found) return pages;
    return patchAt(pages, found.pageIndex, found.itemIndex, (m) => ({
      ...m,
      ...updates,
    }));
  });
}

export function getMessage(
  conversationId: string,
  messageId: string,
): ChatMessage | undefined {
  const data = queryClient.getQueryData<MessagesData>(
    messagesQueryKey(conversationId),
  );
  for (const page of data?.pages ?? []) {
    const found = page.items.find((m) => m.id === messageId);
    if (found) return found;
  }
  return undefined;
}

export function applyReactionAdded(
  conversationId: string,
  messageId: string,
  reaction: ChatMessage["reactions"][number],
) {
  mutate(conversationId, (pages) => {
    const found = findMessage(pages, (m) => m.id === messageId);
    if (!found) return pages;
    return patchAt(pages, found.pageIndex, found.itemIndex, (m) => ({
      ...m,
      reactions: [
        //* A user can react with more than one distinct emoji, but never twice
        //* with the same one — drop any stale copy before appending.
        ...(m.reactions ?? []).filter(
          (r) => !(r.userId === reaction.userId && r.emoji === reaction.emoji),
        ),
        reaction,
      ],
    }));
  });
}

export function applyReactionRemoved(
  conversationId: string,
  messageId: string,
  userId: string,
  emoji: string,
) {
  mutate(conversationId, (pages) => {
    const found = findMessage(pages, (m) => m.id === messageId);
    if (!found) return pages;
    return patchAt(pages, found.pageIndex, found.itemIndex, (m) => ({
      ...m,
      reactions: (m.reactions ?? []).filter(
        (r) => !(r.userId === userId && r.emoji === emoji),
      ),
    }));
  });
}

/** Turns a message into a "This message was deleted" tombstone in place — the
 *  bubble stays in the timeline (matching what the server now does) rather than
 *  leaving a gap or requiring a refetch to notice it's gone. */
export function applyMessageDeleted(conversationId: string, messageId: string) {
  patchMessage(conversationId, messageId, {
    content: "",
    media: undefined,
    reactions: [],
    deletedForEveryoneAt: new Date().toISOString(),
  });
}

export function applyMessagesRead(
  conversationId: string,
  userId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return;
  const idSet = new Set(messageIds);
  mutate(conversationId, (pages) =>
    pages.map((page) => ({
      ...page,
      items: page.items.map((m) =>
        idSet.has(m.id) && !m.readBy?.includes(userId)
          ? { ...m, readBy: [...(m.readBy ?? []), userId] }
          : m,
      ),
    })),
  );
}
