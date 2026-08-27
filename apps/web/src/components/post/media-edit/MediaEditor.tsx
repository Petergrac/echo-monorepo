"use client";

import { useState, useCallback } from "react";
import Cropper, { Area } from "react-easy-crop";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EditSpec, MediaFilter } from "@echo/shared";

const FILTERS: { value: MediaFilter; label: string; css: string }[] = [
  { value: "none", label: "None", css: "" },
  { value: "sepia", label: "Sepia", css: "sepia(1)" },
  { value: "grayscale", label: "Grayscale", css: "grayscale(1)" },
  { value: "vignette", label: "Vignette", css: "" },
];

interface MediaEditorProps {
  open: boolean;
  imageUrl: string;
  initialSpec?: EditSpec;
  onSave: (spec: EditSpec) => void;
  onClose: () => void;
}

export default function MediaEditor({
  open,
  imageUrl,
  initialSpec,
  onSave,
  onClose,
}: MediaEditorProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [angle, setAngle] = useState(initialSpec?.angle ?? 0);
  const [brightness, setBrightness] = useState(initialSpec?.brightness ?? 0);
  const [contrast, setContrast] = useState(initialSpec?.contrast ?? 0);
  const [filter, setFilter] = useState<MediaFilter>(initialSpec?.filter ?? "none");
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);

  const handleCropComplete = useCallback((_area: Area, pixels: Area) => {
    setCroppedAreaPixels(pixels);
  }, []);

  const previewFilterCss = [
    filter === "sepia" ? "sepia(1)" : "",
    filter === "grayscale" ? "grayscale(1)" : "",
    `brightness(${1 + brightness / 100})`,
    `contrast(${1 + contrast / 100})`,
  ]
    .filter(Boolean)
    .join(" ");

  const handleSave = () => {
    const spec: EditSpec = {};
    if (croppedAreaPixels) {
      spec.crop = {
        x: Math.round(croppedAreaPixels.x),
        y: Math.round(croppedAreaPixels.y),
        width: Math.round(croppedAreaPixels.width),
        height: Math.round(croppedAreaPixels.height),
      };
    }
    if (angle !== 0) spec.angle = angle;
    if (brightness !== 0) spec.brightness = brightness;
    if (contrast !== 0) spec.contrast = contrast;
    if (filter !== "none") spec.filter = filter;
    onSave(spec);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit media</DialogTitle>
        </DialogHeader>

        <div className="relative h-80 w-full bg-black/80 rounded-md overflow-hidden">
          <Cropper
            image={imageUrl}
            crop={crop}
            zoom={zoom}
            rotation={angle}
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={handleCropComplete}
            style={{
              mediaStyle: { filter: previewFilterCss || undefined },
            }}
          />
        </div>

        <div className="space-y-4">
          <div className="space-y-1">
            <label className="text-sm font-medium">Rotate / straighten</label>
            <Slider
              min={-180}
              max={180}
              step={1}
              value={[angle]}
              onValueChange={([v]) => setAngle(v)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Brightness</label>
            <Slider
              min={-100}
              max={100}
              step={1}
              value={[brightness]}
              onValueChange={([v]) => setBrightness(v)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Contrast</label>
            <Slider
              min={-100}
              max={100}
              step={1}
              value={[contrast]}
              onValueChange={([v]) => setContrast(v)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Filter</label>
            <Select value={filter} onValueChange={(v) => setFilter(v as MediaFilter)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FILTERS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
