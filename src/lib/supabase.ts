import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Fail loudly in the browser (where the app actually runs), but stay importable
// on the server during build/prerender so `next build` doesn't need the keys.
if ((!supabaseUrl || !supabaseAnonKey) && typeof window !== "undefined") {
  throw new Error(
    "Missing Supabase env vars. Copy .env.local.example to .env.local and fill in NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
  );
}

export const supabase = createClient(
  supabaseUrl ?? "https://placeholder.supabase.co",
  supabaseAnonKey ?? "placeholder-anon-key"
);

/** Name of the Storage bucket that holds the image files. */
export const PHOTO_BUCKET = "photos";
