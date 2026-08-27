"use client";

import { useState } from "react";
import { Media } from "@/types/post";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import Image from "next/image";
import api from "@/lib/api/axios";
import MediaEditor from "../media-edit/MediaEditor";
import { buildVideoPosterUrl } from "@/lib/media/cloudinaryUrl";
import { toast } from "sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { EditSpec } from "@echo/shared";

interface MediaViewerProps {
  media: Media[];
  startIndex: number;
  postId?: string;
  isOwner?: boolean;
}

export default function MediaViewer({
  media,
  startIndex,
  postId,
  isOwner,
}: MediaViewerProps) {
  const [editingItem, setEditingItem] = useState<Media | null>(null);
  const queryClient = useQueryClient();

  const editMutation = useMutation({
    mutationFn: async (spec: EditSpec) => {
      if (!postId || !editingItem) return;
      await api.patch(`posts/${postId}/media/${editingItem.id}`, {
        editSpec: spec,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      toast.success("Media updated");
      setEditingItem(null);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  return (
    <>
      <Carousel opts={{ startIndex }} className="w-full h-[80vh]">
        <CarouselContent>
          {media.map((item) => (
            <CarouselItem key={item.id}>
              <div className="relative w-full h-[80vh] flex items-center justify-center">
                {isOwner && postId && item.resourceType !== "video" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="absolute top-2 left-2 z-10 rounded-full"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingItem(item);
                    }}
                  >
                    <Pencil className="h-3 w-3 mr-1" />
                    Edit
                  </Button>
                )}
                {item.resourceType === "video" ? (
                  <video
                    src={item.mediaUrl}
                    poster={buildVideoPosterUrl(item.mediaUrl)}
                    className="max-h-full max-w-full"
                    controls
                  />
                ) : (
                  <Image
                    src={item.mediaUrl}
                    alt="Media preview"
                    fill
                    className="object-contain"
                  />
                )}
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>

        <CarouselPrevious className="left-4" />
        <CarouselNext className="right-4" />
      </Carousel>

      {editingItem && (
        <MediaEditor
          open
          imageUrl={editingItem.mediaUrl}
          initialSpec={editingItem.editSpec ?? undefined}
          onSave={(spec) => editMutation.mutate(spec)}
          onClose={() => setEditingItem(null)}
        />
      )}
    </>
  );
}
