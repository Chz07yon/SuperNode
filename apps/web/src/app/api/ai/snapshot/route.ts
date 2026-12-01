import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const raw = searchParams.get("raw") === "1" ? "?raw=true" : "";
  const baseUrl = (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(
    /\/$/,
    ""
  );

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${baseUrl}/snapshot${raw}`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);

    if (!res.ok) {
      return NextResponse.json(
        { error: "CAMERA OFFLINE" },
        { status: res.status === 503 ? 503 : 502 }
      );
    }

    const buffer = await res.arrayBuffer();
    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "AI service unreachable" },
      { status: 503 }
    );
  }
}
