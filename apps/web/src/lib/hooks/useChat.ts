import { useChatStore } from "@/stores/chat-store";
import { useEffect, useCallback, useRef, useState } from "react";
import { useConversations, useSendMessage } from "./api/chat";
import { ChatMessage, ChatType, Conversation } from "@/types/chat";
import { useCurrentUser } from "@/stores/useStore";
import { mapConversation } from "@/lib/mapper";
import { toast } from "sonner";
import { isAxiosError } from "axios";

export const useChat = () => {
  const {
    isConnected,
    conversations,
    activeConversation,
    messages,
    typingUsers,
    setConversations,
    setActiveConversation,
    joinConversation,
    leaveConversation,
    sendMessage: sendMessageSocket,
    retryMessage,
    startTyping: startTypingSocket,
    stopTyping: stopTypingSocket,
    addReaction: addReactionSocket,
    markMessagesRead: markMessagesReadSocket,
  } = useChatStore();
  const user = useCurrentUser();

  const { data: conversationsData, isLoading: loadingConversations } =
    useConversations();
  const { mutateAsync: sendMessageApi } = useSendMessage();

  const typingTimeoutRef = useRef<NodeJS.Timeout>(null);
  const [isTyping, setIsTyping] = useState(false);

  //* Sync conversations from API
  useEffect(() => {
    if (conversationsData?.conversations) {
      setConversations(conversationsData.conversations.map(mapConversation));
    }
  }, [conversationsData, setConversations]);

  //* Get current conversation messages
  const getMessages = useCallback(
    (conversationId: string) => {
      return messages.get(conversationId) || [];
    },
    [messages]
  );

  //* Get typing users for current conversation
  const getTypingUsers = (conversationId: string) => {
    return typingUsers.get(conversationId) || [];
  };

  //* Handle conversation selection. Marking messages read from REST-fetched
  //* history (as opposed to only the socket-populated store, which is empty on
  //* a cold open) is the caller's job — see markVisibleMessagesRead below,
  //* called once the conversation page's `useMessages` query resolves.
  const selectConversation = useCallback(
    (conversation: Conversation) => {
      if (activeConversation?.id) {
        leaveConversation(activeConversation.id);
      }

      setActiveConversation(conversation);
      joinConversation(conversation.id);
    },
    [activeConversation, setActiveConversation, joinConversation, leaveConversation]
  );

  //* Marks whichever of the given messages the current user hasn't read yet.
  //* Called with REST-fetched history on conversation open (a GET must not
  //* mutate read state server-side, so the client does this explicitly).
  const markVisibleMessagesRead = useCallback(
    (conversationId: string, visibleMessages: ChatMessage[]) => {
      if (!user) return;
      const unreadIds = visibleMessages
        .filter((msg) => msg.sender.id !== user.id && !msg.readBy?.includes(user.id))
        .map((msg) => msg.id);
      if (unreadIds.length > 0) {
        markMessagesReadSocket(conversationId, unreadIds);
      }
    },
    [markMessagesReadSocket, user]
  );

  //* Send message with both socket and API
  const sendMessage = useCallback(
    async (
      content: string,
      type: ChatType = "text",
      replyTo: ChatMessage | null,
      file?: File,
      onProgress?: (percent: number) => void
    ) => {
      if (!activeConversation) return;

      if (file) {
        //* Use API for file upload
        try {
          await sendMessageApi({
            conversationId: activeConversation.id,
            content,
            type,
            replyToId: replyTo?.id,
            file,
            onProgress,
          });
        } catch (error) {
          console.error("Failed to send message:", error);
          const serverMessage = isAxiosError(error)
            ? (error.response?.data as { message?: string } | undefined)
                ?.message
            : undefined;
          toast.error(serverMessage || "Failed to send message");
        }
      } else {
        //* Use socket for text messages
        if (user) {
          sendMessageSocket(
            activeConversation.id,
            content,
            type,
            {
              id: user?.id,
              username: user?.username,
              avatar: user?.avatar,
            },
            replyTo
          );
        }
      }
      //* Stop typing
      setIsTyping(false);
      stopTypingSocket(activeConversation.id);
    },
    [
      activeConversation,
      sendMessageSocket,
      sendMessageApi,
      stopTypingSocket,
      user,
    ]
  );

  //* Typing handlers
  const handleTyping = useCallback(() => {
    if (!activeConversation || !isTyping) return;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(false);
      stopTypingSocket(activeConversation.id);
    }, 3000);
  }, [activeConversation, isTyping, stopTypingSocket]);

  const startTyping = useCallback(() => {
    if (!activeConversation) return;

    if (!isTyping) {
      setIsTyping(true);
      startTypingSocket(activeConversation.id);
    }

    handleTyping();
  }, [activeConversation, isTyping, startTypingSocket, handleTyping]);

  //* Check if user is online

  return {
    //* State
    isConnected,
    conversations,
    activeConversation,
    getMessages,
    getTypingUsers,
    loadingConversations,

    //* Actions
    selectConversation,
    markVisibleMessagesRead,
    sendMessage,
    startTyping,
    stopTyping: () => {
      if (activeConversation) {
        setIsTyping(false);
        stopTypingSocket(activeConversation.id);
      }
    },
    addReaction: addReactionSocket,
    markMessagesRead: markMessagesReadSocket,
    retryMessage,
  };
};
