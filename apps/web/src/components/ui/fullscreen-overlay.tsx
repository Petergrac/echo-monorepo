"use client";

import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

interface FullscreenOverlayProps {
  children: React.ReactNode;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
}

/**
 * A fullscreen `position: fixed` layer rendered via a portal directly into `document.body`.
 * `position: fixed` only escapes normal layout, not a CSS stacking context created by an
 * ancestor (transform/filter/opacity/will-change/etc) — no z-index value can fix that from
 * inside such an ancestor. Portaling out of the component tree is the actual fix, not a
 * bigger z-index number.
 *
 * Only ever mounted from client-side interaction (e.g. `{open && <FullscreenOverlay>}`
 * after a click), never during SSR, so `document` is always available here — no
 * mount-detection effect needed.
 */
export default function FullscreenOverlay({
  children,
  className,
  onClick,
}: FullscreenOverlayProps) {
  return createPortal(
    // Below Dialog's z-50 (also portaled to document.body) so a Dialog opened from within
    // this overlay — e.g. the media editor opened from the fullscreen viewer — still
    // layers on top of it, matching normal modal-above-lightbox expectations.
    <div
      className={cn("fixed inset-0 z-40 flex items-center justify-center bg-black/95", className)}
      onClick={onClick}
    >
      {children}
    </div>,
    document.body,
  );
}
