import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function resolveCameraBaseUrl(rawUrl: string | null): string | null {
  const candidate = (
    rawUrl ||
    process.env.RHYX_CAMERA_URL ||
    "http://10.78.165.149"
  ).trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const action = (searchParams.get("action") || "status").trim();
  const version = (searchParams.get("v") || "").trim();
  const baseUrl = resolveCameraBaseUrl(searchParams.get("url"));

  if (!baseUrl) {
    return NextResponse.json(
      { error: "Invalid camera URL" },
      { status: 400 }
    );
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);

    if (action === "status") {
      const res = await fetch(`${baseUrl}/status`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);

      if (!res.ok) {
        return NextResponse.json({
          reachable: false,
          statusText: `HTTP ${res.status}`,
          readyVersion: null,
          cameraUrl: baseUrl,
        });
      }

      const text = (await res.text()).trim();
      let readyVersion: number | null = null;
      if (text.startsWith("READY:")) {
        const parsed = Number(text.slice("READY:".length).trim());
        if (Number.isFinite(parsed) && parsed > 0) {
          readyVersion = parsed;
        }
      }

      return NextResponse.json({
        reachable: true,
        statusText: text || "EMPTY",
        readyVersion,
        cameraUrl: baseUrl,
      });
    }

    if (action === "frame") {
      if (!/^\d+$/.test(version)) {
        clearTimeout(timer);
        return NextResponse.json(
          { error: "Numeric frame version v is required" },
          { status: 400 }
        );
      }

      const res = await fetch(`${baseUrl}/frame?v=${version}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);

      if (!res.ok) {
        return NextResponse.json(
          { error: `Frame retrieval failed (HTTP ${res.status})` },
          { status: 502 }
        );
      }

      const buf = await res.arrayBuffer();
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "no-store",
        },
      });
    }

    if (action === "viewed") {
      if (!/^\d+$/.test(version)) {
        clearTimeout(timer);
        return NextResponse.json(
          { error: "Numeric frame version v is required" },
          { status: 400 }
        );
      }

      const res = await fetch(`${baseUrl}/viewed?v=${version}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      return NextResponse.json({ ok: res.ok });
    }

    if (action === "capture") {
      const res = await fetch(`${baseUrl}/capture`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      const text = (await res.text()).trim();
      return NextResponse.json(
        { ok: res.ok, message: text || (res.ok ? "CAPTURE REQUESTED" : "CAPTURE FAILED") },
        { status: res.ok ? 200 : 502 }
      );
    }

    clearTimeout(timer);
    return NextResponse.json({ error: "Unsupported camera action" }, { status: 400 });
  } catch {
    if (action === "status") {
      return NextResponse.json({
        reachable: false,
        statusText: "CAMERA OFFLINE",
        readyVersion: null,
        cameraUrl: baseUrl,
      });
    }
    return NextResponse.json(
      { error: "CAMERA OFFLINE" },
      { status: 503 }
    );
  }
}
