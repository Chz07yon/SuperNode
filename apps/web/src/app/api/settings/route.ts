import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_KEYS = new Set([
  "chamber_empty_cm",
  "chamber_full_cm",
  "chamber_nearly_full_pct",
  "rearm_distance_cm",
  "detect_distance_cm",
  "stale_timeout_s",
  "retention_days",
  "janitor_ttl_seconds",
  "high_accumulation_consecutive_captures",
  "stuck_waste_consecutive_readings",
  "push_cycles_per_hour_limit",
  "clear_hysteresis_captures",
  "min_object_count",
  "min_coverage_pct",
  "min_confidence",
  "roi_primary_zone",
  "roi_secondary_zone",
  "ai_moderate_coverage_pct",
  "ai_high_coverage_pct",
  "ai_overloading_coverage_pct",
  "ai_moderate_count",
  "ai_high_count",
  "ai_overloading_count",
  "ai_smoothing_window_frames",
  "servo_debris_pusher",
  "servo_bypass_gate",
]);

const NUMERIC_POSITIVE_KEYS = new Set([
  "chamber_empty_cm",
  "chamber_nearly_full_pct",
  "rearm_distance_cm",
  "detect_distance_cm",
  "stale_timeout_s",
  "retention_days",
  "janitor_ttl_seconds",
  "high_accumulation_consecutive_captures",
  "stuck_waste_consecutive_readings",
  "push_cycles_per_hour_limit",
  "clear_hysteresis_captures",
  "min_object_count",
  "min_coverage_pct",
  "min_confidence",
  "ai_moderate_coverage_pct",
  "ai_high_coverage_pct",
  "ai_overloading_coverage_pct",
  "ai_moderate_count",
  "ai_high_count",
  "ai_overloading_count",
  "ai_smoothing_window_frames",
]);

const SERVO_KEYS = new Set(["servo_debris_pusher", "servo_bypass_gate"]);
const ROI_KEYS = new Set(["roi_primary_zone", "roi_secondary_zone"]);

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      node_id?: string;
      values?: Record<string, string | null>;
      updated_by?: string;
    };

    const nodeId = (body.node_id || "node-01").trim();
    const values = body.values;
    if (!values || typeof values !== "object") {
      return NextResponse.json(
        { error: "Missing settings values payload." },
        { status: 400 }
      );
    }

    const upserts: Array<{
      node_id: string;
      key: string;
      value: string | null;
      source: "hardware";
    }> = [];

    for (const [key, rawVal] of Object.entries(values)) {
      if (!ALLOWED_KEYS.has(key)) {
        return NextResponse.json(
          { error: `Unsupported settings key: ${key}` },
          { status: 400 }
        );
      }

      const trimmed = rawVal === null || rawVal === undefined ? "" : String(rawVal).trim();
      if (trimmed === "") {
        upserts.push({ node_id: nodeId, key, value: null, source: "hardware" });
        continue;
      }

      if (SERVO_KEYS.has(key)) {
        const upper = trimmed.toUpperCase();
        if (upper !== "MG996R" && upper !== "SG90") {
          return NextResponse.json(
            { error: `${key} must be MG996R, SG90, or empty.` },
            { status: 400 }
          );
        }
        upserts.push({ node_id: nodeId, key, value: upper, source: "hardware" });
        continue;
      }

      if (ROI_KEYS.has(key)) {
        try {
          const parsed = JSON.parse(trimmed) as {
            x?: unknown;
            y?: unknown;
            w?: unknown;
            h?: unknown;
          };
          if (
            typeof parsed.x !== "number" ||
            typeof parsed.y !== "number" ||
            typeof parsed.w !== "number" ||
            typeof parsed.h !== "number"
          ) {
            throw new Error("Invalid ROI coordinates");
          }
          upserts.push({
            node_id: nodeId,
            key,
            value: JSON.stringify({
              x: Number(parsed.x.toFixed(4)),
              y: Number(parsed.y.toFixed(4)),
              w: Number(parsed.w.toFixed(4)),
              h: Number(parsed.h.toFixed(4)),
            }),
            source: "hardware",
          });
        } catch {
          return NextResponse.json(
            { error: `${key} must be valid normalized JSON {x,y,w,h}.` },
            { status: 400 }
          );
        }
        continue;
      }

      const num = Number(trimmed);
      if (!Number.isFinite(num)) {
        return NextResponse.json(
          { error: `${key} must be a valid number.` },
          { status: 400 }
        );
      }

      if (key === "chamber_full_cm") {
        if (num < 0) {
          return NextResponse.json(
            { error: "chamber_full_cm must be >= 0." },
            { status: 400 }
          );
        }
      } else if (NUMERIC_POSITIVE_KEYS.has(key) && num <= 0) {
        return NextResponse.json(
          { error: `${key} must be greater than 0.` },
          { status: 400 }
        );
      }

      if (key === "chamber_nearly_full_pct" && num > 100) {
        return NextResponse.json(
          { error: `${key} must be between 0 and 100.` },
          { status: 400 }
        );
      }

      if (key === "min_confidence" && (num <= 0 || num > 1)) {
        return NextResponse.json(
          { error: "min_confidence must be > 0 and <= 1." },
          { status: 400 }
        );
      }

      upserts.push({
        node_id: nodeId,
        key,
        value: String(num),
        source: "hardware",
      });
    }

    const emptyRow = upserts.find((u) => u.key === "chamber_empty_cm");
    const fullRow = upserts.find((u) => u.key === "chamber_full_cm");
    if (emptyRow?.value && fullRow?.value) {
      if (Number(emptyRow.value) <= Number(fullRow.value)) {
        return NextResponse.json(
          { error: "chamber_empty_cm must be strictly greater than chamber_full_cm." },
          { status: 400 }
        );
      }
    }

    const supabase = getSupabaseServerClient();
    const { error } = await supabase
      .from("settings")
      .upsert(upserts, { onConflict: "node_id,key" });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await supabase.from("events").insert({
      node_id: nodeId,
      event_type: "settings_updated",
      severity: "info",
      message: `Updated ${upserts.length} setting(s) via dashboard`,
      payload: {
        updated_keys: upserts.map((u) => u.key),
        updated_by: body.updated_by || "operator",
      },
      source: "hardware",
    });

    return NextResponse.json({ ok: true, count: upserts.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid settings request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
