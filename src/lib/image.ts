/**
 * Turn one original photo into the two compressed copies we keep in the cloud,
 * entirely in the browser before upload.
 *
 * - display: long edge ~1600px, for the lightbox. A 4 MB phone photo usually
 *   lands around 300-500 KB.
 * - thumb: long edge ~320px, for map markers and the lightbox strip
 *   (~15-30 KB). Big enough to stay sharp in a 64px marker on a 3x screen.
 *
 * Originals stay on the device; the free Supabase tier only has 1 GB.
 */

export const DISPLAY_MAX_EDGE = 1600;
export const DISPLAY_QUALITY = 0.82;
export const THUMB_MAX_EDGE = 320;
export const THUMB_QUALITY = 0.7;

export type CompressedImage = { blob: Blob; width: number; height: number };

export type CompressedCopies = {
  display: CompressedImage;
  thumb: CompressedImage;
};

/** Thrown when the browser can't decode the file (e.g. HEIC on most desktops). */
export class UnsupportedImageError extends Error {
  constructor(fileName: string) {
    super(`This browser can't read ${fileName}. Try exporting it as JPEG.`);
    this.name = "UnsupportedImageError";
  }
}

function encode(
  bitmap: ImageBitmap,
  maxEdge: number,
  quality: number
): Promise<CompressedImage> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("Canvas 2D context unavailable."));

  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve({ blob, width, height }) : reject(new Error("JPEG encoding failed.")),
      "image/jpeg",
      quality
    )
  );
}

/** Decode the file once and produce both the display copy and the thumbnail. */
export async function makeCompressedCopies(file: File): Promise<CompressedCopies> {
  // createImageBitmap applies the EXIF orientation, so rotated phone photos
  // come out upright. The re-encoded JPEGs carry no EXIF (no GPS leaks into
  // the public bucket); location and date live in the database row instead.
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new UnsupportedImageError(file.name);

  try {
    const display = await encode(bitmap, DISPLAY_MAX_EDGE, DISPLAY_QUALITY);
    const thumb = await encode(bitmap, THUMB_MAX_EDGE, THUMB_QUALITY);
    return { display, thumb };
  } finally {
    bitmap.close();
  }
}

/** SHA-256 of the original file's bytes, hex-encoded. Used to skip re-uploads. */
export async function hashFile(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
