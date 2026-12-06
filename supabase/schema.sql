-- PhotoMap schema (with auth)
-- Run this once in your Supabase project: Dashboard -> SQL Editor -> paste -> Run.
-- Photos are scoped to the logged-in user via Row-Level Security, so each
-- account only ever sees and touches its own photos.
--
-- If you previously ran the open (no-auth) version of this file, this script
-- safely upgrades it: it adds the user_id column and replaces the policies.

-- 1. Metadata table -----------------------------------------------------------
create table if not exists public.photos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  image_path  text not null,               -- display copy (~1600px)
  thumb_path  text,                        -- thumbnail (~320px)
  name        text not null,
  lat         double precision not null,
  lng         double precision not null,
  taken_at    timestamptz,
  width       integer,                     -- of the display copy
  height      integer,
  content_hash     text,                   -- SHA-256 of the original file
  device_photo_id  text,                   -- phone gallery ID (e.g. MediaStore)
  created_at  timestamptz not null default now()
);

-- Upgrade path if the table already existed without user_id.
alter table public.photos
  add column if not exists user_id uuid references auth.users (id) on delete cascade default auth.uid();

-- Upgrade path for compressed copies + dedupe (older rows keep nulls; the app
-- falls back to the display copy when thumb_path is missing).
alter table public.photos add column if not exists thumb_path text;
alter table public.photos add column if not exists width integer;
alter table public.photos add column if not exists height integer;
alter table public.photos add column if not exists content_hash text;
alter table public.photos add column if not exists device_photo_id text;

-- The same photo can't be stored twice per user, whether it's recognised by
-- its bytes or by its ID in the phone's gallery. NULLs don't collide.
create unique index if not exists photos_user_content_hash_key
  on public.photos (user_id, content_hash);
create unique index if not exists photos_user_device_photo_id_key
  on public.photos (user_id, device_photo_id);

alter table public.photos enable row level security;

drop policy if exists "public read photos" on public.photos;
drop policy if exists "public insert photos" on public.photos;
drop policy if exists "public delete photos" on public.photos;

drop policy if exists "read own photos" on public.photos;
create policy "read own photos"
  on public.photos for select
  using (auth.uid() = user_id);

drop policy if exists "insert own photos" on public.photos;
create policy "insert own photos"
  on public.photos for insert
  with check (auth.uid() = user_id);

drop policy if exists "delete own photos" on public.photos;
create policy "delete own photos"
  on public.photos for delete
  using (auth.uid() = user_id);

-- 2. Storage bucket -----------------------------------------------------------
-- Files are stored under a per-user folder: "<user_id>/<photo_id>/display.jpg"
-- and ".../thumb.jpg" (older uploads: "<user_id>/<uuid>.jpg").
-- Policies use the first path segment to enforce ownership.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do nothing;

drop policy if exists "public read photo files" on storage.objects;
drop policy if exists "public upload photo files" on storage.objects;
drop policy if exists "public delete photo files" on storage.objects;

-- Public read keeps image URLs simple (the path is an unguessable uuid).
drop policy if exists "read photo files" on storage.objects;
create policy "read photo files"
  on storage.objects for select
  using (bucket_id = 'photos');

drop policy if exists "upload own photo files" on storage.objects;
create policy "upload own photo files"
  on storage.objects for insert
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "delete own photo files" on storage.objects;
create policy "delete own photo files"
  on storage.objects for delete
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 3. Visited areas (fog-of-war unlocks) ----------------------------------------
-- The world map starts covered in fog; each row here permanently unlocks the
-- area around one visited spot. `cell` is the lat/lng snapped to a coarse grid
-- so revisiting the same place doesn't pile up duplicate rows.
create table if not exists public.visits (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade default auth.uid(),
  cell              text not null,
  lat               double precision not null,
  lng               double precision not null,
  first_visited_at  timestamptz not null default now(),
  unique (user_id, cell)
);

alter table public.visits enable row level security;

drop policy if exists "read own visits" on public.visits;
create policy "read own visits"
  on public.visits for select
  using (auth.uid() = user_id);

drop policy if exists "insert own visits" on public.visits;
create policy "insert own visits"
  on public.visits for insert
  with check (auth.uid() = user_id);

drop policy if exists "delete own visits" on public.visits;
create policy "delete own visits"
  on public.visits for delete
  using (auth.uid() = user_id);
