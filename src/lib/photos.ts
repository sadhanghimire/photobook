import { supabase, PHOTO_BUCKET } from "./supabase";
import { compressImage } from "./image";

/** A photo as the UI consumes it. */
export type Photo = {
  id: string;
  url: string;
  name: string;
  position: [number, number]; // [lat, lng]
  takenAt: string | null;
};

/** Shape of a row in the `photos` table. */
type PhotoRow = {
  id: string;
  image_path: string;
  name: string;
  lat: number;
  lng: number;
  taken_at: string | null;
};

function rowToPhoto(row: PhotoRow): Photo {
  const { data } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(row.image_path);
  return {
    id: row.id,
    url: data.publicUrl,
    name: row.name,
    position: [row.lat, row.lng],
    takenAt: row.taken_at,
  };
}

/** Load every stored photo, newest first. */
export async function listPhotos(): Promise<Photo[]> {
  const { data, error } = await supabase
    .from("photos")
    .select("id, image_path, name, lat, lng, taken_at")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data as PhotoRow[]).map(rowToPhoto);
}

/**
 * Compress a file, upload it to Storage, and insert its metadata row.
 * Returns the created Photo ready to drop onto the map.
 */
export async function uploadPhoto(
  file: File,
  position: [number, number],
  takenAt: string | null
): Promise<Photo> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw new Error("You must be signed in to upload photos.");

  const compressed = await compressImage(file);

  const ext = compressed.type === "image/jpeg" ? "jpg" : file.name.split(".").pop() ?? "jpg";
  // Per-user folder so Storage RLS policies can enforce ownership.
  const imagePath = `${userId}/${crypto.randomUUID()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(imagePath, compressed, {
      contentType: compressed.type || file.type,
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data, error: insertError } = await supabase
    .from("photos")
    .insert({
      image_path: imagePath,
      name: file.name,
      lat: position[0],
      lng: position[1],
      taken_at: takenAt,
    })
    .select("id, image_path, name, lat, lng, taken_at")
    .single();

  if (insertError) {
    // Roll back the orphaned file so Storage doesn't leak.
    await supabase.storage.from(PHOTO_BUCKET).remove([imagePath]);
    throw insertError;
  }

  return rowToPhoto(data as PhotoRow);
}
