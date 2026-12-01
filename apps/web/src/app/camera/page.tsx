"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, Camera, CameraOff, RefreshCw } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

const LEVEL_TONE: Record<string, BadgeTone> = {
  NORMAL: "normal",
  MODERATE: "info",
  HIGH: "warning",
  OVERLOADING: "critical",
};

export default function CameraAiPage() {
  const {
    aiStatus,
    refreshAiStatus,
    aiDetections,
    cycles,
    bridgeOnline,
    cameraOnline,
    modelConnected,
  } = useNodeContext();

  const detectionByCycle = useMemo(() => {
    const map = new Map<string, (typeof aiDetections)[number]>();
    for (const d of aiDetections) {
      if (d.cycle_id && !map.has(d.cycle_id)) {
        map.set(d.cycle_id, d);
      }
    }
    return map;
  }, [aiDetections]);

  const lastCycle = cycles[0] || null;
  const lastAi =
    (lastCycle?.cycle_id ? detectionByCycle.get(lastCycle.cycle_id) : undefined) ||
    aiDetections[0] ||
    null;

  const lastHasModel = Boolean(lastAi && lastAi.model_version && lastAi.model_version !== "none");
  const lastLevel = lastHasModel
    ? String(lastAi?.metadata?.accumulation_level || "").toUpperCase() || null
    : null;
  const lastCounts =
    lastHasModel && lastAi?.metadata?.counts && typeof lastAi.metadata.counts === "object"
      ? (lastAi.metadata.counts as Record<string, number>)
      : {};
  const lastCoverage =
    lastHasModel && typeof lastAi?.metadata?.coverage_pct === "number"
      ? lastAi.metadata.coverage_pct
      : null;
  const lastObjCount =
    lastHasModel && typeof lastAi?.metadata?.total_count === "number"
      ? lastAi.metadata.total_count
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Camera & AI Verification (Metadata Only)
          </h2>
          <p className="text-xs text-slate-400">
            Ephemeral RGB565 frame processing on the local bridge. Images are never displayed or stored in Supabase.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 rounded border border-navy-700 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-600"
          >
            ROI & Model Thresholds
          </Link>
          <button
            type="button"
            onClick={() => void refreshAiStatus()}
            className="inline-flex items-center gap-1.5 rounded border border-navy-700 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Bridge Status
          </button>
        </div>
      </div>

      {/* Device & Model Status Strip */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            tone={bridgeOnline ? "normal" : "critical"}
            label={bridgeOnline ? "Bridge Online" : "BRIDGE OFFLINE"}
          />
          <StatusBadge
            tone={cameraOnline ? "normal" : "warning"}
            label={cameraOnline ? "ESP32-CAM Online" : "CAMERA OFFLINE"}
          />
          <StatusBadge
            tone={modelConnected ? "normal" : "warning"}
            label={
              modelConnected
                ? `Model ${aiStatus.modelVersion}`
                : "AI MODEL NOT CONNECTED"
            }
          />
        </div>
        <div className="font-mono text-xs text-slate-400">
          Collect Mode: {aiStatus.collectMode ? "ON (local /dataset/raw only)" : "OFF"}
        </div>
      </section>

      {!modelConnected && (
        <div className="flex items-start gap-2.5 rounded border border-amber-700 bg-amber-950/60 p-3.5 text-xs text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <div className="font-mono font-bold uppercase">
              AI MODEL NOT CONNECTED
            </div>
            <p className="mt-1 text-amber-200/90">
              Empty model slot active (<code className="font-mono">NullDetector</code>). Camera-based
              accumulation level, <code className="font-mono">WASTE_DETECTED</code>, and{" "}
              <code className="font-mono">HIGH_ACCUMULATION</code> are{" "}
              <span className="font-semibold">Not available until a model is connected</span>.
              The bridge answers ESP32 verdict polls with <code className="font-mono">PUSH</code> (reason:{" "}
              <code className="font-mono">no-ai</code>) so ultrasonic cleaning continues uninterrupted.
            </p>
          </div>
        </div>
      )}

      {!cameraOnline && (
        <div className="flex items-center gap-2.5 rounded border border-red-800/80 bg-red-950/40 p-3.5 text-xs text-red-200">
          <CameraOff className="h-4 w-4 shrink-0 text-red-400" />
          <span>
            <strong>CAMERA OFFLINE:</strong> Bridge cannot reach ESP32-CAM{" "}
            <code className="font-mono">/status</code>. Main ESP32 cycles fall back to ultrasonic-only push.
          </span>
        </div>
      )}

      {/* Last Cycle Metadata Card (NO IMAGE) */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-2.5">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-cyan-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Last Capture & Cycle Verdict
            </h3>
            <DemoBadge source={lastAi?.source || lastCycle?.source} />
          </div>
          <span className="font-mono text-xs text-slate-400">
            {lastAi?.created_at
              ? new Date(lastAi.created_at).toLocaleString()
              : lastCycle?.finished_at
              ? new Date(lastCycle.finished_at).toLocaleString()
              : "No cycle recorded"}
          </span>
        </div>

        {!lastAi && !lastCycle ? (
          <p className="text-xs text-slate-500">
            No capture or cycle metadata recorded yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded border border-navy-700 bg-navy-950 p-3">
              <div className="text-[10px] uppercase text-slate-500">Cycle & Time</div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
                {lastCycle?.cycle_id || lastAi?.cycle_id || "—"}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Frame v{lastAi?.frame_version ?? "—"} · Model{" "}
                <span className="font-mono">{lastAi?.model_version || "none"}</span>
              </div>
            </div>

            <div className="rounded border border-navy-700 bg-navy-950 p-3">
              <div className="text-[10px] uppercase text-slate-500">
                Objects, Categories & Coverage
              </div>
              {lastHasModel ? (
                <>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
                    {lastObjCount ?? 0} object(s) ·{" "}
                    {lastCoverage !== null ? `${lastCoverage.toFixed(1)}%` : "—"}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {Object.keys(lastCounts).length > 0
                      ? Object.entries(lastCounts)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(", ")
                      : "No waste objects"}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-xs text-amber-300">
                  Not available until a model is connected
                </div>
              )}
            </div>

            <div className="rounded border border-navy-700 bg-navy-950 p-3">
              <div className="text-[10px] uppercase text-slate-500">
                Level & AI Verdict
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {lastLevel ? (
                  <StatusBadge
                    tone={LEVEL_TONE[lastLevel] || "neutral"}
                    label={lastLevel}
                  />
                ) : (
                  <StatusBadge tone="warning" label="NO MODEL" />
                )}
                <span className="font-mono text-xs font-bold text-slate-100">
                  {lastAi?.verdict ?? "NULL (no-ai)"}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Reason: {lastAi?.verdict_reason || "—"}
              </div>
            </div>

            <div className="rounded border border-navy-700 bg-navy-950 p-3">
              <div className="text-[10px] uppercase text-slate-500">
                Outcome, Latency & Purge
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
                Outcome: {lastCycle?.outcome || "—"} · Latency:{" "}
                {lastAi?.latency_ms !== null && lastAi?.latency_ms !== undefined
                  ? `${lastAi.latency_ms} ms`
                  : "—"}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Image purged:{" "}
                {lastAi?.image_purged_at
                  ? `Yes (${new Date(lastAi.image_purged_at).toLocaleTimeString()})`
                  : lastAi
                  ? "Pending / No"
                  : "No capture"}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Recent Cycles Table (includes cycles without an AI row) */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          Recent Cycles & Ephemeral AI Records ({cycles.length})
        </h3>
        {cycles.length === 0 ? (
          <p className="text-xs text-slate-500">No cycles recorded yet.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Cycle ID</th>
                  <th className="py-2 pr-3">Finished</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">AI Verdict / Reason</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 pr-3">Purged</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {cycles.map((c) => {
                  const ai = detectionByCycle.get(c.cycle_id);
                  return (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-mono text-slate-200">{c.cycle_id}</td>
                      <td className="py-2 pr-3 font-mono text-slate-400">
                        {c.finished_at
                          ? new Date(c.finished_at).toLocaleTimeString()
                          : new Date(c.created_at).toLocaleTimeString()}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-100">
                        {c.outcome} {c.skip_count > 0 ? `(skips: ${c.skip_count})` : ""}
                      </td>
                      <td className="py-2 pr-3 text-slate-300">
                        {ai ? (
                          <span>
                            <span className="font-mono font-semibold">
                              {ai.verdict ?? "NULL"}
                            </span>{" "}
                            ({ai.verdict_reason || "—"})
                          </span>
                        ) : (
                          <span className="text-amber-300">
                            No AI row (fallback / camera missed)
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-400">
                        {ai ? ai.model_version : "—"}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-400">
                        {ai
                          ? ai.image_purged_at
                            ? `Yes (${new Date(ai.image_purged_at).toLocaleTimeString()})`
                            : "No"
                          : "—"}
                      </td>
                      <td className="py-2">
                        <DemoBadge source={c.source} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
