import { NextResponse } from "next/server";
import type { AccumulationLevel, AiServiceStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const VALID_LEVELS = new Set<AccumulationLevel>([
  "NORMAL",
  "MODERATE",
  "HIGH",
  "OVERLOADING",
]);

function makeOffline(detail: string): AiServiceStatus {
  return {
    serviceReachable: false,
    cameraOnline: false,
    modelConnected: false,
    streamUrl: null,
    fps: 0,
    accumulationLevel: "NORMAL",
    overallCoveragePct: 0,
    primaryZoneCoveragePct: null,
    secondaryZoneCoveragePct: null,
    objectCount: 0,
    counts: {},
    lastFrameAt: null,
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
      return NextResponse.json(makeOffline(`AI service returned HTTP ${res.status}`));
    }

    const data = (await res.json()) as {
      camera_online?: boolean;
      model_connected?: boolean;
      fps?: number;
      accumulation_level?: string;
      overall_coverage_pct?: number;
      primary_zone_coverage_pct?: number | null;
      secondary_zone_coverage_pct?: number | null;
      object_count?: number;
      counts?: Record<string, number>;
      last_frame_at?: string | null;
      detail?: string;
    };

    const cameraOnline = Boolean(data.camera_online);
    const modelConnected = Boolean(data.model_connected);
    const levelRaw = (data.accumulation_level || "NORMAL").toUpperCase() as AccumulationLevel;
    const accumulationLevel = VALID_LEVELS.has(levelRaw) ? levelRaw : "NORMAL";

    const payload: AiServiceStatus = {
      serviceReachable: true,
      cameraOnline,
      modelConnected,
      streamUrl: cameraOnline ? `${baseUrl}/stream` : null,
      fps: typeof data.fps === "number" ? data.fps : 0,
      accumulationLevel,
      overallCoveragePct:
        typeof data.overall_coverage_pct === "number" ? data.overall_coverage_pct : 0,
      primaryZoneCoveragePct:
        typeof data.primary_zone_coverage_pct === "number"
          ? data.primary_zone_coverage_pct
          : null,
      secondaryZoneCoveragePct:
        typeof data.secondary_zone_coverage_pct === "number"
          ? data.secondary_zone_coverage_pct
          : null,
      objectCount: typeof data.object_count === "number" ? data.object_count : 0,
      counts: data.counts && typeof data.counts === "object" ? data.counts : {},
      lastFrameAt: data.last_frame_at || null,
      detail: data.detail || "Connected to AI service",
    };

    return NextResponse.json(payload);
  } catch {
    return NextResponse.json(makeOffline(`AI service unreachable at ${baseUrl}`));
  }
}
