"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, Wrench } from "lucide-react";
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
    flow,
    activeAlerts,
    commands,
    mechanicalOperations,
    maintenanceRecords,
    aiStatus,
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

  const flowTrendData = useMemo(
    () =>
      recentReadings.slice(-40).map((r) => ({
        time: new Date(r.created_at).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        value:
          settings.flowPulsesPerLitre !== null
            ? r.flow_l_min
            : r.pulses_per_sec,
        source: r.source,
      })),
    [recentReadings, settings.flowPulsesPerLitre]
  );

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

  const latestCmd = commands[0] || null;
  const latestOp = mechanicalOperations[0] || null;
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

  return (
    <div className="space-y-4">
      {/* ONE plain-language status banner */}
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

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard
          title="Flow Rate"
          value={flow.primaryText}
          subtitle={flow.secondaryText}
          source={latestReading?.source}
          isStale={isStale}
          badge={
            flow.state === "no_flow"
              ? { label: "Dry / Normal", tone: "neutral" }
              : flow.state === "uncalibrated"
              ? { label: "Uncalibrated", tone: "warning" }
              : flow.state === "dropout"
              ? { label: "Dropout", tone: "warning" }
              : flow.state === "live"
              ? { label: "Flowing", tone: "normal" }
              : { label: "No Data", tone: "neutral" }
          }
          footer={
            settings.flowPulsesPerLitre === null ? (
              <Link href="/settings" className="text-cyan-400 hover:underline">
                Set pulses/litre in Settings
              </Link>
            ) : (
              `Cal: ${settings.flowPulsesPerLitre} pulses/L`
            )
          }
        />

        <MetricCard
          title="Chamber Fill"
          value={
            !chamber.calibrated
              ? "Uncalibrated"
              : chamber.dropout
              ? "Dropout"
              : chamber.fillPct !== null
              ? `${chamber.fillPct}%`
              : "—"
          }
          subtitle={
            !chamber.calibrated
              ? "Empty/full cm unset"
              : chamber.dropout
              ? "Ultrasonic reading missing"
              : `${latestReading?.ultrasonic_cm ?? "—"} cm distance · ${chamber.remainingCm ?? "—"} cm remaining`
          }
          source={latestReading?.source}
          isStale={isStale}
          badge={
            chamber.statusLabel === "Full"
              ? { label: "Full", tone: "critical" }
              : chamber.statusLabel === "Nearly Full"
              ? { label: "Nearly Full", tone: "warning" }
              : chamber.statusLabel === "Uncalibrated" ||
                chamber.statusLabel === "Sensor Dropout"
              ? { label: chamber.statusLabel, tone: "warning" }
              : { label: chamber.statusLabel, tone: "normal" }
          }
          footer={
            !chamber.calibrated ? (
              <Link href="/settings" className="text-cyan-400 hover:underline">
                Configure chamber bounds
              </Link>
            ) : (
              `Range: ${settings.chamberEmptyCm} → ${settings.chamberFullCm} cm`
            )
          }
        />

        <MetricCard
          title="Camera & AI"
          value={
            !aiStatus.cameraOnline
              ? "CAMERA OFFLINE"
              : !aiStatus.modelConnected
              ? "NO AI MODEL"
              : aiStatus.accumulationLevel
          }
          subtitle={
            aiStatus.cameraOnline && aiStatus.modelConnected
              ? `${aiStatus.objectCount} obj · ${aiStatus.overallCoveragePct.toFixed(1)}% cov · ${aiStatus.fps.toFixed(1)} fps`
              : !aiStatus.cameraOnline
              ? "Camera feed unavailable"
              : "AI MODEL NOT CONNECTED (raw feed)"
          }
          badge={
            !aiStatus.cameraOnline
              ? { label: "Offline", tone: "critical" }
              : !aiStatus.modelConnected
              ? { label: "No AI", tone: "warning" }
              : aiStatus.accumulationLevel === "OVERLOADING"
              ? { label: "Overloading", tone: "critical" }
              : aiStatus.accumulationLevel === "HIGH" ||
                aiStatus.accumulationLevel === "MODERATE"
              ? { label: aiStatus.accumulationLevel, tone: "warning" }
              : { label: "Active", tone: "normal" }
          }
          footer={
            <Link href="/camera" className="text-cyan-400 hover:underline">
              Open Camera & AI panel
            </Link>
          }
        />

        <MetricCard
          title="Stationary Filters"
          value="Passive (2)"
          subtitle="Primary & Secondary — no sensors"
          badge={{ label: "Uninstrumented", tone: "neutral" }}
          footer={
            lastFilterService ? (
              <span>
                Last service:{" "}
                {new Date(lastFilterService.created_at).toLocaleDateString()}
              </span>
            ) : (
              <Link href="/mechanical" className="text-cyan-400 hover:underline">
                Log filter inspection
              </Link>
            )
          }
        />

        <MetricCard
          title="Mechanical & ESP32"
          value={
            latestCmd
              ? `${latestCmd.action}`
              : isOnline
              ? "Idle / Ready"
              : "Offline"
          }
          subtitle={
            latestCmd
              ? `${latestCmd.servo} · ${latestCmd.status}`
              : latestOp
              ? `Last: ${latestOp.action} (${latestOp.status})`
              : "No commands queued"
          }
          source={latestCmd?.source ?? latestReading?.source}
          badge={
            isOnline
              ? { label: "ESP32 Online", tone: "normal" }
              : { label: "ESP32 Offline", tone: latestReading ? "offline" : "neutral" }
          }
          footer={
            <span>
              Uptime: {formatUptime(latestReading?.uptime_s)} ·{" "}
              <Link href="/mechanical" className="text-cyan-400 hover:underline">
                Controls
              </Link>
            </span>
          }
        />
      </section>

      {/* Active Alerts + Mini Trend Charts */}
      <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Active Alerts ({activeAlerts.length})
            </h2>
            <Link href="/alerts" className="text-xs text-cyan-400 hover:underline">
              View all
            </Link>
          </div>
          {activeAlerts.length === 0 ? (
            <div className="flex h-36 items-center justify-center rounded border border-dashed border-navy-700 text-xs text-slate-500">
              No active alerts
            </div>
          ) : (
            <div className="space-y-2">
              {activeAlerts.slice(0, 4).map((alert) => (
                <div
                  key={alert.id}
                  className="rounded border border-navy-700 bg-navy-950 p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {alert.title}
                    </span>
                    <div className="flex items-center gap-1">
                      <DemoBadge source={alert.source} />
                      <StatusBadge
                        tone={
                          alert.severity === "critical" ? "critical" : "warning"
                        }
                        label={alert.severity}
                      />
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {alert.message}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleQuickAlertAction(alert.id, "acknowledge")}
                      className="rounded border border-navy-600 bg-navy-800 px-2 py-0.5 text-[11px] text-slate-200 hover:border-cyan-600"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickAlertAction(alert.id, "resolve")}
                      className="rounded border border-emerald-800 bg-emerald-950 px-2 py-0.5 text-[11px] text-emerald-300 hover:border-emerald-600"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <TrendChart
          title="Flow Trend"
          unit={settings.flowPulsesPerLitre !== null ? "L/min" : "pulses/s"}
          data={flowTrendData}
          color="#06b6d4"
          isStale={isStale}
        />

        <TrendChart
          title="Ultrasonic Distance"
          unit="cm"
          data={ultrasonicTrendData}
          color="#38bdf8"
          isStale={isStale}
        />
      </section>

      {/* Waste Accumulation Monitoring (Phase 5 Decision Engine) */}
      <WasteAccumulationPanel />

      {/* Channel Hardware Strip */}
      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Physical Channel Inventory (No Pressure Sensor)
          </h2>
          <Link
            href="/settings"
            className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline"
          >
            <Wrench className="h-3.5 w-3.5" />
            Configure Hardware Mapping
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Controller</div>
            <div className="font-medium text-slate-200">ESP32</div>
            <div className="font-mono text-[10px] text-slate-400">
              {latestReading?.fw || "fw unknown"}
            </div>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Chamber Level</div>
            <div className="font-medium text-slate-200">Ultrasonic</div>
            <div className="font-mono text-[10px] text-slate-400">
              {latestReading?.ultrasonic_cm ?? "—"} cm
            </div>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Channel Flow</div>
            <div className="font-medium text-slate-200">Pulse Sensor</div>
            <div className="font-mono text-[10px] text-slate-400">
              {flow.secondaryText}
            </div>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Debris Pusher</div>
            <div className="font-medium text-slate-200">
              {settings.servoDebrisPusher || "Unassigned"}
            </div>
            <div className="font-mono text-[10px] text-slate-400">Servo</div>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Bypass Gate</div>
            <div className="font-medium text-slate-200">
              {settings.servoBypassGate || "Unassigned"}
            </div>
            <div className="font-mono text-[10px] text-slate-400">Servo</div>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2">
            <div className="text-[10px] uppercase text-slate-500">Filters</div>
            <div className="font-medium text-slate-200">Primary + Secondary</div>
            <div className="font-mono text-[10px] text-slate-400">
              Stationary / No sensor
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
