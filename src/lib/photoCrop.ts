import type { CSSProperties } from "react";
import type { PhotoCrop } from "@/types";

/**
 * A guest's framing of one photo in its print box (Preview → Adjust photos).
 *
 * The photo always covers the box. `zoom` scales it further (1 = just covering
 * it), and `x`/`y` choose which part shows: 0 = left/top edge, 1 = right/bottom
 * edge, 0.5 = centred. With no crop it's zoom 1 and centred, exactly the
 * framing the booth used before guests could adjust it.
 *
 * Three places draw a photo in a box and all go through this file, so they can
 * never disagree: the print canvas (`drawPhotoInBox`), the on-screen receipt
 * and the adjust editor (`cropImgStyle`).
 */

export const DEFAULT_CROP: PhotoCrop = { zoom: 1, x: 0.5, y: 0.5 };
export const MAX_ZOOM = 3;

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

/** A crop with every value in range (stored data is never trusted blindly). */
export function cleanCrop(crop?: PhotoCrop | null): PhotoCrop {
  if (!crop) return DEFAULT_CROP;
  return {
    zoom: clamp(crop.zoom, 1, MAX_ZOOM),
    x: clamp(crop.x, 0, 1),
    y: clamp(crop.y, 0, 1),
  };
}

/** True when the crop is the plain default (nothing to save). */
export function isDefaultCrop(crop?: PhotoCrop | null): boolean {
  const c = cleanCrop(crop);
  return c.zoom === 1 && Math.abs(c.x - 0.5) < 1e-3 && Math.abs(c.y - 0.5) < 1e-3;
}

/**
 * Draws `img` covering (x,y,w,h) with the guest's framing. The caller clips to
 * the box shape and sets any filter.
 */
export function drawPhotoInBox(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & { width: number; height: number },
  x: number,
  y: number,
  w: number,
  h: number,
  crop?: PhotoCrop | null,
) {
  const c = cleanCrop(crop);
  // Source window that just covers the box, then shrunk by the zoom.
  const boxRatio = w / h;
  let sw = img.width;
  let sh = img.height;
  if (img.width / img.height > boxRatio) sw = img.height * boxRatio;
  else sh = img.width / boxRatio;
  sw /= c.zoom;
  sh /= c.zoom;
  const sx = c.x * (img.width - sw);
  const sy = c.y * (img.height - sh);
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/**
 * Style for an `<img>` inside a `position: relative; overflow: hidden` box that
 * shows exactly what `drawPhotoInBox` prints. The image is laid out `zoom`
 * times the box's size, cover-fitted at `x%/y%`, and shifted so the same part
 * lands in the box. No measuring needed, so it holds at any box size.
 */
export function cropImgStyle(crop?: PhotoCrop | null): CSSProperties {
  const c = cleanCrop(crop);
  const pct = (v: number) => `${(v * 100).toFixed(4)}%`;
  return {
    position: "absolute",
    width: pct(c.zoom),
    height: pct(c.zoom),
    left: pct(-c.x * (c.zoom - 1)),
    top: pct(-c.y * (c.zoom - 1)),
    maxWidth: "none",
    objectFit: "cover",
    objectPosition: `${pct(c.x)} ${pct(c.y)}`,
  };
}

/**
 * Moves a crop by a drag of (dx, dy) screen pixels in a box of (boxW, boxH)
 * pixels showing an image of (imgW, imgH). Dragging right reveals more of the
 * left, like moving a photo under a window.
 */
export function panCrop(
  crop: PhotoCrop,
  dx: number,
  dy: number,
  boxW: number,
  boxH: number,
  imgW: number,
  imgH: number,
): PhotoCrop {
  const c = cleanCrop(crop);
  const k = c.zoom * Math.max(boxW / imgW, boxH / imgH); // screen px per image px
  const slackX = imgW * k - boxW;
  const slackY = imgH * k - boxH;
  return {
    zoom: c.zoom,
    x: slackX > 0.5 ? clamp(c.x - dx / slackX, 0, 1) : c.x,
    y: slackY > 0.5 ? clamp(c.y - dy / slackY, 0, 1) : c.y,
  };
}
