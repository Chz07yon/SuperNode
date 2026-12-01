"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, Sliders } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { formatAge, formatUptime } from "@/lib/telemetry";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { MetricCard } from "@/components/ui/MetricCard";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { TrendChart } from "@/components/ui/TrendChart";
import { WasteAccumulationPanel } from "@/components/ui/WasteAccumulationPanel";

export default function OverviewPage() {
  const {
    nodeId,
    latestReading,
    recentReadings,
    ageSeconds,
    isStale,
    isOnline,
    settings,
    chamber,
    activeAlerts,
    cycles,
    aiDetections,
    maintenanceRecords,
    bridgeOnline,
    cameraOnline,
    modelConnected,
    engineState,
    banner,
    refetchAlerts,
  } = useNodeContext();

  const bannerClasses =
    banner.level === "critical"
      ? "border-red-700 bg-red-950/50 text-red-100"
      : banner.level === "attention"
      ? "border-amber-700 bg-amber-950/40 text-amber-100"
      : "border-emerald-700/80 bg-emerald-950/35 text-emerald-100";

  const bannerBadgeTone: BadgeTone =
    banner.level === "critical"
      ? "critical"
      : banner.level === "attention"
      ? "warning"
      : "normal";

  const ultrasonicTrendData = useMemo(
    () =>
      recentReadings.slice(-40).map((r) => ({
        time: new Date(r.created_at).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        value: r.ultrasonic_cm !== null ? Number(r.ultrasonic_cm) : null,
        source: r.source,
      })),
    [recentReadings]
  );

  const latestCycle = cycles[0] || null;
  const latestAi = aiDetections[0] || null;
  const lastFilterService = maintenanceRecords.find((m) =>
    m.action.includes("filter")
  );

  const handleQuickAlertAction = async (
    id: string,
    action: "acknowledge" | "resolve"
  ) => {
    await fetch("/api/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action, operator: "overview-operator" }),
    });
    await refetchAlerts();
  };

  const ultrasonicVal =
    latestReading?.ultrasonic_cm !== null &&
    latestReading?.ultrasonic_cm !== undefined
      ? Number(latestReading.ultrasonic_cm)
      : null;

  return (
    <div className="space-y-4">
      <section
        aria-label="System status banner"
        className={`rounded border p-4 ${bannerClasses}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {banner.level === "critical" ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
            ) : banner.level === "attention" ? (
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  System State:
                </span>
                <StatusBadge tone={bannerBadgeTone} label={banner.label} />
                <DemoBadge source={latestReading?.source} />
              </div>
              <p className="text-sm font-medium text-slate-100">
                {banner.reason}
              </p>
              <p className="text-xs text-slate-300">
                <span className="font-semibold text-slate-200">
                  Recommended action:
                </span>{" "}
                {banner.recommendedAction}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-slate-300">
            <span>Node {nodeId}</span>
            <span>•</span>
            <span>{latestReading ? formatAge(ageSeconds) : "No readings"}</span>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard
          title="Ultrasonic Distance"
          value={
            ultrasonicVal !== null
              ? `${ultrasonicVal.toFixed(1)} cm`
              : latestReading
              ? "Sensor Dropout"
              : "No Data"
          }
          subtitle={`Detect: ${settings.detectDistanceCm} cm · Rearm: ${settings.rearmDistanceCm} cm`}
          source={latestReading?.source}
          isStale={isStale}
          badge={
            ultrasonicVal === null && latestReading
              ? { label: "Dropout", tone: "warning" }
              : ultrasonicVal !== null && ultrasonicVal <= settings.detectDistanceCm
              ? { label: "Below Detect", tone: "warning" }
              : { label: "Ultrasonic", tone: "info" }
          }
          footer={`Seq #${latestReading?.reading_seq ?? "—"} · Boot ${latestReading?.boot_id || "—"}`}
        />

        <MetricCard
          title="Chamber Fill"
          value={
            !chamber.calibrated
              ? "Not Configured"
              : chamber.dropout
              ? "Sensor Dropout"
              : `${chamber.fillPct}%`
          }
          subtitle={
            !chamber.calibrated
              ? "Optional: configure chamber distances if ultrasonic faces chamber"
              : `Status: ${chamber.statusLabel}`
          }
          source={latestReading?.source}
          isStale={isStale}
          badge={
            chamber.statusLabel === "Full"
              ? { label: "Full", tone: "critical" }
              : chamber.statusLabel === "Nearly Full"
              ? { label: "Nearly Full", tone: "warning" }
              : !chamber.calibrated
              ? { label: "Unset", tone: "neutral" }
              : { label: chamber.statusLabel, tone: "normal" }
          }
          footer={
            !chamber.calibrated ? (
              <Link href="/settings" className="text-cyan-400 hover:underline">
                Configure chamber bounds →
              </Link>
            ) : (
              `Remaining: ${chamber.remainingCm ?? "—"} cm`
            )
          }
        />

        <MetricCard
          title="Camera & AI Slot"
          value={
            !cameraOnline
              ? "CAMERA OFFLINE"
              : !modelConnected
              ? "NO MODEL"
              : String(latestAi?.metadata?.accumulation_level || "READY")
          }
          subtitle={
            !modelConnected
              ? "AI MODEL NOT CONNECTED — ultrasonic PUSH active"
              : latestAi
              ? `${latestAi.verdict || "—"} (${latestAi.verdict_reason || ""})`
              : "Model connected; awaiting first cycle"
          }
          source={latestAi?.source}
          badge={
            !cameraOnline
              ? { label: "Offline", tone: "critical" }
              : !modelConnected
              ? { label: "No Model", tone: "warning" }
              : { label: latestAi?.model_version || "Loaded", tone: "normal" }
          }
          footer={
            <Link href="/camera" className="text-cyan-400 hover:underline">
              Open Camera & AI →
            </Link>
          }
        />

        <MetricCard
          title="Last Pusher Cycle"
          value={latestCycle ? latestCycle.outcome.toUpperCase() : "No Cycles"}
          subtitle={
            latestCycle
              ? `Cycle ${latestCycle.cycle_id} · skips: ${latestCycle.skip_count}`
              : "Awaiting first capture/push cycle"
          }
          source={latestCycle?.source}
          badge={
            latestCycle?.outcome === "forced_after_skips" ||
            latestCycle?.outcome === "fallback"
              ? { label: latestCycle.outcome, tone: "warning" }
              : latestCycle
              ? { label: latestCycle.outcome, tone: "normal" }
              : { label: "Idle", tone: "neutral" }
          }
          footer={
            <Link href="/mechanical" className="text-cyan-400 hover:underline">
              View Mechanical & Cycles →
            </Link>
          }
        />

        <MetricCard
          title="Active Alerts"
          value={`${activeAlerts.length}`}
          subtitle={
            activeAlerts.length > 0
              ? `Top: ${activeAlerts[0].title}`
              : "No unacknowledged alerts"
          }
          badge={
            activeAlerts.some((a) => a.severity === "critical")
              ? { label: "Critical", tone: "critical" }
              : activeAlerts.length > 0
              ? { label: "Warning", tone: "warning" }
              : { label: "Clear", tone: "normal" }
          }
          footer={
            <Link href="/alerts" className="text-cyan-400 hover:underline">
              Manage alerts →
            </Link>
          }
        />
      </section>

      <WasteAccumulationPanel />

      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <TrendChart
          title="Ultrasonic Distance Trend"
          unit="cm"
          data={ultrasonicTrendData}
          color="#38bdf8"
          height={210}
          isStale={isStale}
        />

        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <div className="mb-2.5 flex items-center justify-between border-b border-navy-700 pb-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Active Alerts ({activeAlerts.length})
            </h3>
            <Link href="/alerts" className="text-xs text-cyan-400 hover:underline">
              View all →
            </Link>
          </div>

          {activeAlerts.length === 0 ? (
            <div className="flex h-44 items-center justify-center text-xs text-slate-500">
              No active alerts for {nodeId}.
            </div>
          ) : (
            <ul className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {activeAlerts.slice(0, 6).map((alert) => (
                <li
                  key={alert.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        tone={alert.severity === "critical" ? "critical" : "warning"}
                        label={alert.severity}
                        showDot={false}
                      />
                      <span className="font-semibold text-slate-100">
                        {alert.title}
                      </span>
                      <DemoBadge source={alert.source} />
                    </div>
                    <p className="mt-1 truncate text-[11px] text-slate-400">
                      {alert.message}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleQuickAlertAction(alert.id, "acknowledge")}
                      className="rounded border border-amber-700 bg-amber-950/60 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-900"
                    >
                      Ack
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickAlertAction(alert.id, "resolve")}
                      className="rounded border border-emerald-700 bg-emerald-950/60 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-900"
                    >
                      Resolve
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Sliders className="h-3.5 w-3.5 text-cyan-400" />
          Bridge, ESP32 & Sensor Health Summary
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
          <div>
            <div className="text-[10px] uppercase text-slate-500">Bridge</div>
            <div className="font-medium text-slate-200">
              {bridgeOnline ? "Online" : "BRIDGE OFFLINE"}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              {modelConnected ? `Model active` : "NullDetector (no-ai)"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Main ESP32</div>
            <div className="font-medium text-slate-200">
              {!latestReading ? "Awaiting" : isOnline ? "Online" : "ESP32 OFFLINE"}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              Uptime {formatUptime(latestReading?.uptime_s)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">ESP32-CAM</div>
            <div className="font-medium text-slate-200">
              {cameraOnline ? "Ready" : "CAMERA OFFLINE"}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              On-demand RGB565
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Ultrasonic</div>
            <div className="font-medium text-slate-200">
              {ultrasonicVal !== null ? `${ultrasonicVal.toFixed(1)} cm` : "Dropout / Idle"}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              State: {engineState?.blockage_state || "NORMAL"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Filter Service</div>
            <div className="font-medium text-slate-200">
              {lastFilterService
                ? new Date(lastFilterService.created_at).toLocaleDateString()
                : "Not logged"}
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              {lastFilterService ? lastFilterService.performed_by : "Record in Mechanical"}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
