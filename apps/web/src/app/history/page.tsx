"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Eye, FileWarning, RefreshCw } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/lib/supabase/browser";
import type {
  AiDetectionRow,
  AlertRow,
  ChamberHistoryRow,
  DataSource,
  EventRow,
  MaintenanceRecordRow,
  MechanicalOperationRow,
} from "@/lib/types";
import {
  BucketRangeChart,
  type BucketChartPoint,
} from "@/components/analytics/BucketRangeChart";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";

type AnalyticsTab =
  | "ultrasonic"
  | "accumulation"
  | "ai_detections"
  | "overloading"
  | "mechanical"
  | "alerts"
  | "chamber_cleaning";

type RangePreset = "1h" | "24h" | "7d" | "custom";

const TABS: Array<{ id: AnalyticsTab; label: string }> = [
  { id: "ultrasonic", label: "Ultrasonic" },
  { id: "accumulation", label: "Accumulation Trend" },
  { id: "ai_detections", label: "AI Detections" },
  { id: "overloading", label: "Overloading Incidents" },
  { id: "mechanical", label: "Mechanical Ops" },
  { id: "alerts", label: "Alerts" },
  { id: "chamber_cleaning", label: "Chamber Cleaning" },
];

interface ReadingsBucketRow {
  bucket_ts: string;
  sample_count: number;
  flow_l_min_avg: number | null;
  flow_l_min_min: number | null;
  flow_l_min_max: number | null;
  pulses_per_sec_avg: number | null;
  pulses_per_sec_min: number | null;
  pulses_per_sec_max: number | null;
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
  const {
    nodeId,
    sourceFilter,
    alerts: ctxAlerts,
    mechanicalOperations: ctxMech,
    chamberHistory: ctxChamber,
    maintenanceRecords: ctxMaint,
  } = useNodeContext();

  const [activeTab, setActiveTab] = useState<AnalyticsTab>("ultrasonic");
  const [preset, setPreset] = useState<RangePreset>("24h");
  const [hideSimulated, setHideSimulated] = useState<boolean>(
    sourceFilter === "hardware"
  );

  const [rangeAnchorMs, setRangeAnchorMs] = useState<number>(() => Date.now());
  const [customStart, setCustomStart] = useState<string>(() =>
    toLocalDatetimeInput(Date.now() - 24 * 3600 * 1000)
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    toLocalDatetimeInput(Date.now())
  );

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [readingBuckets, setReadingBuckets] = useState<ReadingsBucketRow[]>([]);
  const [aiBuckets, setAiBuckets] = useState<AiBucketRow[]>([]);
  const [aiRows, setAiRows] = useState<AiDetectionRow[]>([]);
  const [overloadingEvents, setOverloadingEvents] = useState<EventRow[]>([]);
  const [overloadingAlerts, setOverloadingAlerts] = useState<AlertRow[]>([]);
  const [mechRows, setMechRows] = useState<MechanicalOperationRow[]>([]);
  const [alertRows, setAlertRows] = useState<AlertRow[]>([]);
  const [chamberRows, setChamberRows] = useState<ChamberHistoryRow[]>([]);
  const [maintRows, setMaintRows] = useState<MaintenanceRecordRow[]>([]);

  const [signedPreview, setSignedPreview] = useState<{
    url: string;
    title: string;
  } | null>(null);

  const { startIso, endIso, bucket } = useMemo(() => {
    let startMs = rangeAnchorMs - 24 * 3600 * 1000;
    let endMs = rangeAnchorMs;
    if (preset === "1h") {
      startMs = rangeAnchorMs - 3600 * 1000;
    } else if (preset === "24h") {
      startMs = rangeAnchorMs - 24 * 3600 * 1000;
    } else if (preset === "7d") {
      startMs = rangeAnchorMs - 7 * 24 * 3600 * 1000;
    } else {
      const parsedStart = Date.parse(customStart);
      const parsedEnd = Date.parse(customEnd);
      if (
        Number.isFinite(parsedStart) &&
        Number.isFinite(parsedEnd) &&
        parsedStart < parsedEnd
      ) {
        startMs = parsedStart;
        endMs = parsedEnd;
      }
    }
    return {
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(endMs).toISOString(),
      bucket: chooseBucketSeconds(startMs, endMs),
    };
  }, [preset, rangeAnchorMs, customStart, customEnd]);

  const fetchTabData = useCallback(async () => {
    const includeSimulated = !hideSimulated;
    const now = Date.now();
    const iso = (m: number) => new Date(now - m * 60000).toISOString();

    if (!isSupabaseConfigured()) {
      setLoadError(null);
      if (!includeSimulated) {
        setReadingBuckets([]);
        setAiBuckets([]);
        setAiRows([]);
        setOverloadingEvents([]);
        setOverloadingAlerts([]);
        setMechRows([]);
        setAlertRows([]);
        setChamberRows([]);
        setMaintRows([]);
        return;
      }

      setReadingBuckets([
        {
          bucket_ts: iso(45),
          sample_count: 12,
          flow_l_min_avg: null,
          flow_l_min_min: null,
          flow_l_min_max: null,
          pulses_per_sec_avg: null,
          pulses_per_sec_min: null,
          pulses_per_sec_max: null,
          ultrasonic_cm_avg: 21.2,
          ultrasonic_cm_min: 20.5,
          ultrasonic_cm_max: 21.8,
          has_simulated: true,
          dominant_source: "simulated",
        },
        {
          bucket_ts: iso(30),
          sample_count: 12,
          flow_l_min_avg: null,
          flow_l_min_min: null,
          flow_l_min_max: null,
          pulses_per_sec_avg: null,
          pulses_per_sec_min: null,
          pulses_per_sec_max: null,
          ultrasonic_cm_avg: 19.9,
          ultrasonic_cm_min: 19.4,
          ultrasonic_cm_max: 20.4,
          has_simulated: true,
          dominant_source: "simulated",
        },
        {
          bucket_ts: iso(15),
          sample_count: 12,
          flow_l_min_avg: null,
          flow_l_min_min: null,
          flow_l_min_max: null,
          pulses_per_sec_avg: null,
          pulses_per_sec_min: null,
          pulses_per_sec_max: null,
          ultrasonic_cm_avg: 18.8,
          ultrasonic_cm_min: 18.3,
          ultrasonic_cm_max: 19.3,
          has_simulated: true,
          dominant_source: "simulated",
        },
      ]);

      setAiBuckets([
        {
          bucket_ts: iso(45),
          sample_count: 8,
          coverage_avg: 4.5,
          coverage_min: 1.0,
          coverage_max: 8.2,
          object_count_avg: 1,
          object_count_max: 2,
          confidence_avg: 0.72,
          has_simulated: true,
          dominant_source: "simulated",
        },
        {
          bucket_ts: iso(30),
          sample_count: 8,
          coverage_avg: 9.8,
          coverage_min: 6.0,
          coverage_max: 14.5,
          object_count_avg: 2,
          object_count_max: 3,
          confidence_avg: 0.78,
          has_simulated: true,
          dominant_source: "simulated",
        },
        {
          bucket_ts: iso(15),
          sample_count: 8,
          coverage_avg: 6.2,
          coverage_min: 3.1,
          coverage_max: 9.0,
          object_count_avg: 1,
          object_count_max: 2,
          confidence_avg: 0.75,
          has_simulated: true,
          dominant_source: "simulated",
        },
      ]);

      setAiRows([
        {
          id: 901,
          node_id: nodeId,
          label: "plastic bag",
          confidence: 0.78,
          bbox: [],
          blockage_score: 0.14,
          snapshot_path: null,
          metadata: { coverage_pct: 14.2, accumulation_level: "MODERATE" },
          source: "simulated",
          created_at: iso(12),
        },
        {
          id: 902,
          node_id: nodeId,
          label: "wrapper",
          confidence: 0.69,
          bbox: [],
          blockage_score: 0.08,
          snapshot_path: null,
          metadata: { coverage_pct: 8.1, accumulation_level: "NORMAL" },
          source: "simulated",
          created_at: iso(25),
        },
      ]);

      setOverloadingEvents([
        {
          id: 801,
          node_id: nodeId,
          event_type: "decision_state_changed",
          severity: "warning",
          message: "Sample debris alert near primary screen (cleared after push cycle)",
          payload: { blockage_state: "POTENTIAL_BLOCKAGE" },
          source: "simulated",
          created_at: iso(40),
        },
      ]);
      setOverloadingAlerts([]);
      setMechRows(ctxMech.slice(0, 3));
      setAlertRows(ctxAlerts.slice(0, 3));
      setChamberRows(ctxChamber.slice(0, 3));
      setMaintRows(ctxMaint.slice(0, 3));
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      const supabase = getSupabaseBrowserClient();

      if (activeTab === "ultrasonic") {
        const { data, error } = await supabase.rpc(
          "analytics_readings_buckets",
          {
            p_node_id: nodeId,
            p_start: startIso,
            p_end: endIso,
            p_bucket_seconds: bucket.seconds,
            p_include_simulated: includeSimulated,
          }
        );
        if (error) throw error;
        setReadingBuckets((data as ReadingsBucketRow[]) || []);
      } else if (activeTab === "accumulation") {
        const { data, error } = await supabase.rpc("analytics_ai_buckets", {
          p_node_id: nodeId,
          p_start: startIso,
          p_end: endIso,
          p_bucket_seconds: bucket.seconds,
          p_include_simulated: includeSimulated,
        });
        if (error) throw error;
        setAiBuckets((data as AiBucketRow[]) || []);
      } else if (activeTab === "ai_detections") {
        let q = supabase
          .from("ai_detections")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(300);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error } = await q;
        if (error) throw error;
        setAiRows((data as AiDetectionRow[]) || []);
      } else if (activeTab === "overloading") {
        let evQ = supabase
          .from("events")
          .select("*")
          .eq("node_id", nodeId)
          .in("event_type", ["waste_overloading", "decision_state_changed"])
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(200);
        let alQ = supabase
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
          .limit(200);
        if (!includeSimulated) {
          evQ = evQ.eq("source", "hardware");
          alQ = alQ.eq("source", "hardware");
        }
        const [evRes, alRes] = await Promise.all([evQ, alQ]);
        if (evRes.error) throw evRes.error;
        if (alRes.error) throw alRes.error;
        setOverloadingEvents((evRes.data as EventRow[]) || []);
        setOverloadingAlerts((alRes.data as AlertRow[]) || []);
      } else if (activeTab === "mechanical") {
        let q = supabase
          .from("mechanical_operations")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(300);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error } = await q;
        if (error) throw error;
        setMechRows((data as MechanicalOperationRow[]) || []);
      } else if (activeTab === "alerts") {
        let q = supabase
          .from("alerts")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(300);
        if (!includeSimulated) q = q.eq("source", "hardware");
        const { data, error } = await q;
        if (error) throw error;
        setAlertRows((data as AlertRow[]) || []);
      } else if (activeTab === "chamber_cleaning") {
        let chQ = supabase
          .from("chamber_history")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(200);
        let mrQ = supabase
          .from("maintenance_records")
          .select("*")
          .eq("node_id", nodeId)
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .order("created_at", { ascending: false })
          .limit(200);
        if (!includeSimulated) {
          chQ = chQ.eq("source", "hardware");
          mrQ = mrQ.eq("source", "hardware");
        }
        const [chRes, mrRes] = await Promise.all([chQ, mrQ]);
        if (chRes.error) throw chRes.error;
        if (mrRes.error) throw mrRes.error;
        setChamberRows((chRes.data as ChamberHistoryRow[]) || []);
        setMaintRows((mrRes.data as MaintenanceRecordRow[]) || []);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load analytics data"
      );
    } finally {
      setLoading(false);
    }
  }, [
    activeTab,
    nodeId,
    startIso,
    endIso,
    bucket.seconds,
    hideSimulated,
    ctxAlerts,
    ctxMech,
    ctxChamber,
    ctxMaint,
  ]);

  useEffect(() => {
    void fetchTabData();
  }, [fetchTabData]);

  const formatBucketLabel = (ts: string) => {
    const d = new Date(ts);
    return preset === "7d" || preset === "custom"
      ? `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const ultrasonicChartData: BucketChartPoint[] = useMemo(
    () =>
      readingBuckets.map((b) => ({
        label: formatBucketLabel(b.bucket_ts),
        avg: b.ultrasonic_cm_avg,
        min: b.ultrasonic_cm_min,
        max: b.ultrasonic_cm_max,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readingBuckets, preset]
  );

  const accumulationChartData: BucketChartPoint[] = useMemo(
    () =>
      aiBuckets.map((b) => ({
        label: formatBucketLabel(b.bucket_ts),
        avg: b.coverage_avg,
        min: b.coverage_min,
        max: b.coverage_max,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aiBuckets, preset]
  );

  const buildExportHref = (exportTab: string) => {
    const params = new URLSearchParams({
      node_id: nodeId,
      tab: exportTab,
      start: startIso,
      end: endIso,
      include_simulated: String(!hideSimulated),
      bucket_s: String(bucket.seconds),
    });
    return `/api/analytics/export?${params.toString()}`;
  };

  const openSignedSnapshot = async (path: string, title: string) => {
    const res = await fetch(
      `/api/snapshots/signed-url?path=${encodeURIComponent(path)}`,
      { cache: "no-store" }
    );
    const data = (await res.json()) as { signedUrl?: string };
    if (res.ok && data.signedUrl) {
      setSignedPreview({ url: data.signedUrl, title });
    }
  };

  const combinedOverloading = useMemo(() => {
    const items: Array<{
      id: string;
      created_at: string;
      source: DataSource;
      kind: string;
      severity: string;
      summary: string;
      snapshot_path: string | null;
    }> = [];

    for (const ev of overloadingEvents) {
      const p = (ev.payload || {}) as Record<string, unknown>;
      if (
        ev.event_type === "decision_state_changed" &&
        p.blockage_state !== "CONFIRMED_OVERLOADING" &&
        p.blockage_state !== "POTENTIAL_BLOCKAGE"
      ) {
        continue;
      }
      items.push({
        id: `ev-${ev.id}`,
        created_at: ev.created_at,
        source: ev.source,
        kind: ev.event_type,
        severity: ev.severity,
        summary: ev.message,
        snapshot_path:
          typeof p.snapshot_path === "string" ? p.snapshot_path : null,
      });
    }
    for (const al of overloadingAlerts) {
      const m = (al.metadata || {}) as Record<string, unknown>;
      items.push({
        id: `al-${al.id}`,
        created_at: al.created_at,
        source: al.source,
        kind: `${al.alert_type} (${al.status})`,
        severity: al.severity,
        summary: `${al.title}: ${al.message}`,
        snapshot_path:
          typeof m.snapshot_path === "string" ? m.snapshot_path : null,
      });
    }
    return items.sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
    );
  }, [overloadingEvents, overloadingAlerts]);

  return (
    <div className="space-y-4">
      {/* Header + Export Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            History & Analytics
          </h2>
          <p className="text-xs text-slate-400">
            SQL-bucketed multi-day trends, incident audits, and Excel-ready CSV exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={buildExportHref(activeTab)}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-700 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900"
          >
            <Download className="h-3.5 w-3.5" />
            Export Tab CSV
          </a>
          <a
            href={buildExportHref("incident_report")}
            className="inline-flex items-center gap-1.5 rounded border border-amber-700 bg-amber-950 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-900"
          >
            <FileWarning className="h-3.5 w-3.5" />
            Incident Report CSV
          </a>
        </div>
      </div>

      {/* Shared Date-Range Picker + Hide Simulated Toggle */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Range:
          </span>
          {(["1h", "24h", "7d", "custom"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setRangeAnchorMs(Date.now());
                setPreset(p);
              }}
              className={`rounded border px-2.5 py-1 font-mono text-xs ${
                preset === p
                  ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                  : "border-navy-700 bg-navy-950 text-slate-400 hover:text-slate-200"
              }`}
            >
              {p === "custom" ? "Custom" : p.toUpperCase()}
            </button>
          ))}

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="datetime-local"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded border border-navy-600 bg-navy-950 px-2 py-1 font-mono text-xs text-slate-200"
              />
              <span className="text-xs text-slate-500">→</span>
              <input
                type="datetime-local"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded border border-navy-600 bg-navy-950 px-2 py-1 font-mono text-xs text-slate-200"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setRangeAnchorMs(Date.now());
              void fetchTabData();
            }}
            className="inline-flex items-center gap-1 rounded border border-navy-700 bg-navy-950 px-2.5 py-1 text-xs text-slate-300 hover:border-cyan-600"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={hideSimulated}
            onChange={(e) => setHideSimulated(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-navy-600 bg-navy-950 accent-cyan-500"
          />
          <span>Hide simulated (DEMO) data</span>
        </label>
      </section>

      {/* 8 Analytics Tabs */}
      <nav className="flex flex-wrap gap-1.5 border-b border-navy-700 pb-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`rounded border px-3 py-1.5 text-xs font-medium ${
              activeTab === t.id
                ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                : "border-navy-700 bg-navy-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {loadError && (
        <div className="rounded border border-red-700 bg-red-950/60 px-3 py-2 text-xs text-red-200">
          {loadError}
        </div>
      )}

      {/* Tab Content */}
      {activeTab === "ultrasonic" && (
        <div className="space-y-4">
          <BucketRangeChart
            title="Ultrasonic Distance (Avg / Min / Max)"
            unit="cm"
            data={ultrasonicChartData}
            bucketLabel={bucket.label}
            loading={loading}
          />
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Aggregated Ultrasonic Buckets ({readingBuckets.length})
            </h3>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Bucket</th>
                    <th className="py-1.5 pr-2">Source</th>
                    <th className="py-1.5 pr-2">Samples</th>
                    <th className="py-1.5 pr-2">Avg (cm)</th>
                    <th className="py-1.5 pr-2">Min (cm)</th>
                    <th className="py-1.5">Max (cm)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {[...readingBuckets].reverse().map((b) => (
                    <tr key={b.bucket_ts}>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                        {new Date(b.bucket_ts).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-2">
                        <SourceCell source={b.dominant_source} />
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">
                        {b.sample_count}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-100">
                        {b.ultrasonic_cm_avg ?? "—"}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">
                        {b.ultrasonic_cm_min ?? "—"}
                      </td>
                      <td className="py-1.5 font-mono text-slate-400">
                        {b.ultrasonic_cm_max ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "accumulation" && (
        <div className="space-y-4">
          <BucketRangeChart
            title="AI Waste Coverage Trend (Avg / Min / Max)"
            unit="%"
            data={accumulationChartData}
            bucketLabel={bucket.label}
            loading={loading}
          />
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Aggregated AI Coverage Buckets ({aiBuckets.length})
            </h3>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Bucket</th>
                    <th className="py-1.5 pr-2">Source</th>
                    <th className="py-1.5 pr-2">Samples</th>
                    <th className="py-1.5 pr-2">Avg Cov %</th>
                    <th className="py-1.5 pr-2">Max Cov %</th>
                    <th className="py-1.5">Max Objects</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {[...aiBuckets].reverse().map((b) => (
                    <tr key={b.bucket_ts}>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                        {new Date(b.bucket_ts).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-2">
                        <SourceCell source={b.dominant_source} />
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">
                        {b.sample_count}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-100">
                        {b.coverage_avg ?? "—"}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">
                        {b.coverage_max ?? "—"}
                      </td>
                      <td className="py-1.5 font-mono text-slate-300">
                        {b.object_count_max ?? "—"}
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
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            AI Detections ({aiRows.length})
          </h3>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">Source</th>
                  <th className="py-1.5 pr-2">Top Label</th>
                  <th className="py-1.5 pr-2">Confidence</th>
                  <th className="py-1.5 pr-2">Coverage %</th>
                  <th className="py-1.5">Level</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {aiRows.map((r) => {
                  const meta = (r.metadata || {}) as Record<string, unknown>;
                  return (
                    <tr key={r.id}>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-2">
                        <SourceCell source={r.source} />
                      </td>
                      <td className="py-1.5 pr-2 font-medium text-slate-100">
                        {r.label}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-cyan-300">
                        {(r.confidence * 100).toFixed(1)}%
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-300">
                        {typeof meta.coverage_pct === "number"
                          ? `${meta.coverage_pct.toFixed(1)}%`
                          : "—"}
                      </td>
                      <td className="py-1.5 font-mono text-slate-300">
                        {String(meta.accumulation_level || "—")}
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
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Overloading & Blockage Incidents ({combinedOverloading.length})
          </h3>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">Source</th>
                  <th className="py-1.5 pr-2">Type</th>
                  <th className="py-1.5 pr-2">Summary</th>
                  <th className="py-1.5">Snapshot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {combinedOverloading.map((inc) => (
                  <tr key={inc.id}>
                    <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                      {new Date(inc.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-2">
                      <SourceCell source={inc.source} />
                    </td>
                    <td className="py-1.5 pr-2">
                      <StatusBadge
                        tone={inc.severity === "critical" ? "critical" : "warning"}
                        label={inc.kind}
                      />
                    </td>
                    <td className="py-1.5 pr-2 text-slate-200">{inc.summary}</td>
                    <td className="py-1.5">
                      {inc.snapshot_path ? (
                        <button
                          type="button"
                          onClick={() =>
                            void openSignedSnapshot(
                              inc.snapshot_path!,
                              inc.summary
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-cyan-700 bg-cyan-950 px-2 py-0.5 text-[11px] text-cyan-200"
                        >
                          <Eye className="h-3 w-3" />
                          View
                        </button>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "mechanical" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Mechanical Operations ({mechRows.length})
          </h3>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">Source</th>
                  <th className="py-1.5 pr-2">Action</th>
                  <th className="py-1.5 pr-2">Servo</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5 pr-2">Duration</th>
                  <th className="py-1.5">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {mechRows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-2">
                      <SourceCell source={r.source} />
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-100">
                      {r.action}
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-300">
                      {r.servo}
                    </td>
                    <td className="py-1.5 pr-2">
                      <StatusBadge
                        tone={r.status === "done" ? "normal" : "critical"}
                        label={r.status}
                      />
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-400">
                      {r.duration_ms !== null ? `${r.duration_ms} ms` : "—"}
                    </td>
                    <td className="py-1.5 text-slate-300">{r.result || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "alerts" && (
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Historical Alerts ({alertRows.length})
          </h3>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Created</th>
                  <th className="py-1.5 pr-2">Source</th>
                  <th className="py-1.5 pr-2">Severity</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5 pr-2">Title</th>
                  <th className="py-1.5">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {alertRows.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-2">
                      <SourceCell source={a.source} />
                    </td>
                    <td className="py-1.5 pr-2">
                      <StatusBadge
                        tone={
                          a.severity === "critical"
                            ? "critical"
                            : a.severity === "warning"
                            ? "warning"
                            : "info"
                        }
                        label={a.severity}
                      />
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-300">
                      {a.status}
                    </td>
                    <td className="py-1.5 pr-2 font-medium text-slate-100">
                      {a.title}
                    </td>
                    <td className="py-1.5 text-slate-300">{a.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "chamber_cleaning" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Chamber History ({chamberRows.length})
            </h3>
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Time</th>
                    <th className="py-1.5 pr-2">Source</th>
                    <th className="py-1.5 pr-2">Event</th>
                    <th className="py-1.5 pr-2">Fill %</th>
                    <th className="py-1.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {chamberRows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-2">
                        <SourceCell source={r.source} />
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-100">
                        {r.event_type}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-300">
                        {r.fill_pct !== null ? `${r.fill_pct}%` : "—"}
                      </td>
                      <td className="py-1.5 text-slate-400">{r.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Maintenance Records ({maintRows.length})
            </h3>
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Time</th>
                    <th className="py-1.5 pr-2">Source</th>
                    <th className="py-1.5 pr-2">Action</th>
                    <th className="py-1.5 pr-2">By</th>
                    <th className="py-1.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {maintRows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                        {new Date(r.created_at).toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-2">
                        <SourceCell source={r.source} />
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-100">
                        {r.action}
                      </td>
                      <td className="py-1.5 pr-2 text-slate-300">
                        {r.performed_by}
                      </td>
                      <td className="py-1.5 text-slate-400">{r.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {signedPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setSignedPreview(null)}
        >
          <div
            className="w-full max-w-3xl rounded border border-navy-600 bg-navy-900 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                {signedPreview.title}
              </span>
              <button
                type="button"
                onClick={() => setSignedPreview(null)}
                className="rounded border border-navy-700 px-2 py-0.5 text-xs text-slate-300"
              >
                Close
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={signedPreview.url}
              alt={signedPreview.title}
              className="w-full rounded border border-navy-700"
            />
          </div>
        </div>
      )}
    </div>
  );
}
