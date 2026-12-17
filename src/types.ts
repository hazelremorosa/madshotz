export type ScreenId =
  | "boot"
  | "welcome"
  | "layout"
  | "capture"
  | "review"
  | "frames"
  | "filter"
  | "editor"
  | "preview"
  | "printing"
  | "qr";

/** RGB triplet string, e.g. "255 77 141". */
export type Rgb = `${number} ${number} ${number}`;

export interface Theme {
  id: string;
  name: string;
  tagline: string;
  emoji: string;
  brand: [Rgb, Rgb, Rgb];
  /** Default filter applied when the guest skips the filter step. */
  defaultFilter: string;
  /** Sticker ids featured for this theme (emoji-based, offline-safe). */
  stickers: string[];
  /** Receipt header line. */
  header: string;
}

export interface LayoutDef {
  id: string;
  name: string;
  shots: number;
  /** How frames are arranged on the receipt. */
  kind: "single" | "strip" | "grid" | "row" | "magazine";
  /** Aspect ratio (w/h) of a single captured frame. */
  frameAspect: number;
  /** Aspect ratio (w/h) of the whole receipt composite. */
  paperAspect: number;
}

export interface FilterDef {
  id: string;
  name: string;
  /** CSS filter string applied live + baked into the composite. */
  css: string;
}

export type PhotoShape = "rounded" | "circle" | "arch" | "heart" | "sharp";

/** The mat/frame behind the photos — a solid color or a repeating pattern. */
export interface FrameStyle {
  id: string;
  name: string;
  kind: "color" | "pattern";
  /** CSS background for the DOM preview. */
  bg: string;
  /** Base fill color used by the canvas compositor. */
  base: string;
  /** Dark mat: receipt text/lines flip to light and the QR gets a light plate. */
  dark?: boolean;
  /** For emoji-tiled patterns (hearts/stars). */
  emoji?: string;
  /** For geometric patterns drawn on canvas. */
  motif?: "dots" | "stripes" | "checks";
}

export interface Sticker {
  id: string;
  glyph: string;
  label: string;
}

/** A named, tabbed set of stickers in the editor (themed or seasonal). */
export interface StickerPack {
  id: string;
  name: string;
  /** Emoji shown on the pack's tab. */
  tab: string;
  /** Seasonal packs are surfaced with a subtle badge. */
  seasonal?: boolean;
  glyphs: string[];
}

export type PlacedKind = "sticker" | "text" | "image";

export interface PlacedItem {
  id: string;
  kind: PlacedKind;
  /** Emoji glyph (sticker), text content (text), or a PNG data URL (image). */
  content: string;
  /** Normalized center position on the paper (0..1). */
  x: number;
  y: number;
  scale: number;
  rotation: number;
  z: number;
}

/**
 * How a guest framed a photo inside its print box (Preview → Adjust photos).
 * The photo always fills the box; `zoom` enlarges it beyond that (1 = just
 * filling it) and `x`/`y` pick which part shows, from 0 (left/top edge) to 1
 * (right/bottom edge) of what's left over. Absent = zoom 1, centred — exactly
 * the framing the booth used before guests could adjust it.
 */
export interface PhotoCrop {
  zoom: number;
  x: number;
  y: number;
}

export interface CapturedPhoto {
  id: string;
  /** JPEG data URL, already un-mirrored for the composite. */
  dataUrl: string;
  /** The guest's zoom/position in its box; a retake starts fresh. */
  crop?: PhotoCrop;
}

/** A photo hole on a designed template — fractions (0..1) of the template canvas. */
export interface TemplateSlot {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A host-uploaded, fully-designed event print (landscape, e.g. a wedding card).
 * The design image already has the couple's names/date/art baked in; the app
 * only fills the photo slots. The number of slots is the number of shots.
 */
export interface EventTemplate {
  id: string;
  /** The event this template belongs to (templates are event-specific). */
  eventId: string;
  name: string;
  /** The finished design as a data URL (downscaled on upload). */
  image: string;
  /** Aspect ratio (w/h) of the design image. */
  aspect: number;
  /** Photo holes, in capture order. */
  slots: TemplateSlot[];
  /** Where the "MAD SHOTS" branding is drawn (positionable). */
  brandSlot: TemplateSlot;
  /** Where the QR code is drawn (positionable). */
  qrSlot: TemplateSlot;
  /** Draw the MAD SHOTS branding. Absent = shown (templates made before this option). */
  showBrand?: boolean;
  /** Draw the QR code. Absent = shown (templates made before this option). */
  showQr?: boolean;
}
