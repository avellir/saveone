import { NextResponse } from "next/server";

const ALLOWED_HOST_SUFFIXES = [
  ".mzstatic.com",
  ".dzcdn.net",
  ".deezer.com",
];

function isAllowedUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const target = searchParams.get("url");
  if (!target) {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  const parsed = isAllowedUrl(target);
  if (!parsed) {
    return NextResponse.json({ error: "Disallowed cover host" }, { status: 403 });
  }

  try {
    const upstream = await fetch(parsed.toString(), { cache: "force-cache" });
    if (!upstream.ok) {
      return new NextResponse(null, { status: upstream.status });
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return NextResponse.json({ error: "Not an image" }, { status: 415 });
    }
    const bytes = await upstream.arrayBuffer();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, s-maxage=604800",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to fetch cover" }, { status: 502 });
  }
}
