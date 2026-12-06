import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Ban, MoreVertical, Pencil, Reply, Trash2 } from "lucide-react";
import { useChat } from "@/lib/hooks/useChat";
import Image from "next/image";
import { ChatMessage } from "@/types/chat";
import EmojiPickerButton from "../post/create-post/EmojiPicker";
import FullscreenOverlay from "@/components/ui/fullscreen-overlay";
import { Dispatch, SetStateAction, useMemo, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useDeleteMessage } from "@/lib/hooks/api/chat";
import Link from "next/link";
import { profilePath } from "@/lib/routes";
import { AudioPlayer } from "./AudioPlayer";
import type { EditMessageState } from "@echo/shared";
import { useCurrentUser } from "@/stores/useStore";
import { cancelSend } from "@/lib/chat/send-controllers";

/** WhatsApp-style ring shown over a media thumbnail while it's still uploading. */
function UploadProgressRing({ percent }: { percent: number }) {
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(Math.max(percent, 0), 100) / 100);
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/40">
      <svg width="44" height="44" className="-rotate-90">
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="4"
        />
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="white"
          strokeWidth="4"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset] duration-150"
        />
      </svg>
    </div>
  );
}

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
  const currentUser = useCurrentUser();

  //* Telegram-style grouping: one pill per distinct emoji with a count, instead
  //* of a separate icon per reaction — a second person reacting with 👍 bumps
  //* the existing pill's count instead of appending another 👍.
  const reactionGroups = useMemo(() => {
    const groups = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const r of message.reactions ?? []) {
      const group = groups.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
      group.count += 1;
      if (r.userId === currentUser?.id) group.mine = true;
      groups.set(r.emoji, group);
    }
    return Array.from(groups.values());
  }, [message.reactions, currentUser?.id]);

  const handleReaction = (emoji: string) => {
    //* No server id yet (still sending, or failed) — reacting would post one.
    if (!message.id || message.isSending) return;
    addReaction(message.id, emoji);
  };

  const handleReply = () => {
    //* A pending message was never persisted, so its id can't be a replyToId.
    if (setReplyToMessage && message.id && !message.isSending) {
      setReplyToMessage(message);
    }
  };

  const isDeleted = !!message.deletedForEveryoneAt;

  return (
    <div
      className={cn("flex gap-3 mb-4", isOwn ? "flex-row-reverse" : "flex-row")}
    >
      {showAvatar && !isOwn && (
        <Link href={profilePath(message.sender.username)}>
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
            href={profilePath(message.sender.username)}
            className="text-xs text-muted-foreground mb-1"
          >
            {message.sender.username}
          </Link>
        )}
        {isDeleted ? (
          //* A tombstone stays in the timeline (WhatsApp-style) instead of
          //* leaving a gap — no content/media/reactions/actions to show, since
          //* the server already stripped them.
          <div
            className={cn(
              "flex items-center gap-1.5 rounded-2xl px-4 py-2 italic text-muted-foreground",
              isOwn ? "bg-primary/10 rounded-tr-none" : "bg-muted/50 rounded-tl-none"
            )}
          >
            <Ban className="h-3.5 w-3.5 shrink-0" />
            <span className="text-sm">This message was deleted</span>
          </div>
        ) : (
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
            <div className="relative mt-2 overflow-hidden rounded-lg">
              {message.isSending && (
                <UploadProgressRing percent={message.uploadProgress ?? 0} />
              )}
              {/* IMAGES */}
              {message.media.mimeType.startsWith("image/") && (
                <Image
                  src={message.media.url}
                  alt="Message media"
                  onClick={() => setPreviewImage(!previewImage)}
                  className="max-w-full max-h-80 object-cover cursor-pointer hover:opacity-90 transition"
                  width={400}
                  height={300}
                  //* The optimistic upload preview is a client-only blob: URL —
                  //* Next's image optimizer can't fetch that server-side.
                  unoptimized={message.media.url.startsWith("blob:")}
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
                    unoptimized={message.media.url.startsWith("blob:")}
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
              {message.isSending && (
                <>
                  {" • Sending..."}
                  {message.media && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="underline hover:no-underline"
                        onClick={() => cancelSend(message.clientMessageId!)}
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </>
              )}
              {message.isError && (
                <>
                  {" • "}
                  <button
                    type="button"
                    className="underline hover:no-underline"
                    onClick={() =>
                      message.clientMessageId &&
                      retryMessage(message.conversationId, message.clientMessageId)
                    }
                  >
                    Failed · Retry
                  </button>
                </>
              )}
            </span>
          </div>
        </div>
        )}

        {!isDeleted && reactionGroups.length > 0 && (
          <div
            className={cn(
              "flex flex-wrap gap-1 mt-1",
              isOwn ? "justify-end" : "justify-start"
            )}
          >
            {reactionGroups.map((group) => (
              <button
                key={group.emoji}
                type="button"
                onClick={() => handleReaction(group.emoji)}
                className={cn(
                  "flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors",
                  group.mine
                    ? "bg-sky-500/15 border-sky-500 text-sky-500"
                    : "bg-muted/50 border-transparent hover:bg-muted"
                )}
              >
                <span>{group.emoji}</span>
                {group.count > 1 && <span>{group.count}</span>}
              </button>
            ))}
          </div>
        )}

        {!isDeleted && (
        <div
          className={cn(
            "flex items-center gap-1 mt-1",
            isOwn ? "flex-row-reverse" : "flex-row"
          )}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            disabled={message.isSending}
            onClick={handleReply}
          >
            <Reply className="h-3 w-3" />
          </Button>
          <div className="flex h-6 w-6 items-center justify-center [&_button]:p-1">
            <EmojiPickerButton onEmojiSelect={handleReaction} />
          </div>
          {isOwn && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  disabled={message.isSending}
                  title={
                    message.isSending
                      ? "Available once the message is sent"
                      : undefined
                  }
                >
                  <MoreVertical className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  className="text-red-500 text-xs"
                  onClick={() => {
                    if (!message.id) return;
                    deleteMessage.mutate({
                      messageId: message.id,
                      forEveryone: true,
                      conversationId: message.conversationId,
                    });
                  }}
                >
                  <Trash2 className="text-red-500" scale={0.5} />
                  Delete
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    if (!message.id) return;
                    onStartEdit({
                      content: message.content,
                      messageId: message.id,
                    });
                  }}
                  className="text-xs"
                >
                  <Pencil /> Edit
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
