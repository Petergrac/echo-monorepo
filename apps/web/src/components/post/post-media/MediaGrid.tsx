"use client";

import { Media } from "@/types/post";
import { useState } from "react";
import MediaItem from "./MediaItem";
import MediaViewer from "./MediaViewer";
import FullscreenOverlay from "@/components/ui/fullscreen-overlay";
import { cn } from "@/lib/utils";
import { EyeOff } from "lucide-react";

interface MediaGridProps {
  media: Media[];
  postId?: string;
  isOwner?: boolean;
  isSensitive?: boolean;
}

export default function MediaGrid({
  media,
  postId,
  isOwner,
  isSensitive,
}: MediaGridProps) {
  const [expanded, setExpanded] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  // Per-viewer, client-only — not persisted, not synced. Re-blurs on next page load.
  const [revealed, setRevealed] = useState(false);

  if (!media.length) return null;

  const blurred = !!isSensitive && !revealed;
  const visibleMedia = expanded ? media : media.slice(0, 4);

  const gridCols =
    media.length === 1
      ? "grid-cols-1"
      : media.length <= 4
      ? "grid-cols-2 gap-1"
      : "grid-cols-3 gap-1";

  const handleOpenViewer = (index: number) => {
    if (blurred) return;
    setActiveIndex(index);
    setViewerOpen(true);
  };

  return (
    <>
      <div className="relative rounded-xl overflow-hidden">
        <div
          className={cn(
            `relative grid ${gridCols} rounded-xl overflow-hidden`,
            blurred && "blur-2xl pointer-events-none select-none",
          )}
        >
          {visibleMedia.map((item, index) => {
            const realIndex = expanded ? index : index;

            const aspectRatio =
              item.width && item.height ? item.width / item.height : undefined;

            // Grid-position spans are layout-slot decisions, independent of aspect ratio.
            let layoutClass = "";
            if (media.length === 3 && index === 0) layoutClass += " row-span-2";
            if (media.length === 5 && index === 4) layoutClass += " col-span-2";

            // Fall back to the size heuristic only when real dimensions aren't known yet.
            if (!aspectRatio) {
              if (media.length === 1) layoutClass += " aspect-video";
              else layoutClass += " aspect-square";
            }

            return (
              <div
                key={item.id}
                className={`relative cursor-pointer ${layoutClass}`}
                style={aspectRatio ? { aspectRatio } : undefined}
                onClick={() => handleOpenViewer(realIndex)}
              >
                <MediaItem media={item} />
                {index === 3 && media.length > 4 && !expanded && (
                  <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white font-semibold">
                    +{media.length - 4} more
                  </div>
                )}
              </div>
            );
          })}

          {media.length > 4 && !expanded && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(true);
              }}
              className="absolute bottom-2 right-2 bg-black/70 text-white text-xs px-3 py-1 rounded-full"
            >
              Show all
            </button>
          )}
        </div>

        {blurred && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRevealed(true);
              }}
              className="flex flex-col items-center gap-1 text-white"
            >
              <EyeOff className="h-6 w-6" />
              <span className="font-semibold text-sm">Sensitive content</span>
              <span className="text-xs underline">Tap to view</span>
            </button>
          </div>
        )}
      </div>

      {viewerOpen && (
        <FullscreenOverlay>
          <button
            onClick={() => setViewerOpen(false)}
            className="absolute top-4 right-4 text-white text-2xl"
          >
            ✕
          </button>
          <MediaViewer
            media={media}
            startIndex={activeIndex}
            postId={postId}
            isOwner={isOwner}
          />
        </FullscreenOverlay>
      )}
    </>
  );
}
