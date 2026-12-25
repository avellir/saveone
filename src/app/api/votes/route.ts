import { NextResponse } from "next/server";
import { buildYearRanking, recordYearVote } from "@/lib/store";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const year = Number(searchParams.get("year"));
  if (!Number.isInteger(year) || year < 1990 || year > 2026) {
    return NextResponse.json({ error: "Invalid year" }, { status: 400 });
  }
  const ranking = buildYearRanking(year, {});
  return NextResponse.json(ranking);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      year?: number;
      songId?: string;
      previousSongId?: string;
    };

    if (
      typeof body.year !== "number" ||
      typeof body.songId !== "string" ||
      !body.songId
    ) {
      return NextResponse.json(
        { error: "year and songId are required" },
        { status: 400 }
      );
    }

    const ranking = await recordYearVote(
      body.year,
      body.songId,
      typeof body.previousSongId === "string" ? body.previousSongId : undefined
    );
    return NextResponse.json(ranking);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save vote";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
