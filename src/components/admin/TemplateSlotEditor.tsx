import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { TemplateSlot } from "@/types";
import { cn } from "@/lib/cn";

interface Props {
  image: string;
  /** Width ÷ height of the design image (slots are fractions of it). */
  aspect: number;
  slots: TemplateSlot[];
  brandSlot: TemplateSlot;
  qrSlot: TemplateSlot;
  /** Draw the MAD SHOTS box (default on). */
  showBrand: boolean;
  /** Draw the QR box (default on). */
  showQr: boolean;
  onChange: (patch: {
    slots?: TemplateSlot[];
    brandSlot?: TemplateSlot;
    qrSlot?: TemplateSlot;
    showBrand?: boolean;
    showQr?: boolean;
  }) => void;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

const MIN = 0.05;

/**
 * Guest photos are captured square (`useCamera().capture` in lib/camera.ts).
 * A box much wider or taller than that crops a lot of every photo away, so the
 * editor flags it.
 */
const PHOTO_ASPECT = 1;
/** How far a box's shape may drift from the photo's before it's flagged. */
const SHAPE_TOLERANCE = 1.3;

/** Width ÷ height of a slot in real pixels of the design. */
const slotAspect = (s: TemplateSlot, aspect: number) => (s.w / s.h) * aspect;

function shapeWarning(s: TemplateSlot, aspect: number): "wide" | "tall" | null {
  const r = slotAspect(s, aspect) / PHOTO_ASPECT;
  if (r > SHAPE_TOLERANCE) return "wide";
  if (r < 1 / SHAPE_TOLERANCE) return "tall";
  return null;
}

/** The same box reshaped to the photo's shape, keeping its centre and staying on the design. */
function squared(s: TemplateSlot, aspect: number): TemplateSlot {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  // Keep the shorter side (in pixels) and shrink the longer one to match.
  let w = s.w;
  let h = s.h;
  // Pixel shape is (w / h) * aspect; solve for the side being changed.
  if (slotAspect(s, aspect) > PHOTO_ASPECT) w = (PHOTO_ASPECT * h) / aspect;
  else h = (w * aspect) / PHOTO_ASPECT;
  w = Math.min(w, 1);
  h = Math.min(h, 1);
  return {
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  };
}

type Target = number | "brand" | "qr";
type Action =
  | { type: "move"; px: number; py: number; ox: number; oy: number }
  | { type: "resize"; px: number; py: number; ow: number; oh: number }
  | null;

/**
 * Drag/resize the photo-slot boxes plus the reserved branding + QR boxes over an
 * uploaded template. All are stored as fractions (0..1) of the design.
 */
export function TemplateSlotEditor({
  image,
  aspect,
  slots,
  brandSlot,
  qrSlot,
  showBrand,
  showQr,
  onChange,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Target | null>(null);
  const action = useRef<Action>(null);
  const target = useRef<Target | null>(null);

  const rect = () => wrapRef.current!.getBoundingClientRect();
  const getSlot = (t: Target): TemplateSlot =>
    t === "brand" ? brandSlot : t === "qr" ? qrSlot : slots[t];
  const emit = (t: Target, next: TemplateSlot) => {
    if (t === "brand") onChange({ brandSlot: next });
    else if (t === "qr") onChange({ qrSlot: next });
    else onChange({ slots: slots.map((v, j) => (j === t ? next : v)) });
  };

  const startMove = (e: ReactPointerEvent, t: Target) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setSel(t);
    target.current = t;
    const s = getSlot(t);
    action.current = { type: "move", px: e.clientX, py: e.clientY, ox: s.x, oy: s.y };
  };

  const startResize = (e: ReactPointerEvent, t: Target) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setSel(t);
    target.current = t;
    const s = getSlot(t);
    action.current = { type: "resize", px: e.clientX, py: e.clientY, ow: s.w, oh: s.h };
  };

  const onMove = (e: ReactPointerEvent) => {
    const a = action.current;
    const t = target.current;
    if (!a || t === null) return;
    const r = rect();
    const dx = (e.clientX - a.px) / r.width;
    const dy = (e.clientY - a.py) / r.height;
    const s = getSlot(t);
    const next: TemplateSlot =
      a.type === "move"
        ? { ...s, x: clamp(a.ox + dx, 0, 1 - s.w), y: clamp(a.oy + dy, 0, 1 - s.h) }
        : { ...s, w: clamp(a.ow + dx, MIN, 1 - s.x), h: clamp(a.oh + dy, MIN, 1 - s.y) };
    emit(t, next);
  };

  const onUp = () => {
    action.current = null;
    target.current = null;
  };

  const addBox = () => {
    const n = slots.length;
    const off = (n % 4) * 0.04;
    onChange({ slots: [...slots, { x: 0.28 + off, y: 0.28 + off, w: 0.4, h: 0.34 }] });
    setSel(slots.length);
  };
  /**
   * Same-size copy of a photo box, added as the last photo. Placed just right
   * of the original if it fits on the design, else just below, else nudged.
   */
  const duplicateBox = (i: number) => {
    const s = slots[i];
    const gap = 0.02;
    const fits = (x: number, y: number) =>
      x >= 0 && y >= 0 && x + s.w <= 1 && y + s.h <= 1;
    let x = s.x + s.w + gap;
    let y = s.y;
    if (!fits(x, y)) {
      x = s.x;
      y = s.y + s.h + gap;
    }
    if (!fits(x, y)) {
      x = clamp(s.x + 0.04, 0, 1 - s.w);
      y = clamp(s.y + 0.04, 0, 1 - s.h);
    }
    onChange({ slots: [...slots, { ...s, x, y }] });
    setSel(slots.length);
  };
  const removeBox = (i: number) => {
    onChange({ slots: slots.filter((_, j) => j !== i) });
    setSel(null);
  };

  /** Turn the MAD SHOTS or QR box on/off. Its position is kept for when it comes back. */
  const setShown = (t: "brand" | "qr", on: boolean) => {
    onChange(t === "brand" ? { showBrand: on } : { showQr: on });
    if (!on && sel === t) setSel(null);
  };

  const specials: {
    t: "brand" | "qr";
    slot: TemplateSlot;
    label: string;
    cls: string;
    shown: boolean;
  }[] = [
    { t: "brand", slot: brandSlot, label: "MAD SHOTS", cls: "border-amber-400 bg-amber-400/20", shown: showBrand },
    { t: "qr", slot: qrSlot, label: "QR", cls: "border-cocoa/70 bg-cocoa/20", shown: showQr },
  ];

  const box = (
    t: Target,
    slot: TemplateSlot,
    on: boolean,
    body: React.ReactNode,
    extraCls: string,
    resizeCls: string,
    removable?: () => void,
    duplicable?: () => void,
  ) => (
    <div
      onPointerDown={(e) => startMove(e, t)}
      className={cn(
        "absolute cursor-move rounded-[3px] border-2",
        extraCls,
        on && "ring-2 ring-white",
      )}
      style={{
        left: `${slot.x * 100}%`,
        top: `${slot.y * 100}%`,
        width: `${slot.w * 100}%`,
        height: `${slot.h * 100}%`,
      }}
    >
      {body}
      {on && removable && (
        <button
          type="button"
          aria-label="Remove box"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={removable}
          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[11px] font-bold text-white shadow"
        >
          ×
        </button>
      )}
      {on && duplicable && (
        <button
          type="button"
          aria-label="Duplicate box"
          title="Duplicate (same size)"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={duplicable}
          className="absolute right-7 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[12px] font-bold text-cocoa shadow"
        >
          ⧉
        </button>
      )}
      {on && (
        <span
          onPointerDown={(e) => startResize(e, t)}
          className={cn(
            "absolute bottom-0 right-0 h-5 w-5 translate-x-1/2 translate-y-1/2 cursor-nwse-resize rounded-full border-2 bg-white shadow",
            resizeCls,
          )}
          style={{ touchAction: "none" }}
        />
      )}
    </div>
  );

  return (
    <div>
      <div
        ref={wrapRef}
        className="relative w-full touch-none select-none overflow-hidden rounded-lg border border-cocoa/10 bg-cocoa/5"
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerDown={() => setSel(null)}
      >
        <img src={image} alt="" draggable={false} className="block w-full" />

        {slots.map((s, i) =>
          box(
            i,
            s,
            sel === i,
            <>
              <span className="absolute left-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[rgb(var(--brand-a))] text-[11px] font-bold text-white shadow">
                {i + 1}
              </span>
              {shapeWarning(s, aspect) && (
                <span
                  className="pointer-events-none absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[11px] font-bold text-cocoa shadow"
                  aria-label="Box shape doesn't match the photo"
                >
                  ⚠
                </span>
              )}
            </>,
            sel === i
              ? "border-[rgb(var(--brand-a))] bg-[rgb(var(--brand-a))]/15"
              : "border-white/90 bg-black/10",
            "border-[rgb(var(--brand-a))]",
            () => removeBox(i),
            () => duplicateBox(i),
          ),
        )}

        {specials
          .filter((sp) => sp.shown)
          .map(({ t, slot, label, cls }) =>
            box(
              t,
              slot,
              sel === t,
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-bold uppercase tracking-wider text-cocoa/80">
                {label}
              </span>,
              cls,
              "border-amber-400",
              () => setShown(t, false),
            ),
          )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={addBox}
          className="rounded-full brand-fill px-4 py-1.5 text-xs font-bold text-white shadow"
        >
          + Add photo box
        </button>
        <span className="text-xs text-cocoa/50">
          {slots.length} photo{slots.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-cocoa/60">On the print:</span>
        {specials.map(({ t, label, shown }) => (
          <button
            key={t}
            type="button"
            aria-pressed={shown}
            onClick={() => setShown(t, !shown)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
              shown
                ? "border-amber-400 bg-amber-50 text-cocoa"
                : "border-cocoa/15 bg-white text-cocoa/40 line-through",
            )}
          >
            {shown ? "✓" : "+"} {label}
          </button>
        ))}
      </div>
      {!showQr && (
        <div className="mt-2 rounded-lg border border-cocoa/10 bg-cocoa/5 p-2 text-xs text-cocoa/70">
          No QR on the print: guests can still scan the QR shown on screen
          after printing, but the paper won't link to their photos.
        </div>
      )}

      {slots.map((s, i) => {
        const warn = shapeWarning(s, aspect);
        if (!warn) return null;
        return (
          <div
            key={i}
            className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300/70 bg-amber-50 p-2 text-xs text-cocoa"
          >
            <span aria-hidden>⚠</span>
            <span className="flex-1">
              Box {i + 1} is much {warn === "wide" ? "wider" : "taller"} than the
              photo (photos are square), so a lot of each photo is cropped off
              {warn === "wide" ? " the top and bottom" : " the sides"}. Guests
              can zoom and move their photo to choose what shows, but a box
              closer to square keeps more of it.
            </span>
            <button
              type="button"
              onClick={() => emit(i, squared(s, aspect))}
              className="shrink-0 rounded-full border border-amber-400 bg-white px-3 py-1 font-semibold"
            >
              Make square
            </button>
          </div>
        );
      })}
    </div>
  );
}
