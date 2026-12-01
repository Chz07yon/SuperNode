import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_KEYS = new Set([
  "flow_pulses_per_litre",
  "chamber_empty_cm",
  "chamber_full_cm",
  "chamber_nearly_full_pct",
  "stale_timeout_s",
  "blockage_flow_drop_pct",
  "blockage_min_ai_confidence",
  "blockage_persistence_window_s",
  "servo_debris_pusher",
  "servo_bypass_gate",
  "roi_primary_zone",
  "roi_secondary_zone",
  "ai_moderate_coverage_pct",
  "ai_high_coverage_pct",
  "ai_overloading_coverage_pct",
  "ai_moderate_count",
  "ai_high_count",
  "ai_overloading_count",
  "ai_smoothing_window_frames",
  "flow_active_min_l_min",
  "flow_active_min_pulses_per_sec",
  "blockage_clear_windows",
  "command_expiry_s",
]);

const NUMERIC_POSITIVE_KEYS = new Set([
  "flow_pulses_per_litre",
  "chamber_empty_cm",
  "chamber_nearly_full_pct",
  "stale_timeout_s",
  "blockage_flow_drop_pct",
  "blockage_min_ai_confidence",
  "blockage_persistence_window_s",
  "ai_moderate_coverage_pct",
  "ai_high_coverage_pct",
  "ai_overloading_coverage_pct",
  "ai_moderate_count",
  "ai_high_count",
  "ai_overloading_count",
  "ai_smoothing_window_frames",
  "flow_active_min_l_min",
  "flow_active_min_pulses_per_sec",
  "blockage_clear_windows",
  "command_expiry_s",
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
        { error: "Request must include a values object" },
        { status: 400 }
      );
    }

    const rowsToUpsert: Array<{
      node_id: string;
      key: string;
      value: string | null;
      source: "hardware";
    }> = [];

    for (const [key, rawVal] of Object.entries(values)) {
      if (!ALLOWED_KEYS.has(key)) {
        return NextResponse.json(
          { error: `Unsupported setting key: ${key}` },
          { status: 400 }
        );
      }

      const trimmed = rawVal === null || rawVal === undefined ? "" : String(rawVal).trim();
      const normalized = trimmed === "" ? null : trimmed;

      if (normalized !== null) {
        if (SERVO_KEYS.has(key)) {
          const upper = normalized.toUpperCase();
          if (upper !== "MG996R" && upper !== "SG90") {
            return NextResponse.json(
              { error: `${key} must be MG996R or SG90` },
              { status: 400 }
            );
          }
          rowsToUpsert.push({ node_id: nodeId, key, value: upper, source: "hardware" });
          continue;
        }

        if (ROI_KEYS.has(key)) {
          try {
            const parsed = JSON.parse(normalized) as {
              x?: unknown;
              y?: unknown;
              w?: unknown;
              h?: unknown;
            };
            const x = Number(parsed.x);
            const y = Number(parsed.y);
            const w = Number(parsed.w);
            const h = Number(parsed.h);
            if (
              !Number.isFinite(x) ||
              !Number.isFinite(y) ||
              !Number.isFinite(w) ||
              !Number.isFinite(h) ||
              x < 0 ||
              y < 0 ||
              w <= 0 ||
              h <= 0 ||
              x + w > 1.001 ||
              y + h > 1.001
            ) {
              return NextResponse.json(
                { error: `${key} must contain normalized {x, y, w, h} within [0, 1]` },
                { status: 400 }
              );
            }
            rowsToUpsert.push({
              node_id: nodeId,
              key,
              value: JSON.stringify({
                x: Number(x.toFixed(4)),
                y: Number(y.toFixed(4)),
                w: Number(w.toFixed(4)),
                h: Number(h.toFixed(4)),
              }),
              source: "hardware",
            });
            continue;
          } catch {
            return NextResponse.json(
              { error: `${key} must be valid JSON` },
              { status: 400 }
            );
          }
        }

        const num = Number(normalized);
        if (!Number.isFinite(num)) {
          return NextResponse.json(
            { error: `${key} must be a valid number` },
            { status: 400 }
          );
        }
        if (NUMERIC_POSITIVE_KEYS.has(key) && num <= 0) {
          return NextResponse.json(
            { error: `${key} must be greater than 0` },
            { status: 400 }
          );
        }
        if (key === "chamber_full_cm" && num < 0) {
          return NextResponse.json(
            { error: "chamber_full_cm cannot be negative" },
            { status: 400 }
          );
        }
        if (
          (key === "chamber_nearly_full_pct" || key === "blockage_flow_drop_pct") &&
          num > 100
        ) {
          return NextResponse.json(
            { error: `${key} cannot exceed 100` },
            { status: 400 }
          );
        }
        if (key === "blockage_min_ai_confidence" && num > 1) {
          return NextResponse.json(
            { error: "blockage_min_ai_confidence must be between 0 and 1" },
            { status: 400 }
          );
        }
      }

      rowsToUpsert.push({
        node_id: nodeId,
        key,
        value: normalized,
        source: "hardware",
      });
    }

    // Cross-field checks
    const valMap = new Map(rowsToUpsert.map((r) => [r.key, r.value]));
    const emptyStr = valMap.get("chamber_empty_cm");
    const fullStr = valMap.get("chamber_full_cm");
    if (emptyStr && fullStr && Number(emptyStr) <= Number(fullStr)) {
      return NextResponse.json(
        {
          error:
            "chamber_empty_cm must be greater than chamber_full_cm (top-mounted ultrasonic distance decreases as chamber fills)",
        },
        { status: 400 }
      );
    }

    const pusherServo = valMap.get("servo_debris_pusher");
    const bypassServo = valMap.get("servo_bypass_gate");
    if (pusherServo && bypassServo && pusherServo === bypassServo) {
      return NextResponse.json(
        {
          error:
            "servo_debris_pusher and servo_bypass_gate cannot be assigned to the same physical servo",
        },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("settings")
      .upsert(rowsToUpsert, { onConflict: "node_id,key" })
      .select();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await supabase.from("events").insert({
      node_id: nodeId,
      event_type: "settings_updated",
      severity: "info",
      message: `Configuration updated (${rowsToUpsert.length} key(s))`,
      payload: {
        updated_by: body.updated_by || "operator",
        keys: rowsToUpsert.map((r) => r.key),
      },
      source: "hardware",
    });

    return NextResponse.json({ ok: true, settings: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
