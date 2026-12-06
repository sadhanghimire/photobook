import { supabase, PHOTO_BUCKET } from "./supabase";
import { hashFile, makeCompressedCopies } from "./image";

/** A photo as the UI consumes it. */
export type Photo = {
  id: string;
  /** Display copy (~1600px), for the lightbox. */
  url: string;
  /** Thumbnail (~320px), for map markers and strips. */
  thumbUrl: string;
  name: string;
  position: [number, number]; // [lat, lng]
  takenAt: string | null;
  width: number | null;
  height: number | null;
};

/** Shape of a row in the `photos` table. */
type PhotoRow = {
  id: string;
  image_path: string;
  thumb_path: string | null;
  name: string;
  lat: number;
  lng: number;
  taken_at: string | null;
  width: number | null;
  height: number | null;
};

const PHOTO_COLUMNS = "id, image_path, thumb_path, name, lat, lng, taken_at, width, height";

/** Compressed copies never change once written, so browsers may cache them for a year. */
const IMMUTABLE_CACHE_SECONDS = "31536000";

function publicUrl(path: string): string {
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

function rowToPhoto(row: PhotoRow): Photo {
  const url = publicUrl(row.image_path);
  return {
    id: row.id,
    url,
    // Photos uploaded before thumbnails existed fall back to the display copy.
    thumbUrl: row.thumb_path ? publicUrl(row.thumb_path) : url,
    name: row.name,
    position: [row.lat, row.lng],
    takenAt: row.taken_at,
    width: row.width,
    height: row.height,
  };
}

/** Load every stored photo, oldest first. */
export async function listPhotos(): Promise<Photo[]> {
  const { data, error } = await supabase
    .from("photos")
    .select(PHOTO_COLUMNS)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data as PhotoRow[]).map(rowToPhoto);
}

export type UploadOptions = {
  position: [number, number];
  takenAt: string | null;
  /** Stable ID from the phone's gallery (e.g. Android MediaStore), once the native app sends it. */
  devicePhotoId?: string | null;
};

export type UploadResult =
  | { status: "uploaded"; photo: Photo }
  | { status: "duplicate" };

/** Postgres unique_violation: another upload of the same photo got there first. */
const UNIQUE_VIOLATION = "23505";

async function photoExists(
  column: "content_hash" | "device_photo_id",
  value: string
): Promise<boolean> {
  const { data, error } = await supabase.from("photos").select("id").eq(column, value).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/**
 * Make the display copy and thumbnail, upload both to Storage, and insert the
 * metadata row. A photo already uploaded (same file bytes, or same device
 * photo ID) is skipped and reported as a duplicate.
 */
export async function uploadPhoto(file: File, opts: UploadOptions): Promise<UploadResult> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new Error("You must be signed in to upload photos.");

  const contentHash = await hashFile(file);
  const devicePhotoId = opts.devicePhotoId ?? null;

  // Cheap pre-check so re-selecting photos doesn't burn bandwidth on uploads.
  if (await photoExists("content_hash", contentHash)) return { status: "duplicate" };
  if (devicePhotoId && (await photoExists("device_photo_id", devicePhotoId))) {
    return { status: "duplicate" };
  }

  const { display, thumb } = await makeCompressedCopies(file);

  // Both copies live in one folder per photo, under the user's folder so
  // Storage RLS policies can enforce ownership.
  const id = crypto.randomUUID();
  const imagePath = `${userId}/${id}/display.jpg`;
  const thumbPath = `${userId}/${id}/thumb.jpg`;

  const bucket = supabase.storage.from(PHOTO_BUCKET);
  const uploads = await Promise.all([
    bucket.upload(imagePath, display.blob, {
      contentType: "image/jpeg",
      cacheControl: IMMUTABLE_CACHE_SECONDS,
      upsert: false,
    }),
    bucket.upload(thumbPath, thumb.blob, {
      contentType: "image/jpeg",
      cacheControl: IMMUTABLE_CACHE_SECONDS,
      upsert: false,
    }),
  ]);

  const uploadError = uploads.find((u) => u.error)?.error;
  if (uploadError) {
    await bucket.remove([imagePath, thumbPath]);
    throw uploadError;
  }

  const { data, error: insertError } = await supabase
    .from("photos")
    .insert({
      id,
      image_path: imagePath,
      thumb_path: thumbPath,
      name: file.name,
      lat: opts.position[0],
      lng: opts.position[1],
      taken_at: opts.takenAt,
      width: display.width,
      height: display.height,
      content_hash: contentHash,
      device_photo_id: devicePhotoId,
    })
    .select(PHOTO_COLUMNS)
    .single();

  if (insertError) {
    // Roll back the orphaned files so Storage doesn't leak.
    await bucket.remove([imagePath, thumbPath]);
    if (insertError.code === UNIQUE_VIOLATION) return { status: "duplicate" };
    throw insertError;
  }

  return { status: "uploaded", photo: rowToPhoto(data as PhotoRow) };
}
