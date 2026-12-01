import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set([
  "flow",
  "ultrasonic",
  "accumulation",
  "ai_detections",
  "overloading",
  "mechanical",
  "alerts",
  "chamber_cleaning",
  "incident_report",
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
  // UTF-8 BOM + CRLF so Microsoft Excel opens dates and UTF-8 text cleanly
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
      { error: "Valid ISO start and end timestamps are required" },
      { status: 400 }
    );
  }

  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();
  const supabase = getSupabaseServerClient();

  try {
    let csv = "";

    if (tab === "flow" || tab === "ultrasonic") {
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
      const rows = (data as Array<Record<string, unknown>>) || [];
      if (tab === "flow") {
        csv = buildCsv(
          [
            "bucket_ts",
            "node_id",
            "source",
            "sample_count",
            "flow_l_min_avg",
            "flow_l_min_min",
            "flow_l_min_max",
            "pulses_per_sec_avg",
            "pulses_per_sec_min",
            "pulses_per_sec_max",
          ],
          rows.map((r) => [
            r.bucket_ts,
            nodeId,
            r.dominant_source,
            r.sample_count,
            r.flow_l_min_avg,
            r.flow_l_min_min,
            r.flow_l_min_max,
            r.pulses_per_sec_avg,
            r.pulses_per_sec_min,
            r.pulses_per_sec_max,
          ])
        );
      } else {
        csv = buildCsv(
          [
            "bucket_ts",
            "node_id",
            "source",
            "sample_count",
            "ultrasonic_cm_avg",
            "ultrasonic_cm_min",
            "ultrasonic_cm_max",
          ],
          rows.map((r) => [
            r.bucket_ts,
            nodeId,
            r.dominant_source,
            r.sample_count,
            r.ultrasonic_cm_avg,
            r.ultrasonic_cm_min,
            r.ultrasonic_cm_max,
          ])
        );
      }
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
      const rows = (data as Array<Record<string, unknown>>) || [];
      csv = buildCsv(
        [
          "bucket_ts",
          "node_id",
          "source",
          "sample_count",
          "coverage_avg_pct",
          "coverage_min_pct",
          "coverage_max_pct",
          "object_count_avg",
          "object_count_max",
          "confidence_avg",
        ],
        rows.map((r) => [
          r.bucket_ts,
          nodeId,
          r.dominant_source,
          r.sample_count,
          r.coverage_avg,
          r.coverage_min,
          r.coverage_max,
          r.object_count_avg,
          r.object_count_max,
          r.confidence_avg,
        ])
      );
    } else if (tab === "ai_detections") {
      let query = supabase
        .from("ai_detections")
        .select("*")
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
      const rows = data || [];
      csv = buildCsv(
        [
          "id",
          "created_at",
          "node_id",
          "source",
          "label",
          "confidence",
          "coverage_pct",
          "accumulation_level",
          "total_count",
          "snapshot_path",
        ],
        rows.map((r) => {
          const meta = (r.metadata || {}) as Record<string, unknown>;
          return [
            r.id,
            r.created_at,
            r.node_id,
            r.source,
            r.label,
            r.confidence,
            meta.coverage_pct ?? "",
            meta.accumulation_level ?? "",
            meta.total_count ?? "",
            r.snapshot_path ?? "",
          ];
        })
      );
    } else if (tab === "overloading" || tab === "incident_report") {
      let evQuery = supabase
        .from("events")
        .select("*")
        .eq("node_id", nodeId)
        .in("event_type", ["waste_overloading", "decision_state_changed"])
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(2000);
      if (!includeSimulated) evQuery = evQuery.eq("source", "hardware");

      let alQuery = supabase
        .from("alerts")
        .select("*")
        .eq("node_id", nodeId)
        .in("alert_type", [
          "waste_overloading",
          "confirmed_overloading",
          "potential_blockage",
        ])
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (!includeSimulated) alQuery = alQuery.eq("source", "hardware");

      const [evRes, alRes] = await Promise.all([evQuery, alQuery]);
      if (evRes.error || alRes.error) {
        return NextResponse.json(
          { error: evRes.error?.message || alRes.error?.message },
          { status: 500 }
        );
      }

      const incidents: Array<{
        created_at: string;
        source: string;
        kind: string;
        severity: string;
        code: string;
        message: string;
        coverage_pct: unknown;
        object_count: unknown;
        snapshot_path: string | null;
      }> = [];

      for (const ev of evRes.data || []) {
        const payload = (ev.payload || {}) as Record<string, unknown>;
        if (
          ev.event_type === "decision_state_changed" &&
          payload.blockage_state !== "CONFIRMED_OVERLOADING" &&
          payload.blockage_state !== "POTENTIAL_BLOCKAGE"
        ) {
          continue;
        }
        incidents.push({
          created_at: ev.created_at,
          source: ev.source,
          kind: "event",
          severity: ev.severity,
          code: ev.event_type,
          message: ev.message,
          coverage_pct: payload.coverage_pct ?? "",
          object_count: payload.total_count ?? "",
          snapshot_path:
            typeof payload.snapshot_path === "string"
              ? payload.snapshot_path
              : null,
        });
      }

      for (const al of alRes.data || []) {
        const meta = (al.metadata || {}) as Record<string, unknown>;
        incidents.push({
          created_at: al.created_at,
          source: al.source,
          kind: `alert (${al.status})`,
          severity: al.severity,
          code: al.alert_type,
          message: `${al.title}: ${al.message}`,
          coverage_pct: meta.coverage_pct ?? "",
          object_count: meta.total_count ?? "",
          snapshot_path:
            typeof meta.snapshot_path === "string" ? meta.snapshot_path : null,
        });
      }

      incidents.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

      // Generate 7-day signed URLs for snapshot_path entries in incident_report
      const signedCache = new Map<string, string>();
      if (tab === "incident_report") {
        const uniquePaths = Array.from(
          new Set(
            incidents
              .map((i) => i.snapshot_path)
              .filter((p): p is string => Boolean(p))
          )
        );
        await Promise.all(
          uniquePaths.map(async (p) => {
            const { data: signed } = await supabase.storage
              .from("snapshots")
              .createSignedUrl(p, 604800);
            if (signed?.signedUrl) {
              signedCache.set(p, signed.signedUrl);
            }
          })
        );
      }

      csv = buildCsv(
        tab === "incident_report"
          ? [
              "created_at",
              "node_id",
              "source",
              "kind",
              "severity",
              "code",
              "summary",
              "coverage_pct",
              "object_count",
              "snapshot_path",
              "snapshot_signed_url_7d",
            ]
          : [
              "created_at",
              "node_id",
              "source",
              "kind",
              "severity",
              "code",
              "summary",
              "coverage_pct",
              "object_count",
              "snapshot_path",
            ],
        incidents.map((inc) =>
          tab === "incident_report"
            ? [
                inc.created_at,
                nodeId,
                inc.source,
                inc.kind,
                inc.severity,
                inc.code,
                inc.message,
                inc.coverage_pct,
                inc.object_count,
                inc.snapshot_path ?? "",
                inc.snapshot_path ? signedCache.get(inc.snapshot_path) ?? "" : "",
              ]
            : [
                inc.created_at,
                nodeId,
                inc.source,
                inc.kind,
                inc.severity,
                inc.code,
                inc.message,
                inc.coverage_pct,
                inc.object_count,
                inc.snapshot_path ?? "",
              ]
        )
      );
    } else if (tab === "mechanical") {
      let query = supabase
        .from("mechanical_operations")
        .select("*")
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
      csv = buildCsv(
        [
          "id",
          "created_at",
          "node_id",
          "source",
          "command_id",
          "action",
          "servo",
          "status",
          "duration_ms",
          "result",
        ],
        (data || []).map((r) => [
          r.id,
          r.created_at,
          r.node_id,
          r.source,
          r.command_id,
          r.action,
          r.servo,
          r.status,
          r.duration_ms,
          r.result,
        ])
      );
    } else if (tab === "alerts") {
      let query = supabase
        .from("alerts")
        .select("*")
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
      csv = buildCsv(
        [
          "id",
          "created_at",
          "updated_at",
          "node_id",
          "source",
          "alert_type",
          "severity",
          "status",
          "title",
          "message",
          "acknowledged_by",
          "acknowledged_at",
          "resolved_by",
          "resolved_at",
        ],
        (data || []).map((r) => [
          r.id,
          r.created_at,
          r.updated_at ?? "",
          r.node_id,
          r.source,
          r.alert_type,
          r.severity,
          r.status,
          r.title,
          r.message,
          r.acknowledged_by,
          r.acknowledged_at,
          r.resolved_by,
          r.resolved_at,
        ])
      );
    } else if (tab === "chamber_cleaning") {
      let chQuery = supabase
        .from("chamber_history")
        .select("*")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(2500);
      let mrQuery = supabase
        .from("maintenance_records")
        .select("*")
        .eq("node_id", nodeId)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .limit(2500);
      if (!includeSimulated) {
        chQuery = chQuery.eq("source", "hardware");
        mrQuery = mrQuery.eq("source", "hardware");
      }

      const [chRes, mrRes] = await Promise.all([chQuery, mrQuery]);
      if (chRes.error || mrRes.error) {
        return NextResponse.json(
          { error: chRes.error?.message || mrRes.error?.message },
          { status: 500 }
        );
      }

      const combined = [
        ...(chRes.data || []).map((r) => ({
          created_at: r.created_at,
          node_id: r.node_id,
          source: r.source,
          record_type: "chamber_history",
          action: r.event_type,
          fill_pct: r.fill_pct,
          ultrasonic_cm: r.ultrasonic_cm,
          performed_by: "",
          notes: r.notes,
        })),
        ...(mrRes.data || []).map((r) => ({
          created_at: r.created_at,
          node_id: r.node_id,
          source: r.source,
          record_type: "maintenance_records",
          action: r.action,
          fill_pct: "",
          ultrasonic_cm: "",
          performed_by: r.performed_by,
          notes: r.notes,
        })),
      ].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

      csv = buildCsv(
        [
          "created_at",
          "node_id",
          "source",
          "record_type",
          "event_or_action",
          "fill_pct",
          "ultrasonic_cm",
          "performed_by",
          "notes",
        ],
        combined.map((r) => [
          r.created_at,
          r.node_id,
          r.source,
          r.record_type,
          r.action,
          r.fill_pct,
          r.ultrasonic_cm,
          r.performed_by,
          r.notes,
        ])
      );
    }

    const fileDate = new Date().toISOString().slice(0, 10);
    const filename = `${nodeId}-${tab}-${fileDate}.csv`;

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "CSV export failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
