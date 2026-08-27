import type { EditSpec } from "@echo/shared";

/**
 * Approximates an EditSpec's brightness/contrast/filter as a CSS `filter` string so the
 * composer's thumbnail (and the editor's own live preview) can show something close to
 * what the server will actually render. Crop/angle aren't representable this way — they
 * need real layout math against the image's natural size, so callers should show a
 * separate "Cropped"/"Rotated" indicator for those instead of trying to fake them in CSS.
 */
export function buildEditPreviewFilter(spec?: EditSpec): string | undefined {
  if (!spec) return undefined;
  const parts = [
    spec.filter === "sepia" ? "sepia(1)" : "",
    spec.filter === "grayscale" ? "grayscale(1)" : "",
    spec.brightness ? `brightness(${1 + spec.brightness / 100})` : "",
    spec.contrast ? `contrast(${1 + spec.contrast / 100})` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
}
