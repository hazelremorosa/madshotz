import { forwardRef, type ReactNode } from "react";
import type { CapturedPhoto, LayoutDef, PhotoShape, Theme } from "@/types";
import { FrameStack } from "@/components/FrameStack";
import { FRAME_STYLES } from "@/data/frames";
import { MiniQR } from "@/components/MiniQR";
import { DeliveryService } from "@/lib/delivery";
import { receiptFooter, receiptHeader, useSettings } from "@/store/settings";
import { cn } from "@/lib/cn";

interface Props {
  layout: LayoutDef;
  photos: CapturedPhoto[];
  filterCss: string;
  theme: Theme;
  code: string;
  dateLabel: string;
  activeIndex?: number;
  /** CSS background for the mat/frame behind the photos. */
  frameBg?: string;
  shape?: PhotoShape;
  /** Decorative frame overlay SVG data URI, sized to the paper (null = none). */
  frameOverlay?: string | null;
  /** Interactive overlay (editor) or static items (preview). */
  overlay?: ReactNode;
  className?: string;
}

function TearStrip({ side }: { side: "top" | "bottom" }) {
  return (
    <div
      className="absolute inset-x-0 h-2"
      style={{
        [side]: "-7px",
        background:
          "linear-gradient(135deg, transparent 50%, #f8f4ea 50%), linear-gradient(225deg, transparent 50%, #f8f4ea 50%)",
        backgroundSize: "12px 12px",
        backgroundRepeat: "repeat-x",
        backgroundPosition: side === "top" ? "bottom" : "top",
      }}
    />
  );
}

/** The hero receipt — paper, header, frames, footer, and decoration overlay. */
export const Receipt = forwardRef<HTMLDivElement, Props>(function Receipt(
  {
    layout,
    photos,
    filterCss,
    code,
    dateLabel,
    activeIndex,
    frameBg,
    shape = "rounded",
    frameOverlay,
    overlay,
    className,
  },
  ref,
) {
  // Event branding (Admin → Event branding); falls back to the house wordmark.
  const header = receiptHeader(useSettings((s) => s.eventName));
  const footer = receiptFooter(useSettings((s) => s.footerNote));
  // In event mode the frame overlay (photo template) is the masthead, so the
  // generic wordmark is hidden — kept invisible so the layout stays identical.
  const dark = !!FRAME_STYLES.find((f) => f.bg === frameBg)?.dark;
  const muted60 = dark ? "text-white/75" : "text-paper-ink/60";
  const muted40 = dark ? "text-white/55" : "text-paper-ink/40";
  const border = dark ? "border-white/40" : "border-paper-ink/30";
  const eventMode = useSettings((s) => s.designMode) !== "standard";

  return (
    <div
      ref={ref}
      className={cn(
        "paper relative mx-auto flex w-full flex-col rounded-[6px] shadow-paper [container-type:inline-size]",
        className,
      )}
      style={{
        aspectRatio: String(layout.paperAspect),
        ...(frameBg ? { background: frameBg } : null),
      }}
    >
      <TearStrip side="top" />
      <TearStrip side="bottom" />

      {/* Header — subtle wordmark (hidden in event mode) */}
      <div className="px-[6cqw] pt-[5cqw] text-center">
        <div
          className={cn(
            "font-mono text-[3.2cqw] font-semibold uppercase tracking-[0.4em]", muted60,
            eventMode && "invisible",
          )}
        >
          {header}
        </div>
        <div className={cn("mt-[2.5cqw] border-t border-dashed", border)} />
      </div>

      {/* Frames (with mat) */}
      <div className="min-h-0 flex-1 px-[6cqw] py-[4cqw]">
        <div
          className="h-full w-full rounded-[3.5cqw] p-[3cqw]"
        >
          <FrameStack
            layout={layout}
            photos={photos}
            filterCss={filterCss}
            shape={shape}
            activeIndex={activeIndex}
          />
        </div>
      </div>

      {/* Footer — small QR + details */}
      <div className="px-[6cqw] pb-[6cqw] text-center">
        <div className={cn("mb-[3cqw] border-t border-dashed", border)} />
        <MiniQR
          text={DeliveryService.linkFor(code)}
          className={cn(
            "mx-auto h-[10.5cqw] w-[10.5cqw]",
            dark && "box-content rounded-[1cqw] bg-[#fffdfa] p-[1.5cqw]",
          )}
        />
        <div className={cn("mt-[2.5cqw] font-mono text-[3cqw] tracking-widest", muted60)}>
          NO. {code} · {dateLabel}
        </div>
        <div className={cn("mt-[1cqw] font-mono text-[3cqw] tracking-widest", muted40)}>
          {footer}
        </div>
      </div>

      {/* Decorative frame overlay — full paper, above photos, below stickers. */}
      {frameOverlay && (
        <img
          src={frameOverlay}
          alt=""
          aria-hidden
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full rounded-[6px]"
        />
      )}

      {/* Decoration overlay — normalized to full paper (matches compose). */}
      <div className="absolute inset-0 overflow-hidden rounded-[6px]">
        {overlay}
      </div>
    </div>
  );
});
