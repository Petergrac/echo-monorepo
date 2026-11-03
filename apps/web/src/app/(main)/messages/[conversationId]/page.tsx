"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { MessageInput } from "@/components/chat/MessageInput";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ArrowLeft, MoreVertical, Users } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { useChat } from "@/lib/hooks/useChat";
import {
  useConversation,
  useEditMessage,
  useLeaveConversation,
  useMessages,
} from "@/lib/hooks/api/chat";
import InfiniteScrollTrigger from "@/components/shared/infiniteScrollTrigger";
import { useCurrentUser } from "@/stores/useStore";
import { useChatStore } from "@/stores/chat-store";
import { ChatMessage } from "@/types/chat";
import type { EditMessageState } from "@echo/shared";

export default function ConversationPage() {
  const params = useParams();
  const router = useRouter();
  const conversationId = params.conversationId as string;
  const user = useCurrentUser();
  const {
    activeConversation,
    getTypingUsers,
    selectConversation,
    markVisibleMessagesRead,
    sendMessage,
  } = useChat();
  const {
    getOnlineUsers,
    onlineUsers,
    setActiveConversation,
    leaveConversation: leaveConversationRoom,
  } = useChatStore();

  const {
    data: conversationData,
    isLoading: convLoading,
    isError: convError,
  } = useConversation(conversationId);
  const {
    data: messagesData,
    hasNextPage,
    isLoading,
    isError,
    isFetchingNextPage,
    fetchNextPage,
  } = useMessages(conversationId);
  const { mutate: leaveConversation } = useLeaveConversation();
  const [isParticipantsDialogOpen, setIsParticipantsDialogOpen] =
    useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const [editMessage, setEditMessage] = useState<EditMessageState>(null);
  const [replyToMessage, setReplyToMessage] = useState<ChatMessage | null>(null);
  const editMessageMutation = useEditMessage(conversationId);

  //* Compare ids, not just presence: a stale store entry would make the header and
  //* `sendMessage` (which posts to `activeConversation.id`) use the wrong conversation.
  useEffect(() => {
    if (conversationData && activeConversation?.id !== conversationData.id) {
      selectConversation(conversationData);
    }
    getOnlineUsers();
  }, [
    conversationData,
    activeConversation,
    selectConversation,
    getOnlineUsers,
  ]);

  //* Leaving must clear "active", or messages arriving in this chat while the user
  //* is elsewhere get auto-marked read without ever being on screen.
  useEffect(() => {
    return () => {
      if (useChatStore.getState().activeConversation?.id === conversationId) {
        leaveConversationRoom(conversationId);
        setActiveConversation(null);
      }
    };
  }, [conversationId, leaveConversationRoom, setActiveConversation]);

  //* A GET no longer marks messages read as a side effect (that caused unread
  //* counts to flip back — see the backend's mark-as-read consolidation), so the
  //* client marks whatever history it just fetched read explicitly.
  useEffect(() => {
    if (!messagesData) return;
    markVisibleMessagesRead(
      conversationId,
      messagesData.pages.flatMap((page) => page.items),
    );
  }, [conversationId, messagesData, markVisibleMessagesRead]);

  if (isLoading || convLoading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <p>Loading conversation...</p>
      </div>
    );
  }
  if (isError || convError) {
    return (
      <div className="h-screen flex items-center justify-center text-red-500">
        Error when loading messages
      </div>
    );
  }
  //* Messages live only in the TanStack Query cache now (REST history and live
  //* socket updates both land in the same `["messages", conversationId]` entry —
  //* see lib/chat/messages-cache.ts), so this is the only list to render.
  const allMessages = (messagesData?.pages.flatMap((page) => page.items) || [])
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

  const typingUsers = getTypingUsers(conversationId);

  const handleSend = (content: string, file?: File) => {
    if (editMessage) {
      editMessageMutation.mutate({
        content: content,
        messageId: editMessage.messageId,
      });
      setEditMessage(null);
      setReplyToMessage(null);
    } else {
      sendMessage(content, "text", replyToMessage, file);
      setReplyToMessage(null);
    }
  };

  const handleLeaveConversation = () => {
    if (confirm("Are you sure you want to leave this conversation?")) {
      leaveConversation(conversationId, {
        onSuccess: () => {
          router.push("/messages");
        },
      });
    }
  };

  if (!conversationData && !activeConversation) {
    return (
      <div className="h-screen flex items-center justify-center">
        <p>Loading conversation...</p>
      </div>
    );
  }
  const rawConversation = activeConversation || conversationData;
  const conversation = rawConversation?.participants.map((p) => ({
    ...p,
    isOnline: onlineUsers.has(p.userId),
  })).length
    ? {
        ...rawConversation,
        participants: rawConversation.participants.map((p) => ({
          ...p,
          isOnline: onlineUsers.has(p.userId),
        })),
      }
    : rawConversation;
  if (!conversation && !user) {
    return <div>This conversation does not exist</div>;
  }

  const otherParticipant = conversation?.participants.find(
    (p) => p.user.id !== user?.id
  );

  const replyUser = otherParticipant;

  const isDirectMessage = conversation?.type === "direct";
  return (
    <div className="h-screen flex flex-col">
      {/* Header */}
      <div className="border-b p-4 backdrop-blur-xs bg-background/50 top-0 sticky w-full flex z-20 items-center justify-between">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push("/messages")}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>

          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10">
              {!isDirectMessage ? (
                <AvatarImage
                  src={conversation?.avatar || "https://github.com/shadcn.png"}
                />
              ) : (
                <AvatarImage
                  src={
                    replyUser?.user.avatar || "https://github.com/shadcn.png"
                  }
                />
              )}
              <AvatarFallback>
                {conversation?.name?.charAt(0) || "?"}
              </AvatarFallback>
            </Avatar>

            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">
                  {conversation?.name ||
                    (isDirectMessage && replyUser?.user.username) ||
                    "Unknown"}
                </h2>

                {isDirectMessage && (
                  <Badge variant={replyUser?.isOnline ? "default" : "outline"}>
                    {replyUser?.isOnline ? "Online" : "Offline"}
                  </Badge>
                )}
              </div>

              {typingUsers.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  {typingUsers.map((u) => u.username).join(", ")} is typing...
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isDirectMessage && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsParticipantsDialogOpen(true)}
            >
              <Users className="h-5 w-5" />
            </Button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon">
                <MoreVertical className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => {
                  setIsParticipantsDialogOpen(true);
                }}
              >
                View Participants
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive"
                onClick={handleLeaveConversation}
              >
                Leave Conversation
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Messages */}
      <ScrollArea ref={scrollAreaRef} className="flex-1 p-4 mt-15">
        {allMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center">
            <div className="text-center space-y-2">
              <Avatar className="h-16 w-16 mx-auto">
                <AvatarImage src={conversation?.avatar} />
                <AvatarFallback>
                  {conversation?.name?.charAt(0) || "?"}
                </AvatarFallback>
              </Avatar>
              <h3 className="text-xl font-semibold">Start a conversation</h3>
              <p className="text-muted-foreground">
                Send your first message below
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {allMessages.map((message, index) => {
              const previousMessage = allMessages[index - 1];
              const isSameSender =
                previousMessage?.sender.id === message.sender.id;
              const timeDiff = previousMessage
                ? new Date(message.createdAt).getTime() -
                  new Date(previousMessage.createdAt).getTime()
                : Infinity;

              const showAvatar = !isSameSender || timeDiff > 5 * 60 * 1000;

              return (
                <MessageBubble
                  //* Stable across the null→server-id swap, so acknowledging a send
                  //* doesn't remount the bubble and drop its local state.
                  key={message.clientMessageId ?? message.id ?? message.createdAt}
                  message={message}
                  onStartEdit={setEditMessage}
                  setReplyToMessage={setReplyToMessage}
                  isOwn={message.sender.id === user?.id}
                  showAvatar={showAvatar}
                />
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </ScrollArea>
      {/* Message Input */}
      <MessageInput
        key={editMessage?.messageId || "edit-message"}
        editMessage={editMessage && editMessage.content}
        setEditMessage={setEditMessage}
        conversationId={conversationId}
        onSend={handleSend}
        replyTo={replyToMessage}
        onCancelReply={() => setReplyToMessage(null)}
      />

      {/* Participants Dialog */}
      <Dialog
        open={isParticipantsDialogOpen}
        onOpenChange={setIsParticipantsDialogOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Participants ({conversation?.participants?.length || 0})
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-2">
            {conversation?.participants.map((participant) => (
              <div
                key={participant.user.id}
                className="flex items-center justify-between p-2"
              >
                <div className="flex items-center gap-3">
                  <Avatar>
                    <AvatarImage src={participant.user.avatar} />
                    <AvatarFallback>
                      {participant.user.username.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="font-medium">{participant.user.username}</p>
                    <p className="text-sm text-muted-foreground">
                      {participant.isOnline ? "Online" : "Offline"}
                    </p>
                  </div>
                </div>
                {participant.isAdmin && (
                  <Badge variant="secondary">Admin</Badge>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <InfiniteScrollTrigger
        fetchNextPage={fetchNextPage}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
      />
    </div>
  );
}
