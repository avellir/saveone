import { NextResponse } from "next/server";
import { getFullRankings } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = await getFullRankings();
  return NextResponse.json(payload);
}
