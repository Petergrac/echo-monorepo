"use client";

import * as React from "react";
import { Card, CardContent } from "../../ui/card";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import { X, Video, File, Image as ImageIcon, Pencil, Crop } from "lucide-react";
import { Button } from "../../ui/button";
import { buildEditPreviewFilter } from "@/lib/media/editSpecPreview";
import type { EditSpec } from "@echo/shared";

interface FilePreviewProps {
  files: FileList | null;
  setFiles: (files: FileList | null) => void;
  onEditFile?: (file: File) => void;
  hasEdit?: (file: File) => boolean;
  getEditSpec?: (file: File) => EditSpec | undefined;
}

const FilePreview = ({
  files,
  setFiles,
  onEditFile,
  hasEdit,
  getEditSpec,
}: FilePreviewProps) => {
  const [api, setApi] = React.useState<CarouselApi>();

  //* 1.Convert FileList to array
  const fileArray = React.useMemo(() => {
    if (!files) return [];
    return Array.from(files).slice(0, 5);
  }, [files]);

  //* 2.Create object URLs for the current files. They are fully derived from
  //* `fileArray`, so build them during render and revoke the previous set in the
  //* cleanup below once the render that used them has been replaced.
  const { imageSrcs, videoSrcs } = React.useMemo(() => {
    const images: Record<string, string> = {};
    const videos: Record<string, string> = {};

    fileArray.forEach((file, index) => {
      const key = `${file.name}-${file.size}-${index}`;
      try {
        const url = URL.createObjectURL(file);
        if (file.type.startsWith("image/")) {
          images[key] = url;
        } else if (file.type.startsWith("video/")) {
          videos[key] = url;
        }
      } catch (error) {
        console.error("Error creating object URL:", error);
      }
    });

    return { imageSrcs: images, videoSrcs: videos };
  }, [fileArray]);

  //* 2.1 Revoke the URLs belonging to the previous file selection.
  React.useEffect(() => {
    return () => {
      Object.values(imageSrcs).forEach((url) => URL.revokeObjectURL(url));
      Object.values(videoSrcs).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [imageSrcs, videoSrcs]);

  //* 2.2 Embla owns the scroll position — subscribe to it instead of mirroring it
  //* into state from an effect.
  const subscribeToApi = React.useCallback(
    (onStoreChange: () => void) => {
      if (!api) return () => {};
      api.on("select", onStoreChange);
      api.on("reInit", onStoreChange);
      return () => {
        api.off("select", onStoreChange);
        api.off("reInit", onStoreChange);
      };
    },
    [api]
  );

  const count = React.useSyncExternalStore(
    subscribeToApi,
    () => (api ? api.scrollSnapList().length : 0),
    () => 0
  );
  const current = React.useSyncExternalStore(
    subscribeToApi,
    () => (api ? api.selectedScrollSnap() + 1 : 0),
    () => 0
  );

  //* 3.Handle file removal — dropping the file from the list is enough: the new
  //* fileArray rebuilds the URL map, and the cleanup above revokes the old one.
  const handleRemoveFile = (index: number) => {
    if (!files) return;

    const dataTransfer = new DataTransfer();
    Array.from(files).forEach((file, i) => {
      if (i !== index) {
        dataTransfer.items.add(file);
      }
    });

    setFiles(dataTransfer.files.length > 0 ? dataTransfer.files : null);
  };

  //* Helper to get URL for a file
  const getFileUrl = (file: File, index: number) => {
    const key = `${file.name}-${file.size}-${index}`;

    if (file.type.startsWith("image/")) {
      return imageSrcs[key] || null; // Return null instead of empty string
    } else if (file.type.startsWith("video/")) {
      return videoSrcs[key] || null; // Return null instead of empty string
    }

    return null;
  };

  if (!files || fileArray.length === 0) {
    return null;
  }

  return (
    <div className="relative mb-4">
      <Carousel setApi={setApi} className="w-full">
        <CarouselContent>
          {fileArray.map((file, index) => {
            const fileUrl = getFileUrl(file, index);

            return (
              <CarouselItem key={`${file.name}-${index}`}>
                <Card className="relative overflow-hidden bg-gray-900">
                  {/* Remove button */}
                  <Button
                    type="button"
                    size="icon"
                    variant="destructive"
                    className="absolute top-2 right-2 z-10 h-6 w-6 rounded-full"
                    onClick={() => handleRemoveFile(index)}
                  >
                    <X className="h-3 w-3" />
                  </Button>

                  {/* Edit button — images only */}
                  {file.type.startsWith("image/") && onEditFile && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="absolute top-2 left-2 z-10 h-7 rounded-full"
                      onClick={() => onEditFile(file)}
                    >
                      <Pencil className="h-3 w-3 mr-1" />
                      {hasEdit?.(file) ? "Edited" : "Edit"}
                    </Button>
                  )}

                  <CardContent className="relative flex aspect-square items-center justify-center p-0">
                    {file.type.startsWith("image/") ? (
                      fileUrl ? (
                        <>
                          <img
                            src={fileUrl}
                            alt={`Preview ${index + 1}`}
                            className="w-full max-h-[400px] object-contain rounded-lg"
                            style={{ filter: buildEditPreviewFilter(getEditSpec?.(file)) }}
                            loading="lazy"
                          />
                          {getEditSpec?.(file)?.crop && (
                            <div className="absolute bottom-2 left-2 bg-black/60 text-white text-xs px-2 py-1 rounded-full flex items-center gap-1">
                              <Crop className="h-3 w-3" />
                              Cropped
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="flex flex-col items-center justify-center p-8">
                          <ImageIcon className="text-4xl mb-2 text-gray-400" />
                          <div className="text-sm text-gray-500">
                            Loading image...
                          </div>
                        </div>
                      )
                    ) : file.type.startsWith("video/") ? (
                      fileUrl ? (
                        <div className="relative w-full h-full">
                          <video
                            src={fileUrl} // Will be null if not ready, preventing empty string
                            className="h-full w-full object-contain rounded-lg"
                            controls
                            crossOrigin="anonymous"
                            preload="metadata"
                            playsInline
                          />
                          <div className="absolute bottom-2 right-2 bg-black/60 rounded-full p-1">
                            <Video className="h-4 w-4 text-white" />
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center p-8">
                          <Video className="text-4xl mb-2 text-gray-400" />
                          <div className="text-sm text-gray-500">
                            Loading video...
                          </div>
                        </div>
                      )
                    ) : (
                      <div className="flex flex-col items-center justify-center p-8">
                        <File className="text-4xl mb-2 text-gray-400" />
                        <div className="text-sm text-gray-500 truncate max-w-full">
                          {file.name}
                        </div>
                        <div className="text-xs text-gray-400 mt-1">
                          {(file.size / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </CarouselItem>
            );
          })}
        </CarouselContent>

        {fileArray.length > 1 && (
          <>
            <CarouselPrevious className="left-2" />
            <CarouselNext className="right-2" />
          </>
        )}
      </Carousel>

      {/* Bottom info */}
      <div className="flex items-center justify-between py-2 px-1">
        <div className="text-muted-foreground text-sm">
          {current} of {count}
        </div>
      </div>
    </div>
  );
};

export default FilePreview;
