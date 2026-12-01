"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, Sliders } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";

export default function MechanicalCyclesPage() {
  const {
    nodeId,
    cycles,
    aiDetections,
    maintenanceRecords,
    alerts,
    latestReading,
    refetchMaintenance,
    refetchAlerts,
  } = useNodeContext();

  const [filterBusy, setFilterBusy] = useState(false);
  const [filterFeedback, setFilterFeedback] = useState<string | null>(null);

  const detectionByCycle = useMemo(() => {
    const map = new Map<string, (typeof aiDetections)[number]>();
    for (const d of aiDetections) {
      if (d.cycle_id && !map.has(d.cycle_id)) {
        map.set(d.cycle_id, d);
      }
    }
    return map;
  }, [aiDetections]);

  const filterAlertActive = alerts.some(
    (a) => a.alert_type === "filter_inspection_required" && a.status !== "resolved"
  );

  const handleLogFilterCleaned = async () => {
    setFilterBusy(true);
    setFilterFeedback(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          action: "filter_cleaned",
          performed_by: "dashboard-operator",
          notes: "Filter inspected and cleaned",
          source: latestReading?.source || "hardware",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFilterFeedback(data.error || "Failed to record maintenance.");
      } else {
        setFilterFeedback("Logged filter inspection & cleaning in maintenance_records.");
        await Promise.all([refetchMaintenance(), refetchAlerts()]);
      }
    } finally {
      setFilterBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Mechanical Pusher & Cycle Verdict History
          </h2>
          <p className="text-xs text-slate-400">
            The main ESP32 owns servo actuation locally via ultrasonic thresholds and camera verdicts.
          </p>
        </div>
        <StatusBadge
          tone={filterAlertActive ? "warning" : "normal"}
          label={filterAlertActive ? "Filter Inspection Due" : "Filter Maintenance OK"}
        />
      </div>

      {/* Clearly labelled placeholder for manual servo buttons */}
      <section className="rounded border border-amber-700/70 bg-amber-950/30 p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-amber-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
              Manual Servo Controls — Placeholder (No Remote Command Path Exists)
            </h3>
          </div>
          <StatusBadge tone="warning" label="PLACEHOLDER ONLY" showDot={false} />
        </div>
        <p className="mb-3 text-xs text-amber-100/80">
          Per hardware architecture, the browser never contacts the ESP32 and no remote manual
          servo command path exists in the firmware yet. Servo cycles trigger autonomously on the
          main ESP32 when ultrasonic distance reaches <code className="font-mono">detect_distance_cm</code>{" "}
          (5 cm) and the bridge/camera returns <code className="font-mono">PUSH</code> or times out (fallback).
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="cursor-not-allowed rounded border border-navy-700 bg-navy-900/60 px-3 py-1.5 text-xs font-medium text-slate-500"
          >
            Trigger Push Cycle (Disabled Placeholder)
          </button>
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="cursor-not-allowed rounded border border-navy-700 bg-navy-900/60 px-3 py-1.5 text-xs font-medium text-slate-500"
          >
            Reset Pusher Home (Disabled Placeholder)
          </button>
        </div>
      </section>

      {/* Verdict & Cycle Outcome History */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4">
        <div className="mb-2.5 flex items-center gap-2">
          <Sliders className="h-4 w-4 text-cyan-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Pusher Cycle & Verdict History ({cycles.length})
          </h3>
        </div>
        {cycles.length === 0 ? (
          <p className="text-xs text-slate-500">
            No completed pusher/skip/fallback cycles recorded yet.
          </p>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Cycle ID</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">Skip Count</th>
                  <th className="py-2 pr-3">AI Verdict</th>
                  <th className="py-2 pr-3">Verdict Reason</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 pr-3">Finished</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {cycles.map((c) => {
                  const ai = detectionByCycle.get(c.cycle_id);
                  return (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-mono text-slate-200">{c.cycle_id}</td>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-100">
                        {c.outcome}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-300">{c.skip_count}</td>
                      <td className="py-2 pr-3 font-mono text-slate-200">
                        {ai ? ai.verdict ?? "NULL" : "No AI row"}
                      </td>
                      <td className="py-2 pr-3 text-slate-400">
                        {ai ? ai.verdict_reason || "—" : "Bridge/camera unavailable"}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-400">
                        {ai ? ai.model_version : "—"}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-400">
                        {c.finished_at
                          ? new Date(c.finished_at).toLocaleString()
                          : new Date(c.created_at).toLocaleString()}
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

      {/* Filter Maintenance Log */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Filter Inspection & Cleaning Log
            </h3>
            <p className="text-[11px] text-slate-400">
              Logging a filter inspection clears active <code className="font-mono">filter_inspection_required</code> reminders.
            </p>
          </div>
          <button
            type="button"
            disabled={filterBusy}
            onClick={() => void handleLogFilterCleaned()}
            className="inline-flex items-center gap-1.5 rounded border border-emerald-700 bg-emerald-950 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {filterBusy ? "Saving..." : "Log Filter Cleaned"}
          </button>
        </div>

        {filterFeedback && (
          <div className="mb-3 flex items-center gap-2 rounded border border-cyan-800 bg-cyan-950/50 px-3 py-2 text-xs text-cyan-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            {filterFeedback}
          </div>
        )}

        {maintenanceRecords.length === 0 ? (
          <p className="text-xs text-slate-500">No maintenance records logged yet.</p>
        ) : (
          <ul className="max-h-56 space-y-1.5 overflow-y-auto text-xs">
            {maintenanceRecords.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 px-3 py-2"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-100">{m.action}</span>
                  <span className="ml-2 text-slate-400">{m.notes || ""}</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                  <DemoBadge source={m.source} />
                  <span>{m.performed_by}</span>
                  <span>{new Date(m.created_at).toLocaleString()}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
