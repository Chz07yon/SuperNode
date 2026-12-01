"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckSquare, Trash2, X } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { ChamberGraphic } from "@/components/ui/ChamberGraphic";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { MetricCard } from "@/components/ui/MetricCard";
import { StaleIndicator } from "@/components/ui/StaleIndicator";
import { StatusBadge } from "@/components/ui/StatusBadge";

export default function ChamberPage() {
  const {
    nodeId,
    latestReading,
    ageSeconds,
    isStale,
    settings,
    chamber,
    chamberHistory,
    refetchMaintenance,
    refetchAlerts,
  } = useNodeContext();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const ultrasonicVal =
    latestReading?.ultrasonic_cm !== null &&
    latestReading?.ultrasonic_cm !== undefined
      ? Number(latestReading.ultrasonic_cm)
      : null;

  const handleConfirmEmptied = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          action: "chamber_emptied",
          performed_by: "dashboard-operator",
          notes:
            notes.trim() ||
            "Collection chamber emptied and confirmed by operator",
          ultrasonic_cm: ultrasonicVal,
          fill_pct: 0,
          source: latestReading?.source || "hardware",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: data.error || "Failed to record chamber emptying.",
        });
      } else {
        setConfirmOpen(false);
        setNotes("");
        setFeedback({
          type: "ok",
          text: "Chamber emptying recorded in chamber_history and chamber alert state reset.",
        });
        await Promise.all([refetchMaintenance(), refetchAlerts()]);
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Network error recording chamber emptying.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Removable Collection Chamber
          </h2>
          <p className="text-xs text-slate-400">
            Ultrasonic fill monitoring, threshold warnings, and cleaning confirmation for{" "}
            <span className="font-mono text-cyan-400">{nodeId}</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DemoBadge source={latestReading?.source} />
          <StaleIndicator
            ageSeconds={ageSeconds}
            staleTimeoutS={settings.staleTimeoutS}
            isStale={isStale}
            hasReading={Boolean(latestReading)}
          />
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-emerald-700 bg-emerald-950 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-900"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Chamber Emptied
          </button>
        </div>
      </div>

      {/* Calibration or Threshold Warnings */}
      {!chamber.calibrated && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-700 bg-amber-950/60 px-3.5 py-2.5 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <span>
              Chamber bounds are unset (<code>chamber_empty_cm</code> /{" "}
              <code>chamber_full_cm</code>). Fill % cannot be computed until calibrated.
            </span>
          </div>
          <Link href="/settings" className="font-semibold text-cyan-300 underline">
            Configure in Devices & Settings →
          </Link>
        </div>
      )}

      {!isStale && chamber.statusLabel === "Full" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-700 bg-red-950/70 px-3.5 py-2.5 text-xs text-red-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-400" />
            <span className="font-bold">FULL WARNING:</span>
            <span>
              Collection chamber reached {chamber.fillPct}% capacity. Empty the removable chamber immediately.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="rounded border border-red-500 bg-red-900 px-2.5 py-1 font-semibold text-white hover:bg-red-800"
          >
            Confirm Emptied
          </button>
        </div>
      )}

      {!isStale && chamber.statusLabel === "Nearly Full" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-700 bg-amber-950/60 px-3.5 py-2.5 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <span className="font-bold">NEARLY FULL WARNING:</span>
            <span>
              Chamber is at {chamber.fillPct}% (configured threshold:{" "}
              {settings.chamberNearlyFullPct}%). Plan chamber emptying soon.
            </span>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded border px-3 py-2 text-xs ${
            feedback.type === "ok"
              ? "border-emerald-700 bg-emerald-950/60 text-emerald-200"
              : "border-red-700 bg-red-950/60 text-red-200"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Chamber Visual + Metrics */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChamberGraphic
          chamber={chamber}
          ultrasonicCm={ultrasonicVal}
          emptyCm={settings.chamberEmptyCm}
          fullCm={settings.chamberFullCm}
          isStale={isStale}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
          <MetricCard
            title="Fill Percentage"
            value={
              !chamber.calibrated
                ? "Uncalibrated"
                : chamber.dropout
                ? "Dropout"
                : `${chamber.fillPct}%`
            }
            subtitle={`Chamber status: ${chamber.statusLabel}`}
            source={latestReading?.source}
            isStale={isStale}
            badge={
              chamber.statusLabel === "Full"
                ? { label: "Full", tone: "critical" }
                : chamber.statusLabel === "Nearly Full"
                ? { label: "Nearly Full", tone: "warning" }
                : chamber.calibrated && !chamber.dropout
                ? { label: chamber.statusLabel, tone: "normal" }
                : { label: chamber.statusLabel, tone: "warning" }
            }
          />

          <MetricCard
            title="Ultrasonic Distance"
            value={
              ultrasonicVal !== null
                ? `${ultrasonicVal.toFixed(2)} cm`
                : latestReading
                ? "Sensor Dropout"
                : "No data"
            }
            subtitle="Top-mounted sensor air gap to waste"
            source={latestReading?.source}
            isStale={isStale}
          />

          <MetricCard
            title="Remaining Capacity"
            value={
              chamber.calibrated &&
              chamber.remainingCm !== null &&
              chamber.fillPct !== null
                ? `${chamber.remainingCm} cm (${(100 - chamber.fillPct).toFixed(1)}%)`
                : "Uncalibrated"
            }
            subtitle={
              chamber.usableSpanCm !== null
                ? `Calibrated usable height: ${chamber.usableSpanCm} cm`
                : "Set chamber_empty_cm and chamber_full_cm in Settings"
            }
            source={latestReading?.source}
            isStale={isStale}
          />

          <MetricCard
            title="Configured Thresholds"
            value={
              settings.chamberNearlyFullPct !== null
                ? `Warn ≥ ${settings.chamberNearlyFullPct}%`
                : "Warn Unset"
            }
            subtitle={`Empty: ${
              settings.chamberEmptyCm !== null
                ? `${settings.chamberEmptyCm} cm`
                : "Unset"
            } · Full: ${
              settings.chamberFullCm !== null
                ? `${settings.chamberFullCm} cm`
                : "Unset"
            }`}
            footer={
              <Link href="/settings" className="text-cyan-400 hover:underline">
                Edit chamber calibration →
              </Link>
            }
          />
        </div>
      </section>

      {/* Chamber History */}
      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          Chamber Cleaning & Level History ({chamberHistory.length})
        </h3>
        {chamberHistory.length === 0 ? (
          <p className="text-xs text-slate-500">
            No chamber history records yet. Click &ldquo;Chamber Emptied&rdquo; after servicing to log a reset.
          </p>
        ) : (
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Event</th>
                  <th className="py-1.5 pr-2">Fill %</th>
                  <th className="py-1.5 pr-2">Distance</th>
                  <th className="py-1.5 pr-2">Notes</th>
                  <th className="py-1.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {chamberHistory.map((row) => (
                  <tr key={row.id}>
                    <td className="py-1.5 pr-2 font-mono text-slate-200">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge
                          tone={row.event_type === "cleaned" ? "normal" : "info"}
                          label={row.event_type}
                        />
                        <DemoBadge source={row.source} />
                      </div>
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-300">
                      {row.fill_pct !== null ? `${row.fill_pct}%` : "—"}
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-slate-300">
                      {row.ultrasonic_cm !== null ? `${row.ultrasonic_cm} cm` : "—"}
                    </td>
                    <td className="py-1.5 pr-2 text-slate-400">
                      {row.notes || "—"}
                    </td>
                    <td className="py-1.5 font-mono text-[11px] text-slate-400">
                      {new Date(row.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Chamber Emptied Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <form
            onSubmit={handleConfirmEmptied}
            className="w-full max-w-md rounded border border-navy-600 bg-navy-900 p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-navy-700 pb-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Confirm Collection Chamber Emptied
              </h3>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded border border-navy-700 p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Confirming will write a <code className="font-mono">cleaned</code>{" "}
              record to <code className="font-mono">chamber_history</code> and{" "}
              <code className="font-mono">maintenance_records</code>, and resolve open chamber fill alerts.
            </p>

            <div className="mt-3">
              <label
                htmlFor="chamber-clean-notes"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Operator Notes (optional)
              </label>
              <input
                id="chamber-clean-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Emptied 4.2 kg debris and seated chamber"
                className="w-full rounded border border-navy-600 bg-navy-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded border border-navy-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-600 bg-emerald-950 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {submitting ? "Recording..." : "Confirm Chamber Emptied"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
