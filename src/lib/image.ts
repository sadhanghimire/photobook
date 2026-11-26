/**
 * Downscale + re-encode an image entirely in the browser before upload.
 *
 * Phone photos are often 3-5 MB. The free Supabase tier only gives 1 GB of
 * Storage, so we shrink to a sensible gallery resolution (long edge ~1600px)
 * and re-encode as JPEG. A 4 MB photo typically lands around 300-500 KB,
 * which is plenty sharp for a map gallery and ~10x more photos per GB.
 */
export async function compressImage(
  file: File,
  maxEdge = 1600,
  quality = 0.8
): Promise<Blob> {
  // SVGs / non-raster files: just pass through untouched.
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    return file;
  }

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    // Browser couldn't decode it (e.g. HEIC on some platforms) — upload as-is.
    return file;
  }

  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return file;
  }

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  );

  // If compression somehow produced something bigger, keep the original.
  return blob && blob.size < file.size ? blob : file;
}
