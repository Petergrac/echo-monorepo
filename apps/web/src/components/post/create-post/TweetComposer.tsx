/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useState, useRef } from "react";
import { Button } from "../../ui/button";
import AutoResizeTextarea from "./AutoResizeTextArea";
import CharacterProgress from "./CharacterProgress";
import FilePreview from "./Carousel";
import MediaUpload from "./MediaUpload";
import VisibilitySelect from "./VisibilitySelect";
import ToolbarActions from "./ToolbarActions";
import UserAvatar from "../../profile/UserAvatar";
import api from "@/lib/api/axios";
import { uploadMediaFile } from "@/lib/upload/uploadMedia";
import MediaEditor from "../media-edit/MediaEditor";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { EditSpec } from "@echo/shared";
import { cn } from "@/lib/utils";
import { TriangleAlert, X } from "lucide-react";
import { isAxiosError } from "axios";
import type { Post } from "@/types/post";

type VisibilitySetting = "public" | "followers" | "private";
type feedTypeType = "forYou" | "following";

interface TweetComposerProps {
  feedType: feedTypeType;
  /** When present, the composer edits this post (PATCH) instead of creating a new one. */
  editingPost?: Post;
  onEditDone?: () => void;
}

const TweetComposer = ({ editingPost, onEditDone }: TweetComposerProps) => {
  const [tweetContent, setTweetContent] = useState(editingPost?.content ?? "");
  const [files, setFiles] = useState<FileList | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [visibilitySetting, setVisibilitySetting] = useState<VisibilitySetting>(
    editingPost?.visibility ?? "public",
  );
  const [isSensitive, setIsSensitive] = useState(editingPost?.isSensitive ?? false);
  const [editSpecs, setEditSpecs] = useState<Map<File, EditSpec>>(new Map());
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [editingFileUrl, setEditingFileUrl] = useState<string | null>(null);
  const [keptMediaIds, setKeptMediaIds] = useState<Set<string>>(
    () => new Set(editingPost?.media.map((m) => m.id) ?? []),
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const queryClient = useQueryClient();

  const openEditor = (file: File) => {
    setEditingFile(file);
    setEditingFileUrl(URL.createObjectURL(file));
  };

  const closeEditor = () => {
    if (editingFileUrl) URL.revokeObjectURL(editingFileUrl);
    setEditingFile(null);
    setEditingFileUrl(null);
  };

  const saveEdit = (spec: EditSpec) => {
    if (editingFile) {
      setEditSpecs((prev) => new Map(prev).set(editingFile, spec));
    }
    closeEditor();
  };

  const postMutation = useMutation({
    mutationFn: async () => {
      setIsUploading(true);
      //* 1. Upload each file directly to Cloudinary (bytes never touch our backend)
      const fileArray = files ? Array.from(files) : [];
      const fileProgress = new Array(fileArray.length).fill(0);
      const updateProgress = (index: number, percent: number) => {
        fileProgress[index] = percent;
        const total = fileProgress.reduce((sum, p) => sum + p, 0);
        setUploadProgress(Math.round(total / fileArray.length));
      };
      const uploaded = await Promise.all(
        fileArray.map((file, index) =>
          uploadMediaFile("post", file, (percent) => updateProgress(index, percent)),
        ),
      );
      const addMedia = uploaded.map((u, index) => ({
        publicId: u.publicId,
        editSpec: editSpecs.get(fileArray[index]),
      }));

      if (editingPost) {
        //* Edit: only the media diff travels — keepMediaIds + addMedia, never a full
        //* replace (see posts.service.ts's updatePost for the matching backend shape).
        await api.patch(`posts/${editingPost.id}`, {
          content: tweetContent,
          visibility: visibilitySetting,
          isSensitive,
          keepMediaIds: Array.from(keptMediaIds),
          addMedia,
        });
        return;
      }

      //* 2. Send the post as plain JSON — only the verified publicIds (+ any edit spec
      //*    attached in the composer), not the bytes
      await api.post(`posts/`, {
        content: tweetContent,
        visibility: visibilitySetting,
        media: addMedia,
        isSensitive,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      if (editingPost) {
        toast.success("Post updated successfully!");
        onEditDone?.();
        return;
      }
      setTweetContent("");
      toast.success("Tweet posted successfully!");
      setFiles(null);
      setEditSpecs(new Map());
      setVisibilitySetting("public");
      setIsSensitive(false);
    },
    onSettled: () => {
      setIsUploading(false);
      setUploadProgress(0);
    },
    onError: (error: Error) => {
      if (isAxiosError(error) && error.response?.status === 409) {
        toast.error("This post changed elsewhere — refresh and try again");
        return;
      }
      toast.error(error.message);
    },
  });

  //TODO===> Function to insert emoji at cursor position
  const insertEmoji = (emoji: string) => {
    if (!textareaRef.current) return;

    const textarea = textareaRef.current;
    const cursorPosition = textarea.selectionStart;
    const textBefore = tweetContent.substring(0, cursorPosition);
    const textAfter = tweetContent.substring(textarea.selectionEnd);

    const newText = textBefore + emoji + textAfter;
    setTweetContent(newText);

    //*  Focus back to textarea and position cursor after emoji
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(
        cursorPosition + emoji.length,
        cursorPosition + emoji.length
      );
    }, 0);
  };
  //todo=> Handle post submission
  const hasContent =
    tweetContent.trim().length > 0 ||
    (files && files.length > 0) ||
    keptMediaIds.size > 0;
  const handleSubmit = async () => {
    if (!hasContent) {
      toast.warning("Please add some content or media");
      return;
    }
    postMutation.mutate();
  };

  // Handle keyboard shortcuts
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="md:pt-12 pt-25">
      <div className="px-5 pt-5 flex items-start justify-start gap-2">
        {/* Avatar - Hidden on mobile */}
        <UserAvatar className="hidden md:block" />
        {isUploading && (
          <div className="absolute top-0 left-0 w-full h-1 bg-gray-100 z-50">
            <div
              className="h-full bg-sky-500 transition-all duration-300 ease-out"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        )}
        <div className="flex flex-col gap-5 w-full">
          {/*//* Textarea */}
          <AutoResizeTextarea
            ref={textareaRef}
            value={tweetContent}
            onChange={setTweetContent}
            onKeyDown={handleKeyDown}
            placeholder="What's happening?"
            maxLength={280}
          />

          {/*//? Existing media (edit mode) — remove toggles it out of keepMediaIds; it's
          //? never re-uploaded or re-verified, only dropped from the kept set. */}
          {editingPost && editingPost.media.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {editingPost.media
                .filter((m) => keptMediaIds.has(m.id))
                .map((m) => (
                  <div key={m.id} className="relative w-20 h-20 rounded-lg overflow-hidden border">
                    {m.resourceType === "video" ? (
                      <video src={m.mediaUrl} className="w-full h-full object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.mediaUrl} alt="" className="w-full h-full object-cover" />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setKeptMediaIds((prev) => {
                          const next = new Set(prev);
                          next.delete(m.id);
                          return next;
                        })
                      }
                      className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1 hover:bg-black/80"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
            </div>
          )}

          {/*//? Media Upload Section */}
          <MediaUpload
            files={files}
            setFiles={setFiles}
            maxFiles={Math.max(0, 5 - keptMediaIds.size)}
          />

          {/*//? File Preview (when files are selected) */}
          {files && files.length > 0 && (
            <FilePreview
              files={files}
              setFiles={setFiles}
              onEditFile={openEditor}
              hasEdit={(file) => editSpecs.has(file)}
              getEditSpec={(file) => editSpecs.get(file)}
            />
          )}

          {editingFile && editingFileUrl && (
            <MediaEditor
              open
              imageUrl={editingFileUrl}
              initialSpec={editSpecs.get(editingFile)}
              onSave={saveEdit}
              onClose={closeEditor}
            />
          )}

          {/*//? Reply Settings and Character Counter */}
          <div className="flex justify-between items-center gap-2">
            <div className="flex items-center gap-2">
              <VisibilitySelect
                value={visibilitySetting}
                onChange={setVisibilitySetting}
              />
              {files && files.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsSensitive((v) => !v)}
                  title="Mark media as sensitive — it will render blurred until a viewer chooses to reveal it"
                  className={cn(
                    "flex items-center gap-2 text-sm border-4 px-3 py-1 rounded-full transition-colors",
                    isSensitive
                      ? "text-red-500 bg-red-500/10"
                      : "text-gray-400 hover:bg-gray-500/10",
                  )}
                >
                  <TriangleAlert size={15} />
                  {isSensitive ? "Sensitive" : "Mark sensitive"}
                </button>
              )}
            </div>
            <CharacterProgress tweetSize={tweetContent.length} />
          </div>

          {/*//? Toolbar and Post Button */}
          <div className="flex border-t justify-between w-full pl-4">
            <ToolbarActions
              onMediaClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.multiple = true;
                input.accept = "image/*,video/*";
                input.onchange = (e: any) => setFiles(e.target.files);
                input.click();
              }}
              onEmojiSelect={insertEmoji}
            />
            <Button
              onClick={handleSubmit}
              disabled={!hasContent}
              className="my-6 rounded-full text-white bg-sky-500 hover:bg-sky-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {editingPost ? "Save" : "Post"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TweetComposer;
