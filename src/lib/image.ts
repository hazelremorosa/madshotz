/**
 * Turns a host-uploaded image file into a small, transparent PNG data URL ready
 * to store in settings (localStorage) and drop onto the receipt — either as a
 * sticker/prop or as a full-receipt frame overlay.
 *
 * We downscale to a modest max dimension and re-encode as PNG so transparency is
 * preserved and the persisted settings blob stays well under the localStorage
 * quota even with a full tray of custom props/frames.
 */

/** Longest edge a stored custom sticker is scaled down to. */
export const STICKER_MAX_DIM = 256;

/** Frame overlays cover the whole receipt, so they keep a bit more detail. */
export const FRAME_MAX_DIM = 800;

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read image"));
    img.src = src;
  });
}

/** A feature photo (couple/celebrant) — a photo, so JPEG keeps it small. */
export const PHOTO_MAX_DIM = 520;

async function downscale(
  file: File,
  maxDim: number,
  render: (canvas: HTMLCanvasElement) => string,
): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Not an image");
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImg(objectUrl);
    const longest = Math.max(img.width, img.height) || 1;
    const scale = Math.min(1, maxDim / longest);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    return render(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Reads an image File and returns a downscaled PNG data URL (keeps alpha). */
export function fileToPngDataUrl(
  file: File,
  maxDim = STICKER_MAX_DIM,
): Promise<string> {
  return downscale(file, maxDim, (c) => c.toDataURL("image/png"));
}

/** Reads a photo File and returns a downscaled JPEG data URL (small). */
export function fileToJpegDataUrl(
  file: File,
  maxDim = PHOTO_MAX_DIM,
): Promise<string> {
  return downscale(file, maxDim, (c) => c.toDataURL("image/jpeg", 0.85));
}

/**
 * Longest edge a designed template is scaled down to: 1800 px is true 300 dpi
 * across a 6" print, so small text on the design prints sharp.
 */
export const TEMPLATE_MAX_DIM = 1800;

/** Largest template file accepted for upload (a 300 dpi Canva/Photoshop export fits easily). */
export const TEMPLATE_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** JPEG quality templates are saved at — indistinguishable from PNG in print. */
const TEMPLATE_JPEG_QUALITY = 0.92;

/** A template upload problem, with a message written for the host. */
export class TemplateFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateFileError";
  }
}

/** Thrown by `fileToTemplate` for a file over `TEMPLATE_MAX_UPLOAD_BYTES`. */
export class TemplateTooLargeError extends TemplateFileError {
  constructor(public readonly bytes: number) {
    super(
      `That file is ${mb(bytes)} — the limit is ` +
        `${TEMPLATE_MAX_UPLOAD_BYTES / 1024 / 1024} MB. Export it smaller (1800 px wide is plenty).`,
    );
    this.name = "TemplateTooLargeError";
  }
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const HEIC_RE = /\.(heic|heif)$/i;

/**
 * Reads a designed template File and returns a downscaled JPEG data URL plus
 * its natural aspect ratio (so slots can be positioned against it).
 *
 * Always JPEG, PNG uploads included: `composeTemplate` lays the design on a
 * white base with the photos drawn on top, so transparency is never used, and
 * a PNG would cost 3–4× the device storage for no visible difference.
 */
export async function fileToTemplate(
  file: File,
  maxDim = TEMPLATE_MAX_DIM,
): Promise<{ url: string; aspect: number }> {
  // Android file pickers sometimes hand over a File with no MIME type, so an
  // empty type is tried anyway; only a known non-image type is refused.
  if (file.type && !file.type.startsWith("image/")) {
    throw new TemplateFileError(
      `That's not an image (${file.type}). Export the design as JPG or PNG.`,
    );
  }
  if (/image\/hei[cf]/i.test(file.type) || HEIC_RE.test(file.name)) {
    throw new TemplateFileError(
      "HEIC photos can't be used on this tablet. Export the design as JPG or PNG.",
    );
  }
  if (file.size === 0) {
    throw new TemplateFileError(
      "That file is empty. If it's in Google Drive or Photos, download it to the tablet first.",
    );
  }
  if (file.size > TEMPLATE_MAX_UPLOAD_BYTES) throw new TemplateTooLargeError(file.size);
  const objectUrl = URL.createObjectURL(file);
  try {
    let img: HTMLImageElement;
    try {
      img = await loadImg(objectUrl);
    } catch {
      console.error("[Mad Shots] template decode failed", {
        name: file.name,
        type: file.type,
        size: file.size,
      });
      throw new TemplateFileError(
        `Couldn't open "${file.name}" (${file.type || "unknown type"}, ${mb(file.size)}). ` +
          "Export the design as JPG or PNG and try again.",
      );
    }
    const longest = Math.max(img.width, img.height) || 1;
    const scale = Math.min(1, maxDim / longest);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    // White under any transparency, exactly as composeTemplate will print it.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const url = canvas.toDataURL("image/jpeg", TEMPLATE_JPEG_QUALITY);
    return { url, aspect: w / h };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
