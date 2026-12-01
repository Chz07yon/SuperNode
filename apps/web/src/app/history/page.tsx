"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/lib/supabase/browser";
import type {
  AiDetectionRow,
  AlertRow,
  ChamberHistoryRow,
  CycleRow,
  EventRow,
  MaintenanceRecordRow,
  ReadingRow,
} from "@/lib/types";
import {
  BucketRangeChart,
  type BucketChartPoint,
} from "@/components/analytics/BucketRangeChart";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";

type AnalyticsTab =
  | "ultrasonic"
  | "readings_raw"
  | "accumulation"
  | "ai_detections"
  | "cycles"
  | "overloading"
  | "alerts"
  | "chamber_cleaning";

type RangePreset = "1h" | "24h" | "7d" | "custom";

const TABS: Array<{ id: AnalyticsTab; label: string }> = [
  { id: "ultrasonic", label: "Ultrasonic Trend" },
  { id: "readings_raw", label: "Readings Log" },
  { id: "accumulation", label: "Accumulation Trend" },
  { id: "ai_detections", label: "AI Detections" },
  { id: "cycles", label: "Cycles & Outcomes" },
  { id: "overloading", label: "Overloading Incidents" },
  { id: "alerts", label: "Alerts" },
  { id: "chamber_cleaning", label: "Chamber Cleaning" },
];

interface ReadingsBucketRow {
  bucket_ts: string;
  sample_count: number;
  ultrasonic_cm_avg: number | null;
  ultrasonic_cm_min: number | null;
  ultrasonic_cm_max: number | null;
  has_simulated: boolean;
  dominant_source: string;
}

interface AiBucketRow {
  bucket_ts: string;
  sample_count: number;
  coverage_avg: number | null;
  coverage_min: number | null;
  coverage_max: number | null;
  object_count_avg: number | null;
  object_count_max: number | null;
  confidence_avg: number | null;
  has_simulated: boolean;
  dominant_source: string;
}

function toLocalDatetimeInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function chooseBucketSeconds(startMs: number, endMs: number): {
  seconds: number;
  label: string;
} {
  const spanS = Math.max(60, Math.round((endMs - startMs) / 1000));
  if (spanS <= 3600) return { seconds: 60, label: "1 min" };
  if (spanS <= 86400) return { seconds: 900, label: "15 min" };
  if (spanS <= 7 * 86400) return { seconds: 3600, label: "1 hr" };
  const dynamic = Math.ceil(spanS / 160 / 60) * 60;
  return {
    seconds: Math.max(3600, dynamic),
    label: `${Math.round(Math.max(3600, dynamic) / 60)} min`,
  };
}

function SourceCell({ source }: { source: string }) {
  return (
    <div className="flex items-center gap-1.5 font-mono text-[11px]">
      <span
        className={
          source === "simulated"
            ? "text-amber-300"
            : source === "mixed"
            ? "text-cyan-300"
            : "text-slate-300"
        }
      >
        {source}
      </span>
      {(source === "simulated" || source === "mixed") && (
        <DemoBadge source="simulated" />
      )}
    </div>
  );
}

export default function HistoryAnalyticsPage() {
  const { nodeId, sourceFilter } = useNodeContext();

  const [activeTab, setActiveTab] = useState<AnalyticsTab>("ultrasonic");
  const [preset, setPreset] = useState<RangePreset>("24h");
  const [customStart, setCustomStart] = useState<string>(() =>
    toLocalDatetimeInput(Date.now() - 24 * 3600 * 1000)
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    toLocalDatetimeInput(Date.now())
  );
  const [includeSimulated, setIncludeSimulated] = useState<boolean>(
    sourceFilter !== "hardware"
  );

  useEffect(() => {
    if (sourceFilter === "hardware") {
      setIncludeSimulated(false);
    } else {
      setIncludeSimulated(true);
    }
  }, [sourceFilter]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [readingBuckets, setReadingBuckets] = useState<ReadingsBucketRow[]>([]);
  const [rawReadings, setRawReadings] = useState<ReadingRow[]>([]);
  const [aiBuckets, setAiBuckets] = useState<AiBucketRow[]>([]);
  const [aiRows, setAiRows] = useState<AiDetectionRow[]>([]);
  const [cycleRows, setCycleRows] = useState<CycleRow[]>([]);
  const [overloadEvents, setOverloadEvents] = useState<EventRow[]>([]);
  const [overloadAlerts, setOverloadAlerts] = useState<AlertRow[]>([]);
  const [alertRows, setAlertRows] = useState<AlertRow[]>([]);
  const [chamberRows, setChamberRows] = useState<ChamberHistoryRow[]>([]);
  const [maintRows, setMaintRows] = useState<MaintenanceRecordRow[]>([]);

  const resolveRange = useCallback(() => {
    const now = Date.now();
    if (preset === "1h") return { startMs: now - 3600 * 1000, endMs: now };
    if (preset === "24h") return { startMs: now - 24 * 3600 * 1000, endMs: now };
    if (preset === "7d") return { startMs: now - 7 * 24 * 3600 * 1000, endMs: now };
    const s = Date.parse(customStart);
    const e = Date.parse(customEnd);
    return {
      startMs: Number.isFinite(s) ? s : now - 24 * 3600 * 1000,
      endMs: Number.isFinite(e) && e > s ? e : now,
    };
  }, [preset, customStart, customEnd]);

  const { startMs, endMs } = resolveRange();
  const bucketInfo = useMemo(
    () => chooseBucketSeconds(startMs, endMs),
    [startMs, endMs]
  );

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);

    const { startMs: sMs, endMs: eMs } = resolveRange();
    const startIso = new Date(sMs).toISOString();
    const endIso = new Date(eMs).toISOString();
    const bSec = chooseBucketSeconds(sMs, eMs).seconds;
    const supabase = getSupabaseBrowserClient();

    try {
      if (activeTab === "ultrasonic") {
        const { data, error: rpcErr } = await supabase.rpc(
          "analytics_readings_buckets",
          {
            p_node_id: nodeId,
            p_start: startIso,
            p_end: endIso,
            p_bucket_seconds: bSec,
            p_include_simulated: includeSimulated,
          }
        );
        if (rpcErr) throw rpcErr;
        setReadingBuckets((data || []) as ReadingsBucketRow[]);
      } else if (activeTab === "readings_raw") {
        let q = supabase
          .from("readings")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(300);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error: qErr } = await q;
        if (qErr) throw qErr;
        setRawReadings((data || []) as ReadingRow[]);
      } else if (activeTab === "accumulation") {
        const { data, error: rpcErr } = await supabase.rpc(
          "analytics_ai_buckets",
          {
            p_node_id: nodeId,
            p_start: startIso,
            p_end: endIso,
            p_bucket_seconds: bSec,
            p_include_simulated: includeSimulated,
          }
        );
        if (rpcErr) throw rpcErr;
        setAiBuckets((data || []) as AiBucketRow[]);
      } else if (activeTab === "ai_detections") {
        let q = supabase
          .from("ai_detections")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(250);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error: qErr } = await q;
        if (qErr) throw qErr;
        setAiRows((data || []) as AiDetectionRow[]);
      } else if (activeTab === "cycles") {
        let cq = supabase
          .from("cycles")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(250);
        let aq = supabase
          .from("ai_detections")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(300);
        if (!includeSimulated) {
          cq = cq.eq("source", "hardware");
          aq = aq.eq("source", "hardware");
        }
        const [{ data: cData, error: cErr }, { data: aData, error: aErr }] =
          await Promise.all([cq, aq]);
        if (cErr) throw cErr;
        if (aErr) throw aErr;
        setCycleRows((cData || []) as CycleRow[]);
        setAiRows((aData || []) as AiDetectionRow[]);
      } else if (activeTab === "overloading") {
        let evQ = supabase
          .from("events")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .in("event_type", ["decision_state_changed"])
          .order("created_at", { ascending: false })
          .limit(200);
        let alQ = supabase
          .from("alerts")
          .select("*")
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
          .limit(200);
        if (!includeSimulated) {
          evQ = evQ.eq("source", "hardware");
          alQ = alQ.eq("source", "hardware");
        }
        const [{ data: evData, error: evErr }, { data: alData, error: alErr }] =
          await Promise.all([evQ, alQ]);
        if (evErr) throw evErr;
        if (alErr) throw alErr;
        setOverloadEvents((evData || []) as EventRow[]);
        setOverloadAlerts((alData || []) as AlertRow[]);
      } else if (activeTab === "alerts") {
        let q = supabase
          .from("alerts")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(250);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error: qErr } = await q;
        if (qErr) throw qErr;
        setAlertRows((data || []) as AlertRow[]);
      } else if (activeTab === "chamber_cleaning") {
        let chQ = supabase
          .from("chamber_history")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(200);
        let mQ = supabase
          .from("maintenance_records")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(200);
        if (!includeSimulated) {
          chQ = chQ.eq("source", "hardware");
          mQ = mQ.eq("source", "hardware");
        }
        const [{ data: chData, error: chErr }, { data: mData, error: mErr }] =
          await Promise.all([chQ, mQ]);
        if (chErr) throw chErr;
        if (mErr) throw mErr;
        setChamberRows((chData || []) as ChamberHistoryRow[]);
        setMaintRows((mData || []) as MaintenanceRecordRow[]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed loading history");
    } finally {
      setLoading(false);
    }
  }, [activeTab, includeSimulated, nodeId, resolveRange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const ultrasonicChartData: BucketChartPoint[] = useMemo(
    () =>
      readingBuckets.map((b) => ({
        label: new Date(b.bucket_ts).toLocaleTimeString([], {
          month: preset === "7d" || preset === "custom" ? "numeric" : undefined,
          day: preset === "7d" || preset === "custom" ? "numeric" : undefined,
          hour: "2-digit",
          minute: "2-digit",
        }),
        avg: b.ultrasonic_cm_avg,
        min: b.ultrasonic_cm_min,
        max: b.ultrasonic_cm_max,
      })),
    [readingBuckets, preset]
  );

  const accumulationChartData: BucketChartPoint[] = useMemo(
    () =>
      aiBuckets.map((b) => ({
        label: new Date(b.bucket_ts).toLocaleTimeString([], {
          month: preset === "7d" || preset === "custom" ? "numeric" : undefined,
          day: preset === "7d" || preset === "custom" ? "numeric" : undefined,
          hour: "2-digit",
          minute: "2-digit",
        }),
        avg: b.coverage_avg,
        min: b.coverage_min,
        max: b.coverage_max,
      })),
    [aiBuckets, preset]
  );

  const aiByCycle = useMemo(() => {
    const map = new Map<string, AiDetectionRow>();
    for (const a of aiRows) {
      if (a.cycle_id && !map.has(a.cycle_id)) map.set(a.cycle_id, a);
    }
    return map;
  }, [aiRows]);

  const exportUrl = (tab: AnalyticsTab) => {
    const sIso = new Date(startMs).toISOString();
    const eIso = new Date(endMs).toISOString();
    return `/api/analytics/export?node_id=${encodeURIComponent(
      nodeId
    )}&tab=${encodeURIComponent(tab)}&start=${encodeURIComponent(
      sIso
    )}&end=${encodeURIComponent(eIso)}&include_simulated=${String(
      includeSimulated
    )}&bucket_s=${bucketInfo.seconds}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            History & Analytics
          </h2>
          <p className="text-xs text-slate-400">
            Date-filtered ultrasonic telemetry, ephemeral AI metadata, cycle outcomes, alerts, and CSV exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={exportUrl(activeTab)}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-700 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900"
          >
            <Download className="h-3.5 w-3.5" />
            Export Current Tab CSV
          </a>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded border border-navy-700 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-600"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <section className="flex flex-wrap items-end justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {(["1h", "24h", "7d", "custom"] as RangePreset[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPreset(p)}
              className={`rounded border px-2.5 py-1 font-mono text-xs uppercase ${
                preset === p
                  ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                  : "border-navy-700 bg-navy-950 text-slate-400 hover:text-slate-100"
              }`}
            >
              {p === "custom" ? "Custom Range" : `Last ${p}`}
            </button>
          ))}

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="datetime-local"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded border border-navy-700 bg-navy-950 px-2 py-1 font-mono text-xs text-slate-200"
              />
              <span className="text-slate-500">to</span>
              <input
                type="datetime-local"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded border border-navy-700 bg-navy-950 px-2 py-1 font-mono text-xs text-slate-200"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
            <input
              type="checkbox"
              checked={includeSimulated}
              onChange={(e) => setIncludeSimulated(e.target.checked)}
              className="rounded border-navy-600 bg-navy-950"
            />
            Include simulated (DEMO) data
          </label>
          <span className="font-mono text-[11px] text-slate-500">
            Bucket: {bucketInfo.label}
          </span>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-navy-700 pb-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`rounded border px-2.5 py-1 text-xs font-medium ${
              activeTab === t.id
                ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                : "border-navy-700 bg-navy-900 text-slate-400 hover:text-slate-100"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded border border-red-800 bg-red-950/60 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}

      {activeTab === "ultrasonic" && (
        <div className="space-y-3">
          <BucketRangeChart
            title="Ultrasonic Distance (Avg / Min / Max)"
            unit="cm"
            data={ultrasonicChartData}
            bucketLabel={bucketInfo.label}
            loading={loading}
          />
          <div className="rounded border border-navy-700 bg-navy-900 p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Aggregated Ultrasonic Buckets ({readingBuckets.length})
            </h3>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Bucket</th>
                    <th className="py-2 pr-3">Samples</th>
                    <th className="py-2 pr-3">Avg (cm)</th>
                    <th className="py-2 pr-3">Min (cm)</th>
                    <th className="py-2 pr-3">Max (cm)</th>
                    <th className="py-2">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {readingBuckets.map((b) => (
                    <tr key={b.bucket_ts}>
                      <td className="py-1.5 pr-3 font-mono text-slate-300">
                        {new Date(b.bucket_ts).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">{b.sample_count}</td>
                      <td className="py-1.5 pr-3 font-mono text-slate-100">
                        {b.ultrasonic_cm_avg ?? "—"}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">
                        {b.ultrasonic_cm_min ?? "—"}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">
                        {b.ultrasonic_cm_max ?? "—"}
                      </td>
                      <td className="py-1.5">
                        <SourceCell source={b.dominant_source} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "readings_raw" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-4">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Boot ID</th>
                  <th className="py-2 pr-3">Seq</th>
                  <th className="py-2 pr-3">Cycle ID</th>
                  <th className="py-2 pr-3">Ultrasonic (cm)</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {rawReadings.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-3 font-mono text-slate-400">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-slate-300">{r.boot_id || "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-300">{r.reading_seq ?? "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-300">{r.cycle_id || "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-100">
                      {r.ultrasonic_cm ?? "NULL"}
                    </td>
                    <td className="py-1.5">
                      <SourceCell source={r.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "accumulation" && (
        <div className="space-y-3">
          <BucketRangeChart
            title="Waste Coverage % (Avg / Min / Max)"
            unit="%"
            data={accumulationChartData}
            bucketLabel={bucketInfo.label}
            loading={loading}
          />
          <div className="rounded border border-navy-700 bg-navy-900 p-4">
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Bucket</th>
                    <th className="py-2 pr-3">Samples</th>
                    <th className="py-2 pr-3">Cov Avg %</th>
                    <th className="py-2 pr-3">Obj Avg / Max</th>
                    <th className="py-2">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {aiBuckets.map((b) => (
                    <tr key={b.bucket_ts}>
                      <td className="py-1.5 pr-3 font-mono text-slate-300">
                        {new Date(b.bucket_ts).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">{b.sample_count}</td>
                      <td className="py-1.5 pr-3 font-mono text-slate-100">
                        {b.coverage_avg ?? "—"}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-300">
                        {b.object_count_avg ?? "—"} / {b.object_count_max ?? "—"}
                      </td>
                      <td className="py-1.5">
                        <SourceCell source={b.dominant_source} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "ai_detections" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-4">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Cycle ID</th>
                  <th className="py-2 pr-3">Verdict</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 pr-3">Purged</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {aiRows.map((d) => (
                  <tr key={d.id}>
                    <td className="py-1.5 pr-3 font-mono text-slate-400">
                      {new Date(d.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-slate-200">{d.cycle_id || "—"}</td>
                    <td className="py-1.5 pr-3 font-mono font-semibold text-slate-100">
                      {d.verdict ?? "NULL"}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-300">{d.verdict_reason || "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-400">{d.model_version}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-400">
                      {d.image_purged_at
                        ? new Date(d.image_purged_at).toLocaleTimeString()
                        : "Pending"}
                    </td>
                    <td className="py-1.5">
                      <SourceCell source={d.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "cycles" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-4">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Cycle ID</th>
                  <th className="py-2 pr-3">Boot ID</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">Skips</th>
                  <th className="py-2 pr-3">AI Verdict / Reason</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {cycleRows.map((c) => {
                  const ai = aiByCycle.get(c.cycle_id);
                  return (
                    <tr key={c.id}>
                      <td className="py-1.5 pr-3 font-mono text-slate-200">{c.cycle_id}</td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">{c.boot_id || "—"}</td>
                      <td className="py-1.5 pr-3 font-mono font-semibold text-slate-100">
                        {c.outcome}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-300">{c.skip_count}</td>
                      <td className="py-1.5 pr-3 text-slate-300">
                        {ai
                          ? `${ai.verdict ?? "NULL"} (${ai.verdict_reason || "—"})`
                          : "No AI row"}
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-slate-400">
                        {ai ? ai.model_version : "—"}
                      </td>
                      <td className="py-1.5">
                        <SourceCell source={c.source} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "overloading" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-4">
          <div className="max-h-96 overflow-y-auto space-y-2 text-xs">
            {overloadEvents
              .filter((e) => {
                const st = (e.payload || {}).blockage_state;
                return st === "HIGH_ACCUMULATION" || st === "CONFIRMED_OVERLOADING";
              })
              .map((ev) => (
                <div
                  key={`ev-${ev.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 p-2.5"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-100">
                      {ev.event_type}
                    </span>
                    <p className="text-slate-400">{ev.message}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SourceCell source={ev.source} />
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                </div>
              ))}
            {overloadAlerts.map((al) => (
              <div
                key={`al-${al.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 p-2.5"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-100">
                    {al.alert_type} ({al.status})
                  </span>
                  <p className="text-slate-400">{al.message}</p>
                </div>
                <div className="flex items-center gap-2">
                  <SourceCell source={al.source} />
                  <span className="font-mono text-[11px] text-slate-500">
                    {new Date(al.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === "alerts" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-4">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Message</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {alertRows.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1.5 pr-3 font-mono text-slate-400">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-slate-200">{a.alert_type}</td>
                    <td className="py-1.5 pr-3">
                      <StatusBadge
                        tone={
                          a.severity === "critical"
                            ? "critical"
                            : a.severity === "warning"
                            ? "warning"
                            : "info"
                        }
                        label={a.severity}
                        showDot={false}
                      />
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-slate-300">{a.status}</td>
                    <td className="py-1.5 pr-3 text-slate-300">{a.message}</td>
                    <td className="py-1.5">
                      <SourceCell source={a.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "chamber_cleaning" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded border border-navy-700 bg-navy-900 p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase text-slate-300">
              Chamber History ({chamberRows.length})
            </h3>
            <div className="max-h-80 overflow-y-auto space-y-2 text-xs">
              {chamberRows.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded border border-navy-700 bg-navy-950 p-2"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-200">
                      {c.event_type}
                    </span>
                    <div className="text-slate-400">{c.notes || "—"}</div>
                  </div>
                  <SourceCell source={c.source} />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded border border-navy-700 bg-navy-900 p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase text-slate-300">
              Maintenance Records ({maintRows.length})
            </h3>
            <div className="max-h-80 overflow-y-auto space-y-2 text-xs">
              {maintRows.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded border border-navy-700 bg-navy-950 p-2"
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-200">
                      {m.action}
                    </span>
                    <div className="text-slate-400">
                      {m.performed_by}: {m.notes || "—"}
                    </div>
                  </div>
                  <SourceCell source={m.source} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
