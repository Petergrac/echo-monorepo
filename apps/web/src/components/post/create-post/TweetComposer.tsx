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
import { TriangleAlert } from "lucide-react";

type VisibilitySetting = "public" | "followers" | "private";
type feedTypeType = "forYou" | "following";
const TweetComposer = ({ feedType }: { feedType: feedTypeType }) => {
  const [tweetContent, setTweetContent] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [visibilitySetting, setVisibilitySetting] =
    useState<VisibilitySetting>("public");
  const [isSensitive, setIsSensitive] = useState(false);
  const [editSpecs, setEditSpecs] = useState<Map<File, EditSpec>>(new Map());
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [editingFileUrl, setEditingFileUrl] = useState<string | null>(null);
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

      //* 2. Send the post as plain JSON — only the verified publicIds (+ any edit spec
      //*    attached in the composer), not the bytes
      await api.post(`posts/`, {
        content: tweetContent,
        visibility: visibilitySetting,
        media: uploaded.map((u, index) => ({
          publicId: u.publicId,
          editSpec: editSpecs.get(fileArray[index]),
        })),
        isSensitive,
      });
    },
    onSuccess: () => {
      setTweetContent("");
      queryClient.invalidateQueries({
        queryKey: ["posts", feedType],
      });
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
  const handleSubmit = async () => {
    if (!tweetContent.trim() && (!files || files.length === 0)) {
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

          {/*//? Media Upload Section */}
          <MediaUpload files={files} setFiles={setFiles} maxFiles={5} />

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
              disabled={!tweetContent.trim() && (!files || files.length === 0)}
              className="my-6 rounded-full text-white bg-sky-500 hover:bg-sky-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Post
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TweetComposer;
