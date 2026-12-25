import { NextResponse } from "next/server";
import { recordDeathmatchResult } from "@/lib/store";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      winnerId?: string;
      matchWins?: string[];
    };

    if (typeof body.winnerId !== "string" || !body.winnerId) {
      return NextResponse.json(
        { error: "winnerId is required" },
        { status: 400 }
      );
    }

    await recordDeathmatchResult(
      body.winnerId,
      Array.isArray(body.matchWins) ? body.matchWins : []
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to record deathmatch";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
