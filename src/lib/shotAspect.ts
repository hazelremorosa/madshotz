import type { LayoutDef } from "@/types";
import { activeTemplate } from "@/store/templates";
import { receiptShotAspects } from "@/lib/compose";

/**
 * Width ÷ height of the box shot `index` prints in: the box the host drew on
 * the active event template, or the receipt layout's box (same geometry as
 * `composeReceipt`). The Adjust photos editor frames each photo in this shape.
 */
export function shotAspect(layout: LayoutDef, index: number): number {
  const t = activeTemplate();
  let aspect: number | undefined;
  if (t) {
    const s = t.slots[index] ?? t.slots[t.slots.length - 1];
    // Slots are fractions of the design, which is `t.aspect` wide per 1 tall.
    if (s && s.h > 0) aspect = (s.w / s.h) * t.aspect;
  } else {
    const all = receiptShotAspects(layout);
    aspect = all[index] ?? all[all.length - 1];
  }
  return aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
}
