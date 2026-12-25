import { NextResponse } from "next/server";
import { END_YEAR, START_YEAR, getSongsByYear } from "@/data/catalog";
import { resolveSongMedia, resolveSongsBatch } from "@/lib/mediaServerResolver";

const CACHE_HEADERS = {
  // 1-hour Vercel Edge CDN cache (well within Deezer signed preview URL lifetime)
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200",
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const yearParam = searchParams.get("year");
  const idParam = searchParams.get("id");
  const idsParam = searchParams.get("ids");

  if (yearParam) {
    const year = Number(yearParam);
    if (!Number.isInteger(year) || year < START_YEAR || year > END_YEAR) {
      return NextResponse.json({ error: "Invalid year" }, { status: 400 });
    }
    const songs = getSongsByYear(year);
    const items = await resolveSongsBatch(songs.map((s) => s.id));
    return NextResponse.json({ year, items }, { headers: CACHE_HEADERS });
  }

  if (idParam) {
    const item = await resolveSongMedia(idParam);
    if (!item) {
      return NextResponse.json({ error: "Unknown songId" }, { status: 404 });
    }
    return NextResponse.json(
      { items: { [idParam]: item } },
      { headers: CACHE_HEADERS }
    );
  }

  if (idsParam) {
    const ids = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 40);
    if (ids.length === 0) {
      return NextResponse.json({ items: {} }, { headers: CACHE_HEADERS });
    }
    const items = await resolveSongsBatch(ids);
    return NextResponse.json({ items }, { headers: CACHE_HEADERS });
  }

  return NextResponse.json(
    { error: "Provide ?year=YYYY, ?id=SONG_ID, or ?ids=ID1,ID2" },
    { status: 400 }
  );
}
