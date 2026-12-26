import { NextResponse } from "next/server";
import { END_YEAR, START_YEAR, getSongsByYear } from "@/data/catalog";
import {
  resolveSongMedia,
  resolveSongsBatch,
  type ResolvedSongMedia,
} from "@/lib/mediaServerResolver";

function buildCacheHeaders(
  items: Record<string, ResolvedSongMedia>,
  forceFresh: boolean
): Record<string, string> {
  if (forceFresh) {
    return { "Cache-Control": "no-store" };
  }
  const hasExpiringDeezer = Object.values(items).some(
    (item) => item.previewSource === "deezer"
  );
  if (hasExpiringDeezer) {
    // Deezer signed preview URLs expire after ~15m; cap Vercel Edge cache to 5m!
    return {
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
    };
  }
  return {
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200",
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const yearParam = searchParams.get("year");
  const idParam = searchParams.get("id");
  const idsParam = searchParams.get("ids");
  const forceFresh = searchParams.get("fresh") === "1";

  if (yearParam) {
    const year = Number(yearParam);
    if (!Number.isInteger(year) || year < START_YEAR || year > END_YEAR) {
      return NextResponse.json({ error: "Invalid year" }, { status: 400 });
    }
    const songs = getSongsByYear(year);
    const items = await resolveSongsBatch(
      songs.map((s) => s.id),
      3,
      { forceFresh }
    );
    return NextResponse.json(
      { year, items },
      { headers: buildCacheHeaders(items, forceFresh) }
    );
  }

  if (idParam) {
    const item = await resolveSongMedia(idParam, { forceFresh });
    if (!item) {
      return NextResponse.json({ error: "Unknown songId" }, { status: 404 });
    }
    const items = { [idParam]: item };
    return NextResponse.json(
      { items },
      { headers: buildCacheHeaders(items, forceFresh) }
    );
  }

  if (idsParam) {
    const ids = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 40);
    if (ids.length === 0) {
      return NextResponse.json({ items: {} }, { headers: { "Cache-Control": "no-store" } });
    }
    const items = await resolveSongsBatch(ids, 3, { forceFresh });
    return NextResponse.json(
      { items },
      { headers: buildCacheHeaders(items, forceFresh) }
    );
  }

  return NextResponse.json(
    { error: "Provide ?year=YYYY, ?id=SONG_ID, or ?ids=ID1,ID2" },
    { status: 400 }
  );
}
