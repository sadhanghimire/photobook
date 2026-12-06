# PhotoMap

A photo gallery on a map. Upload a photo and it's pinned to where it was taken —
from its embedded GPS, or from your device's live location at upload time.
Photos and metadata are stored in [Supabase](https://supabase.com) so they sync
across your phone and laptop. It installs as a home-screen app (PWA).

Built with Next.js 16, React 19, Leaflet (`react-leaflet`), Tailwind CSS 4 and
`exifr` for reading photo GPS data.

## Photo storage

Originals never leave your device. Each upload is decoded once in the browser
and stored as two JPEGs: a display copy (long edge 1600px, ~300-500 KB) and a
thumbnail (long edge 320px, ~20 KB) used for map markers. They live at
`<user_id>/<photo_id>/display.jpg` and `.../thumb.jpg`, with a one-year cache
header since they never change. The re-encoded files carry no EXIF; location
and capture date are stored in the `photos` row instead.

Uploading the same photo twice is skipped: each row stores a SHA-256 of the
original file, plus a `device_photo_id` column for the phone's own gallery ID
once the native app sends it. Both are unique per user.

## Visited countries

Countries you've been to stay at full brightness while the rest of the map is
dimmed, and a counter shows how many countries you've visited. A country counts
as visited when one of your photos is pinned in it, or when the app sees you
there (your location is checked while the app is open). Country borders are
bundled at `public/data/countries.geo.json` (Natural Earth data, public domain).

## Accounts

Sign-in is by email + password, and no emails are sent. While the app is
private, public sign-ups are off and accounts are created in the Supabase
dashboard. Each account only sees and changes its own photos and visits —
enforced in the database with Row-Level Security policies in
`supabase/schema.sql`.

> ℹ️ The `photos` Storage bucket is public-read, so anyone who has a photo's
> exact URL can open that image. Listing, uploading and deleting are still
> restricted to the owner. Make the bucket private and switch to signed URLs if
> that matters to you.

## One-time Supabase setup

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql),
   and **Run**. This creates the `photos` and `visits` tables, their policies,
   and the `photos` Storage bucket. The script is idempotent — re-run it after
   upgrades.
3. Go to **Authentication → Users → Add user → Create new user**, enter your
   email and a password, and tick **Auto Confirm User**.
4. Go to **Authentication → Sign In / Providers** and turn off **Allow new
   users to sign up**, so nobody else can create an account.
5. Go to **Project Settings → API** and copy your **Project URL** and **anon public** key.
6. Copy `.env.local.example` to `.env.local` and paste those two values in.

> Free-tier projects pause after about a week of inactivity. If sign-in or
> loading fails after a break, restore the project from the Supabase dashboard.

## Development

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # production build
npm run lint
```

## Deploy

Deploys as a standard Next.js app (e.g. on [Vercel](https://vercel.com)). Set
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the host's
environment variables, and add the deployed URL to Supabase's Redirect URLs.
