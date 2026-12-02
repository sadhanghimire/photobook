# PhotoMap

A photo gallery on a map. Upload a photo and it's pinned to where it was taken —
from its embedded GPS, or from your device's live location at upload time.
Photos and metadata are stored in [Supabase](https://supabase.com) so they sync
across your phone and laptop. It installs as a home-screen app (PWA).

Built with Next.js 16, React 19, Leaflet (`react-leaflet`), Tailwind CSS 4 and
`exifr` for reading photo GPS data.

## Map styles

The style button cycles between three views (your choice is remembered):

- **🌫️ Fog** — the world starts locked under fog and unlocks as you travel.
  Setting foot in a country reveals the whole country when zoomed out (a
  lighter, tinted fog); zoom in and the fog closes back over everywhere you
  haven't actually been — the cleared circle around each visited spot shrinks
  from ~30 km at region zoom down to street level. A counter tracks countries
  and places explored.
- **🛰️ Reveal** — a pale road map where everywhere you've been shows through as
  satellite imagery (Esri World Imagery), using the same unlock shapes as Fog.
- **Plain** — just the map and your photos.

Visits record automatically while the app is open (including as you move
around), and every photo you pin unlocks its spot too. Country borders are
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
