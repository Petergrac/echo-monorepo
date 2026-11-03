import { useChatStore } from "@/stores/chat-store";
import { useCallback, useRef, useState } from "react";
import { useConversations, useSendMessage } from "./api/chat";
import { ApiMessage, ChatMessage, ChatType, Conversation } from "@/types/chat";
import { useCurrentUser } from "@/stores/useStore";
import { mapMessage } from "@/lib/mapper";
import { toast } from "sonner";
import { isAxiosError } from "axios";
import {
  upsertMessage,
  patchMessage,
  removeMessage,
  applyMessagesRead,
} from "@/lib/chat/messages-cache";
import { registerSendController, clearSendController } from "@/lib/chat/send-controllers";
import { createUuid } from "@/lib/uuid";

export const useChat = () => {
  const {
    isConnected,
    activeConversation,
    typingUsers,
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

  //* The query cache is the only copy — socket events patch it in place.
  const conversations = conversationsData?.conversations ?? [];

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
      const unreadIds = visibleMessages.flatMap((msg) =>
        msg.id && msg.sender.id !== user.id && !msg.readBy?.includes(user.id)
          ? [msg.id]
          : [],
      );
      if (unreadIds.length > 0) {
        markMessagesReadSocket(conversationId, unreadIds);
        //* The server's `messages_read` broadcast is sent with `socket.to(...)`,
        //* which excludes the sender's own socket (it's meant for *other*
        //* participants) — so without this, this client's own `readBy` never
        //* gains its own id, `unreadIds` never shrinks, and any unrelated cache
        //* update (a reaction, a new message elsewhere) re-triggers this effect
        //* and re-marks the same messages read every time.
        applyMessagesRead(conversationId, user.id, unreadIds);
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
      file?: File
    ) => {
      if (!activeConversation) return;

      if (file) {
        if (!user) return;
        const conversationId = activeConversation.id;
        //* Idempotency key — also lets the server echo (`new_message`) reconcile
        //* this optimistic bubble instead of leaving a duplicate.
        const clientMessageId = createUuid();
        //* Local object URL so the bubble (with a WhatsApp-style upload-progress
        //* ring on the thumbnail) shows immediately, instead of nothing being
        //* visible between "100% uploaded" and the message actually persisting.
        const objectUrl = URL.createObjectURL(file);

        upsertMessage(conversationId, {
          id: null,
          clientMessageId,
          content,
          type,
          status: "sent",
          sender: { id: user.id, username: user.username, avatar: user.avatar },
          conversationId,
          replyTo,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          reactions: [],
          readBy: [],
          isSending: true,
          uploadProgress: 0,
          media: {
            url: objectUrl,
            publicId: "",
            mimeType: file.type,
            bytes: file.size,
          },
        });

        //* Lets the Cancel affordance on the still-sending bubble (MessageBubble)
        //* actually abort the upload/POST in flight, not just hide the bubble —
        //* registry handoff since the button lives in a different component tree.
        const controller = new AbortController();
        registerSendController(clientMessageId, controller);

        try {
          const saved = await sendMessageApi({
            conversationId,
            content,
            type,
            replyToId: replyTo?.id ?? undefined,
            file,
            clientMessageId,
            signal: controller.signal,
            onProgress: (percent) =>
              patchMessage(conversationId, clientMessageId, {
                uploadProgress: percent,
              }),
          });
          //* The POST response is the only reconciliation the media path gets when
          //* the socket echo doesn't arrive; it matches on `clientMessageId`.
          upsertMessage(conversationId, mapMessage(saved as ApiMessage));
        } catch (error) {
          if (controller.signal.aborted) {
            removeMessage(conversationId, clientMessageId);
          } else {
            console.error("Failed to send message:", error);
            const serverMessage = isAxiosError(error)
              ? (error.response?.data as { message?: string } | undefined)
                  ?.message
              : undefined;
            toast.error(serverMessage || "Failed to send message");
            patchMessage(conversationId, clientMessageId, {
              isSending: false,
              isError: true,
            });
          }
        } finally {
          clearSendController(clientMessageId);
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
