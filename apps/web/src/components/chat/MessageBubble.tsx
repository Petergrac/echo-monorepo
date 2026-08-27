import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MoreVertical, Pencil, Reply, ThumbsUp, Trash2 } from "lucide-react";
import { useChat } from "@/lib/hooks/useChat";
import Image from "next/image";
import { ChatMessage } from "@/types/chat";
import EmojiPickerButton from "../post/create-post/EmojiPicker";
import FullscreenOverlay from "@/components/ui/fullscreen-overlay";
import { Dispatch, SetStateAction, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useDeleteMessage } from "@/lib/hooks/api/chat";
import Link from "next/link";
import { AudioPlayer } from "./AudioPlayer";
import type { EditMessageState } from "@echo/shared";

interface MessageBubbleProps {
  message: ChatMessage;
  isOwn: boolean;
  setReplyToMessage?: Dispatch<SetStateAction<ChatMessage | null>>;
  /** Starts editing this message — was confusingly also named `editMessage` (FE-3). */
  onStartEdit: Dispatch<SetStateAction<EditMessageState>>;
  showAvatar: boolean;
}

export function MessageBubble({
  message,
  isOwn,
  showAvatar,
  setReplyToMessage,
  onStartEdit,
}: MessageBubbleProps) {
  const { addReaction, retryMessage } = useChat();
  const deleteMessage = useDeleteMessage(message.conversationId);
  const [previewImage, setPreviewImage] = useState(false);

  const handleReaction = (emoji: string) => {
    addReaction(message.id, emoji);
  };

  const handleReply = () => {
    //* A message still "Sending..." only has a client-generated temp id — it was
    //* never persisted, so replying to it now would send a replyToId the server
    //* can't find. Wait for the real echo (isSending false) before allowing reply.
    if (setReplyToMessage && !message.isSending) {
      setReplyToMessage(message as unknown as ChatMessage);
    }
  };
  return (
    <div
      className={cn("flex gap-3 mb-4", isOwn ? "flex-row-reverse" : "flex-row")}
    >
      {showAvatar && !isOwn && (
        <Link href={`/${message.sender.username}`}>
          <Avatar className="h-8 w-8">
            <AvatarImage src={message.sender.avatar} />
            <AvatarFallback>{message.sender.username.charAt(0)}</AvatarFallback>
          </Avatar>
        </Link>
      )}
      <div
        className={cn(
          "flex flex-col max-w-[70%]",
          isOwn ? "items-end" : "items-start"
        )}
      >
        {showAvatar && (
          <Link
            href={`/${message.sender.username}`}
            className="text-xs text-muted-foreground mb-1"
          >
            {message.sender.username}
          </Link>
        )}
        <div
          className={cn(
            "rounded-2xl px-4 py-2",
            isOwn
              ? "bg-primary text-primary-foreground rounded-tr-none"
              : "bg-muted rounded-tl-none"
          )}
        >
          <div className="flex flex-col">
            {message.replyTo && (
              <div className="border-l-2 pl-2 mb-2 border-muted/50 opacity-50">
                <p className="font-medium">
                  {message.replyTo.sender.username === message.sender.username
                    ? "You"
                    : message.replyTo.sender.username}
                </p>
                <p className="whitespace-pre-wrap">
                  {message.replyTo?.content}
                </p>
              </div>
            )}
            <p className="whitespace-pre-wrap">{message.content}</p>
          </div>
          {message.media && (
            <div className="mt-2 overflow-hidden rounded-lg">
              {/* IMAGES */}
              {message.media.mimeType.startsWith("image/") && (
                <Image
                  src={message.media.url}
                  alt="Message media"
                  onClick={() => setPreviewImage(!previewImage)}
                  className="max-w-full max-h-80 object-cover cursor-pointer hover:opacity-90 transition"
                  width={400}
                  height={300}
                />
              )}
              {previewImage && message.media.mimeType.startsWith("image/") && (
                <FullscreenOverlay
                  className="bg-black/75"
                  onClick={() => setPreviewImage(!previewImage)}
                >
                  <Image
                    src={message.media.url}
                    alt="Preview"
                    className="max-w-full max-h-full"
                    width={800}
                    height={600}
                  />
                </FullscreenOverlay>
              )}
              {/* VIDEO */}
              {message.media.mimeType.startsWith("video/") && (
                <video controls className="max-w-full max-h-80 rounded-lg">
                  <source src={message.media.url} type={message.media.mimeType} />
                  Your browser does not support the video tag.
                </video>
              )}

              {/* AUDIO */}
              {message.media?.mimeType.startsWith("audio/") && (
                <div className="mt-2">
                  <AudioPlayer src={message.media.url} isOwn={isOwn} />
                </div>
              )}

              {/* DOCUMENTS (PDF, DOC, etc.) */}
              {(message.media.mimeType === "application/pdf" ||
                message.media.mimeType.includes("msword") ||
                message.media.mimeType.includes("officedocument")) && (
                <a
                  href={message.media.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    "flex items-center gap-2 p-3 rounded-md border",
                    isOwn
                      ? "bg-primary-foreground/10 border-primary-foreground/20"
                      : "bg-background border-muted-foreground/20"
                  )}
                >
                  <div className="p-2 bg-red-500 rounded text-white">
                    <span className="text-[10px] font-bold uppercase">
                      {message.media.mimeType.split("/")[1]?.slice(0, 3) || "DOC"}
                    </span>
                  </div>
                  <div className="flex flex-col overflow-hidden">
                    <span className="text-sm font-medium truncate max-w-[150px]">
                      View Document
                    </span>
                    <span className="text-[10px] opacity-70">
                      Click to open
                    </span>
                  </div>
                </a>
              )}
            </div>
          )}

          <div className="flex items-center justify-between mt-1 gap-4">
            <span className="text-xs opacity-70">
              {format(new Date(message.createdAt), "HH:mm")}
              {message.isSending && " • Sending..."}
              {message.isError && (
                <>
                  {" • "}
                  <button
                    type="button"
                    className="underline hover:no-underline"
                    onClick={() => retryMessage(message.conversationId, message.id)}
                  >
                    Failed · Retry
                  </button>
                </>
              )}
            </span>
            <div className="flex items-center gap-1">
              {message.reactions?.map((reaction, index) => (
                <span
                  key={index}
                  className="text-xs bg-background/50 px-1 rounded"
                >
                  {reaction.emoji}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div
          className={cn(
            "flex gap-1 mt-1",
            isOwn ? "flex-row-reverse" : "flex-row"
          )}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => handleReaction("👍")}
          >
            <ThumbsUp className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            disabled={message.isSending}
            onClick={handleReply}
          >
            <Reply className="h-3 w-3" />
          </Button>
          <div className="h-7 w-7">
            <EmojiPickerButton
              onEmojiSelect={(emoji) => addReaction(message.id, emoji)}
            />
          </div>
          {isOwn && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-6 w-6">
                  <MoreVertical className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  className="text-red-500 text-xs"
                  onClick={() =>
                    deleteMessage.mutate({
                      messageId: message.id,
                      forEveryone: true,
                      conversationId: message.conversationId,
                    })
                  }
                >
                  <Trash2 className="text-red-500" scale={0.5} />
                  Delete
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    onStartEdit({
                      content: message.content,
                      messageId: message.id,
                    })
                  }
                  className="text-xs"
                >
                  <Pencil /> Edit
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </div>
  );
}
