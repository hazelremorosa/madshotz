import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import type { PhotoCrop } from "@/types";
import { useSession } from "@/store/session";
import {
  MAX_ZOOM,
  cleanCrop,
  cropImgStyle,
  isDefaultCrop,
  panCrop,
} from "@/lib/photoCrop";
import { shotAspect } from "@/lib/shotAspect";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

interface Props {
  /** The guest's chosen look, so the editor shows the photo as it will print. */
  filterCss: string;
  onClose: () => void;
}

/**
 * "Adjust photos": the guest zooms and moves each photo inside the exact box it
 * prints in. Drag to move, pinch (or the slider, or a mouse wheel) to zoom.
 * Changes are saved to the session as they're made, so the receipt behind
 * updates and the print matches.
 */
export function PhotoAdjuster({ filterCss, onClose }: Props) {
  const photos = useSession((s) => s.photos);
  const layout = useSession((s) => s.layout);
  const setPhotoCrop = useSession((s) => s.setPhotoCrop);

  const [index, setIndex] = useState(0);
  const photo = photos[index];
  const [crop, setCrop] = useState<PhotoCrop>(() => cleanCrop(photos[0]?.crop));
  const cropRef = useRef(crop);
  cropRef.current = crop;

  const boxRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const aspect = shotAspect(layout, index);
  const look = filterCss && filterCss !== "none" ? filterCss : undefined;

  // Switching photos: load that photo's saved framing.
  useEffect(() => {
    setCrop(cleanCrop(useSession.getState().photos[index]?.crop));
  }, [index]);

  const commit = (next: PhotoCrop) => {
    setPhotoCrop(index, isDefaultCrop(next) ? null : cleanCrop(next));
  };

  const update = (next: PhotoCrop, save = false) => {
    const c = cleanCrop(next);
    setCrop(c);
    if (save) commit(c);
  };

  const pan = (c: PhotoCrop, dx: number, dy: number) => {
    const el = boxRef.current;
    const img = el?.querySelector("img");
    if (!el || !img?.naturalWidth) return c;
    const box = el.getBoundingClientRect();
    return panCrop(c, dx, dy, box.width, box.height, img.naturalWidth, img.naturalHeight);
  };

  // ── Gestures ──
  const onDown = (e: ReactPointerEvent) => {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };

  const onMove = (e: ReactPointerEvent) => {
    const map = pointers.current;
    const prev = map.get(e.pointerId);
    if (!prev) return;
    const before = [...map.values()];
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = [...map.values()];
    let c = cropRef.current;

    if (after.length === 1) {
      c = pan(c, e.clientX - prev.x, e.clientY - prev.y);
    } else if (after.length >= 2) {
      // Pinch: zoom by the change in finger distance, pan by the midpoint.
      const [a0, b0] = before;
      const [a1, b1] = after;
      const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
      const d1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
      if (d0 > 0) c = cleanCrop({ ...c, zoom: c.zoom * (d1 / d0) });
      c = pan(c, (a1.x + b1.x - a0.x - b0.x) / 2, (a1.y + b1.y - a0.y - b0.y) / 2);
    }
    update(c);
  };

  const onUp = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) commit(cropRef.current);
  };

  const onWheel = (e: ReactWheelEvent) => {
    const c = cropRef.current;
    update({ ...c, zoom: c.zoom * Math.exp(-e.deltaY * 0.0015) }, true);
  };

  if (!photo) return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-5 bg-black/80 px-6 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Adjust your photos"
    >
      <div className="text-center">
        <p className="text-lg font-bold text-white">Adjust your photos</p>
        <p className="text-sm text-white/70">
          Drag to move · pinch or use the slider to zoom
        </p>
      </div>

      {/* The photo in the exact shape of its print box. */}
      <div
        ref={boxRef}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
        className="relative max-w-full cursor-grab touch-none select-none overflow-hidden rounded-xl bg-black shadow-float ring-2 ring-white/80 active:cursor-grabbing"
        style={{
          aspectRatio: String(aspect),
          width: `min(100%, 34rem, calc(56dvh * ${aspect.toFixed(4)}))`,
        }}
      >
        <img
          key={photo.id}
          src={photo.dataUrl}
          alt={`Photo ${index + 1}`}
          draggable={false}
          className="pointer-events-none"
          style={{ ...cropImgStyle(crop), filter: look }}
        />
      </div>

      {/* Zoom */}
      <div className="flex w-full max-w-sm items-center gap-3">
        <span className="text-lg text-white/80" aria-hidden>
          −
        </span>
        <input
          type="range"
          aria-label="Zoom"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={crop.zoom}
          onChange={(e) => update({ ...crop, zoom: Number(e.target.value) }, true)}
          className="flex-1 accent-[rgb(var(--brand-a))]"
        />
        <span className="text-lg text-white/80" aria-hidden>
          +
        </span>
        <button
          type="button"
          onClick={() => update({ zoom: 1, x: 0.5, y: 0.5 }, true)}
          className="rounded-full border border-white/40 px-3 py-1 text-xs font-semibold text-white"
        >
          Reset
        </button>
      </div>

      {/* Which photo */}
      {photos.length > 1 && (
        <div className="flex items-center gap-2">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={`Photo ${i + 1}`}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                "relative h-14 w-14 overflow-hidden rounded-xl border-2 transition-transform",
                i === index ? "scale-110 border-[rgb(var(--brand-a))]" : "border-white/50",
              )}
            >
              <img
                src={p.dataUrl}
                alt=""
                draggable={false}
                style={{ ...cropImgStyle(p.crop), filter: look }}
              />
              <span className="absolute bottom-0.5 right-1 text-[10px] font-bold text-white drop-shadow">
                {i + 1}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3">
        {index < photos.length - 1 ? (
          <Button variant="primary" onClick={() => setIndex(index + 1)} className="px-8">
            Next photo →
          </Button>
        ) : null}
        <Button variant={index < photos.length - 1 ? "paper" : "primary"} onClick={onClose} className="px-8">
          Done
        </Button>
      </div>
    </motion.div>,
    document.body,
  );
}
