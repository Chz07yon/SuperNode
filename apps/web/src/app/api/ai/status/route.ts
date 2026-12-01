import { NextResponse } from "next/server";
import type { AiServiceStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

function makeOffline(detail: string): AiServiceStatus {
  return {
    serviceReachable: false,
    bridgeOnline: false,
    mainEspOnline: false,
    cameraOnline: false,
    modelConnected: false,
    modelVersion: "none",
    collectMode: false,
    lastBeat: null,
    detail,
  };
}

export async function GET() {
  const baseUrl = (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(
    /\/$/,
    ""
  );

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${baseUrl}/status`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);

    if (!res.ok) {
      return NextResponse.json(makeOffline(`Bridge service returned HTTP ${res.status}`));
    }

    const data = (await res.json()) as {
      bridge_online?: boolean;
      main_esp_online?: boolean;
      camera_online?: boolean;
      model_connected?: boolean;
      model_version?: string;
      collect_mode?: boolean;
      last_beat?: string | null;
      detector_detail?: string;
    };

    const payload: AiServiceStatus = {
      serviceReachable: true,
      bridgeOnline: Boolean(data.bridge_online ?? true),
      mainEspOnline: Boolean(data.main_esp_online),
      cameraOnline: Boolean(data.camera_online),
      modelConnected: Boolean(data.model_connected),
      modelVersion: data.model_version || "none",
      collectMode: Boolean(data.collect_mode),
      lastBeat: data.last_beat || null,
      detail: data.detector_detail || "Connected to local bridge service",
    };

    return NextResponse.json(payload);
  } catch {
    return NextResponse.json(makeOffline(`Bridge service unreachable at ${baseUrl}`));
  }
}
