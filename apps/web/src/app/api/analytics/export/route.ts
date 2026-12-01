import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set([
  "ultrasonic",
  "readings_raw",
  "accumulation",
  "ai_detections",
  "cycles",
  "overloading",
  "alerts",
  "chamber_cleaning",
]);

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (
    str.includes(",") ||
    str.includes('"') ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const nodeId = (searchParams.get("node_id") || "node-01").trim();
  const tab = (searchParams.get("tab") || "").trim();
  const start = searchParams.get("start") || "";
  const end = searchParams.get("end") || "";
  const includeSimulated = searchParams.get("include_simulated") !== "false";
  const bucketSecondsRaw = Number(searchParams.get("bucket_s") || "300");
  const bucketSeconds =
    Number.isFinite(bucketSecondsRaw) && bucketSecondsRaw >= 10
      ? Math.round(bucketSecondsRaw)
      : 300;

  if (!VALID_TABS.has(tab)) {
    return NextResponse.json({ error: "Invalid export tab" }, { status: 400 });
  }

  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    return NextResponse.json(
      { error: "Valid start and end ISO timestamps are required." },
      { status: 400 }
    );
  }

  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();
  const supabase = getSupabaseServerClient();

  let csv = "";
  let filename = `${nodeId}_${tab}.csv`;

  try {
    if (tab === "ultrasonic") {
      const { data, error } = await supabase.rpc("analytics_readings_buckets", {
        p_node_id: nodeId,
        p_start: startIso,
        p_end: endIso,
        p_bucket_seconds: bucketSeconds,
        p_include_simulated: includeSimulated,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = (data || []) as Array<Record<string, unknown>>;
      csv = buildCsv(
        [
          "bucket_ts",
          "sample_count",
          "ultrasonic_cm_avg",
          "ultrasonic_cm_min",
          "ultrasonic_cm_max",
          "source",
        ],
        rows.map((r) => [
          r.bucket_ts,
          r.sample_count,
          r.ultrasonic_cm_avg,
          r.ultrasonic_cm_min,
          r.ultrasonic_cm_max,
          r.dominant_source,
        ])
      );
    } else if (tab === "readings_raw") {
      let query = supabase
        .from("readings")
        .select(
          "id,created_at,boot_id,reading_seq,cycle_id,ultrasonic_cm,device_uptime_ms,wifi_rssi,fw,source"
        )
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(5000);
      if (!includeSimulated) query = query.eq("source", "hardware");
      const { data, error } = await query;
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = (data || []) as Array<Record<string, unknown>>;
      csv = buildCsv(
        [
          "id",
          "created_at",
          "boot_id",
          "reading_seq",
          "cycle_id",
          "ultrasonic_cm",
          "device_uptime_ms",
          "wifi_rssi",
          "fw",
          "source",
        ],
        rows.map((r) => [
          r.id,
          r.created_at,
          r.boot_id,
          r.reading_seq,
          r.cycle_id,
          r.ultrasonic_cm,
          r.device_uptime_ms,
          r.wifi_rssi,
          r.fw,
          r.source,
        ])
      );
    } else if (tab === "accumulation") {
      const { data, error } = await supabase.rpc("analytics_ai_buckets", {
        p_node_id: nodeId,
        p_start: startIso,
        p_end: endIso,
        p_bucket_seconds: bucketSeconds,
        p_include_simulated: includeSimulated,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = (data || []) as Array<Record<string, unknown>>;
      csv = buildCsv(
        [
          "bucket_ts",
          "sample_count",
          "coverage_avg_pct",
          "coverage_min_pct",
          "coverage_max_pct",
          "object_count_avg",
          "object_count_max",
          "confidence_avg",
          "source",
        ],
        rows.map((r) => [
          r.bucket_ts,
          r.sample_count,
          r.coverage_avg,
          r.coverage_min,
          r.coverage_max,
          r.object_count_avg,
          r.object_count_max,
          r.confidence_avg,
          r.dominant_source,
        ])
      );
    } else if (tab === "ai_detections") {
      let query = supabase
        .from("ai_detections")
        .select(
          "id,created_at,cycle_id,frame_version,model_version,verdict,verdict_reason,latency_ms,image_purged_at,label,confidence,metadata,source"
        )
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(5000);
      if (!includeSimulated) query = query.eq("source", "hardware");

      const { data, error } = await query;
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = (data || []) as Array<{
        id: number;
        created_at: string;
        cycle_id: string | null;
        frame_version: number | null;
        model_version: string;
        verdict: string | null;
        verdict_reason: string | null;
        latency_ms: number | null;
        image_purged_at: string | null;
        label: string;
        confidence: number;
        metadata: Record<string, unknown> | null;
        source: string;
      }>;
      csv = buildCsv(
        [
          "id",
          "created_at",
          "cycle_id",
          "frame_version",
          "model_version",
          "verdict",
          "verdict_reason",
          "latency_ms",
          "image_purged_at",
          "accumulation_level",
          "coverage_pct",
          "total_count",
          "top_label",
          "confidence",
          "source",
        ],
        rows.map((r) => [
          r.id,
          r.created_at,
          r.cycle_id ?? "",
          r.frame_version ?? "",
          r.model_version ?? "none",
          r.verdict ?? "",
          r.verdict_reason ?? "",
          r.latency_ms ?? "",
          r.image_purged_at ?? "",
          r.metadata?.accumulation_level ?? "",
          r.metadata?.coverage_pct ?? "",
          r.metadata?.total_count ?? "",
          r.label,
          r.confidence,
          r.source,
        ])
      );
    } else if (tab === "cycles") {
      let cycQ = supabase
        .from("cycles")
        .select(
          "id,cycle_id,boot_id,outcome,skip_count,started_at,finished_at,source,created_at"
        )
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(5000);
      if (!includeSimulated) cycQ = cycQ.eq("source", "hardware");

      let aiQ = supabase
        .from("ai_detections")
        .select("cycle_id,verdict,verdict_reason,model_version,image_purged_at")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso);
      if (!includeSimulated) aiQ = aiQ.eq("source", "hardware");

      const [{ data: cycRows, error: cycErr }, { data: aiRows }] =
        await Promise.all([cycQ, aiQ]);
      if (cycErr) {
        return NextResponse.json({ error: cycErr.message }, { status: 500 });
      }
      const aiByCycle = new Map<
        string,
        {
          verdict: string | null;
          verdict_reason: string | null;
          model_version: string;
          image_purged_at: string | null;
        }
      >();
      for (const a of (aiRows || []) as Array<{
        cycle_id: string | null;
        verdict: string | null;
        verdict_reason: string | null;
        model_version: string;
        image_purged_at: string | null;
      }>) {
        if (a.cycle_id && !aiByCycle.has(a.cycle_id)) {
          aiByCycle.set(a.cycle_id, a);
        }
      }

      const rows = (cycRows || []) as Array<Record<string, unknown>>;
      csv = buildCsv(
        [
          "cycle_id",
          "boot_id",
          "outcome",
          "skip_count",
          "verdict",
          "verdict_reason",
          "model_version",
          "image_purged_at",
          "started_at",
          "finished_at",
          "source",
        ],
        rows.map((r) => {
          const cid = String(r.cycle_id || "");
          const ai = aiByCycle.get(cid);
          return [
            cid,
            r.boot_id ?? "",
            r.outcome,
            r.skip_count,
            ai?.verdict ?? "",
            ai?.verdict_reason ?? "",
            ai?.model_version ?? "",
            ai?.image_purged_at ?? "",
            r.started_at ?? "",
            r.finished_at ?? "",
            r.source,
          ];
        })
      );
    } else if (tab === "overloading") {
      let evQ = supabase
        .from("events")
        .select("id,created_at,event_type,severity,message,payload,source")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .in("event_type", ["decision_state_changed"])
        .order("created_at", { ascending: false })
        .limit(2500);
      let alQ = supabase
        .from("alerts")
        .select("id,created_at,alert_type,severity,title,message,status,source")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .in("alert_type", [
          "high_accumulation",
          "confirmed_overloading",
          "stuck_waste",
          "repeated_pushes_without_clearing",
          "chamber_full",
        ])
        .order("created_at", { ascending: false })
        .limit(2500);
      if (!includeSimulated) {
        evQ = evQ.eq("source", "hardware");
        alQ = alQ.eq("source", "hardware");
      }
      const [{ data: events, error: evErr }, { data: alerts, error: alErr }] =
        await Promise.all([evQ, alQ]);
      if (evErr || alErr) {
        return NextResponse.json(
          { error: evErr?.message || alErr?.message || "Query failed" },
          { status: 500 }
        );
      }

      const combined: Array<Array<unknown>> = [];
      for (const ev of (events || []) as Array<{
        created_at: string;
        event_type: string;
        severity: string;
        message: string;
        payload: Record<string, unknown>;
        source: string;
      }>) {
        const st = ev.payload?.blockage_state;
        if (st !== "HIGH_ACCUMULATION" && st !== "CONFIRMED_OVERLOADING") continue;
        combined.push([
          ev.created_at,
          "event",
          ev.event_type,
          ev.severity,
          ev.message,
          ev.source,
        ]);
      }
      for (const al of (alerts || []) as Array<Record<string, unknown>>) {
        combined.push([
          al.created_at,
          "alert",
          al.alert_type,
          al.severity,
          `${al.title}: ${al.message} (${al.status})`,
          al.source,
        ]);
      }
      csv = buildCsv(
        ["timestamp", "record_kind", "code", "severity", "message", "source"],
        combined
      );
    } else if (tab === "alerts") {
      let query = supabase
        .from("alerts")
        .select(
          "id,created_at,alert_type,severity,status,title,message,acknowledged_by,acknowledged_at,resolved_by,resolved_at,source"
        )
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(5000);
      if (!includeSimulated) query = query.eq("source", "hardware");

      const { data, error } = await query;
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = (data || []) as Array<Record<string, unknown>>;
      csv = buildCsv(
        [
          "id",
          "created_at",
          "alert_type",
          "severity",
          "status",
          "title",
          "message",
          "acknowledged_by",
          "acknowledged_at",
          "resolved_by",
          "resolved_at",
          "source",
        ],
        rows.map((r) => [
          r.id,
          r.created_at,
          r.alert_type,
          r.severity,
          r.status,
          r.title,
          r.message,
          r.acknowledged_by ?? "",
          r.acknowledged_at ?? "",
          r.resolved_by ?? "",
          r.resolved_at ?? "",
          r.source,
        ])
      );
    } else if (tab === "chamber_cleaning") {
      let chQ = supabase
        .from("chamber_history")
        .select("id,created_at,event_type,ultrasonic_cm,fill_pct,notes,source")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(2500);
      let mQ = supabase
        .from("maintenance_records")
        .select("id,created_at,action,performed_by,notes,source")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(2500);
      if (!includeSimulated) {
        chQ = chQ.eq("source", "hardware");
        mQ = mQ.eq("source", "hardware");
      }

      const [{ data: chRows, error: chErr }, { data: mRows, error: mErr }] =
        await Promise.all([chQ, mQ]);
      if (chErr || mErr) {
        return NextResponse.json(
          { error: chErr?.message || mErr?.message || "Query failed" },
          { status: 500 }
        );
      }

      const combined: Array<Array<unknown>> = [];
      for (const r of (chRows || []) as Array<Record<string, unknown>>) {
        combined.push([
          r.created_at,
          "chamber_history",
          r.event_type,
          r.ultrasonic_cm ?? "",
          r.fill_pct ?? "",
          "",
          r.notes ?? "",
          r.source,
        ]);
      }
      for (const r of (mRows || []) as Array<Record<string, unknown>>) {
        combined.push([
          r.created_at,
          "maintenance",
          r.action,
          "",
          "",
          r.performed_by,
          r.notes ?? "",
          r.source,
        ]);
      }
      csv = buildCsv(
        [
          "timestamp",
          "record_type",
          "action",
          "ultrasonic_cm",
          "fill_pct",
          "performed_by",
          "notes",
          "source",
        ],
        combined
      );
    }

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Export failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
