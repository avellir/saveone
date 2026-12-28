# Save One — All SNG Hits (1990–2026)

A faithful **Save One: Music** web game tailored for iconic CIS / SNG hits (Russian, Ukrainian, Belarusian, Kazakh, Moldovan, and post-Soviet classics) spanning **1990 to 2026** (37 years × 10 hits = **370 songs**).

Built with **Next.js (App Router) + TypeScript + Vanilla CSS** for effortless 1-click deployment on **Vercel**.

## Features
- **All SNG Hits (1990–2026)**: 370 curated tracks with RU / UA / EN interface toggle.
- **Sequential Audition & Fast Mode**: Cards reveal 1-by-1 with 20-second chorus previews (click to skip, hold click to skip silently, `Space` to pause/resume) or reveal all 10 cards immediately in **Fast Mode**.
- **Post-pick rankings** show an editorial forecast for a group born in 1991–95. Switch to Player votes to see only recorded choices. The final field of each catalogue row stores tenths of a percentage point. Ten values per year must add up to 1000. Forecasts never add votes to the database.
- **Deathmatch ("Last One Standing")** uses your saved yearly picks. The leaderboard shows each song’s share of recorded tournament points. The champion gets three points and each other song that won a match gets one.
- **Shareable JPEG Posters**: Client-side Canvas generator (`Save My Results`) for both your yearly picks grid and your Deathmatch winner.
- **Hybrid Self-Hosted + Deezer + iTunes Media Resolver**:
  - Automatically checks `public/media/clips/<songId>.mp3` and `public/media/covers/<songId>.webp` (or `NEXT_PUBLIC_MEDIA_BASE_URL`) first so your custom 20-second chorus clips always take priority.
  - For any song without local files, `/api/media` automatically resolves official album covers and audio previews via **Deezer** and **iTunes (`UA` / `KZ` storefronts)** with Cyrillic-to-Latin fuzzy matching, 1-hour Vercel edge caching, smooth 20-second preview capping, and a CORS-safe `/api/cover-proxy` for JPEG poster exports.
  - Gracefully falls back to bespoke vinyl-sleeve covers and Web Audio synth previews for any rare track missing from public catalogs.

## Local Development
```bash
npm install
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

## Adding Your Self-Hosted 20-Second Chorus Clips & Covers

1. Check song IDs and suggested chorus start timestamps:
   ```bash
   npm run media:status -- --list
   ```
2. Trim any raw song into a loudness-normalized **20-second 96 kbps MP3** (`-14 LUFS`, smooth fade-in/out, ~240 KB per clip) and convert cover art to **500×500 WebP** (requires `ffmpeg`):
   ```bash
   npm run media:clip -- --id 1990-kino-kukushka --audio ./raw/kukushka.mp3 --start 52 --cover ./raw/kino.jpg
   ```
   Or batch-process entire folders (`media-raw/clips/<songId>.mp3` and `media-raw/covers/<songId>.jpg`):
   ```bash
   npm run media:clip -- --batch
   ```
3. Files are written to:
   - `public/media/clips/<songId>.mp3`
   - `public/media/covers/<songId>.webp`

> **Vercel Size Tip**: 370 clips at 96 kbps (~240 KB each ≈ 88 MB) + 370 WebP covers (~25 KB each ≈ 9 MB) can live directly in `public/media/` or be uploaded to **Cloudflare R2 / Vercel Blob** — just set `NEXT_PUBLIC_MEDIA_BASE_URL=https://your-bucket-url` in Vercel Environment Variables.

## Deploy to Vercel (Easiest Setup)
1. Push this repo to GitHub (`avellir/saveone`).
2. Import the repository at [vercel.com/new](https://vercel.com/new) and click **Deploy** (zero build configuration required).
3. *(Optional, for persistent Global Rankings across all players)*: In your Vercel project → **Storage** → connect **Upstash Redis** (free tier). It automatically injects `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, which `src/lib/store.ts` detects automatically.
