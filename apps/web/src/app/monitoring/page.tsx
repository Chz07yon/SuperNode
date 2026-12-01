"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { useNodeContext } from "@/hooks/useNodeContext";
import {
  formatAge,
  formatRssiQuality,
  formatUptime,
} from "@/lib/telemetry";
import { ChamberGraphic } from "@/components/ui/ChamberGraphic";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { MetricCard } from "@/components/ui/MetricCard";
import { StaleIndicator } from "@/components/ui/StaleIndicator";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TrendChart } from "@/components/ui/TrendChart";
import { WasteAccumulationPanel } from "@/components/ui/WasteAccumulationPanel";

export default function LiveMonitoringPage() {
  const {
    nodeId,
    latestReading,
    recentReadings,
    ageSeconds,
    isStale,
    isOnline,
    bridgeOnline,
    bridgeAgeSeconds,
    cameraOnline,
    settings,
    chamber,
  } = useNodeContext();

  const ultrasonicTrend = useMemo(
    () =>
      recentReadings.slice(-60).map((r) => ({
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

  const ultrasonicVal =
    latestReading?.ultrasonic_cm !== null &&
    latestReading?.ultrasonic_cm !== undefined
      ? Number(latestReading.ultrasonic_cm)
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Live Monitoring
          </h2>
          <p className="text-xs text-slate-400">
            Ultrasonic distance telemetry, bridge/ESP32/camera health, and waste accumulation for{" "}
            <span className="font-mono text-cyan-400">{nodeId}</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DemoBadge source={latestReading?.source} />
          <StaleIndicator
            ageSeconds={ageSeconds}
            staleTimeoutS={settings.staleTimeoutS}
            isStale={isStale}
            hasReading={Boolean(latestReading)}
          />
        </div>
      </div>

      <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
          <MetricCard
            title="Ultrasonic Distance"
            value={
              isStale
                ? "STALE"
                : ultrasonicVal !== null
                ? `${ultrasonicVal.toFixed(2)} cm`
                : latestReading
                ? "Sensor Dropout"
                : "No data"
            }
            subtitle={`Detect <= ${settings.detectDistanceCm} cm · Rearm > ${settings.rearmDistanceCm} cm`}
            source={latestReading?.source}
            isStale={isStale}
            badge={
              ultrasonicVal === null && latestReading
                ? { label: "Dropout", tone: "warning" }
                : { label: "Ultrasonic", tone: "info" }
            }
            footer={`Boot: ${latestReading?.boot_id || "—"} · Seq: ${latestReading?.reading_seq ?? "—"}`}
          />

          <MetricCard
            title="Chamber Fill (Optional)"
            value={
              !chamber.calibrated
                ? "Not Configured"
                : isStale
                ? "STALE"
                : chamber.dropout
                ? "Dropout"
                : `${chamber.fillPct}%`
            }
            subtitle={
              !chamber.calibrated
                ? "Configure empty/full distances only if ultrasonic measures the chamber"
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
                `Nearly-full threshold: ${settings.chamberNearlyFullPct ?? "Unset"}%`
              )
            }
          />

          <div className="flex flex-col justify-between rounded border border-navy-700 bg-navy-900 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                ESP32 Controller Health
              </span>
              <StatusBadge
                tone={!latestReading ? "neutral" : isOnline ? "normal" : "offline"}
                label={!latestReading ? "Awaiting" : isOnline ? "Connected" : "ESP32 OFFLINE"}
              />
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-y-2 text-xs">
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Wi-Fi RSSI</dt>
                <dd className="font-mono text-slate-200">
                  {formatRssiQuality(latestReading?.wifi_rssi)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Uptime</dt>
                <dd className="font-mono text-slate-200">
                  {formatUptime(latestReading?.uptime_s)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Firmware</dt>
                <dd className="font-mono text-slate-200">
                  {latestReading?.fw || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Last Seen</dt>
                <dd className="font-mono text-slate-200">
                  {latestReading
                    ? `${new Date(latestReading.created_at).toLocaleTimeString()} (${formatAge(ageSeconds)})`
                    : "Never"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex flex-col justify-between rounded border border-navy-700 bg-navy-900 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Bridge & Camera Health
              </span>
              <StatusBadge
                tone={bridgeOnline ? "normal" : "critical"}
                label={bridgeOnline ? "Bridge Online" : "BRIDGE OFFLINE"}
              />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-y-2 text-xs">
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Bridge Beat</dt>
                <dd className="font-mono text-slate-200">
                  {formatAge(bridgeAgeSeconds)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">ESP32-CAM</dt>
                <dd className="font-mono text-slate-200">
                  {cameraOnline ? "Online" : "CAMERA OFFLINE"}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Stale Timeout</dt>
                <dd className="font-mono text-slate-200">{settings.staleTimeoutS}s</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-slate-500">Active Cycle</dt>
                <dd className="font-mono text-slate-200">
                  {latestReading?.cycle_id || "—"}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <ChamberGraphic
          chamber={chamber}
          ultrasonicCm={ultrasonicVal}
          emptyCm={settings.chamberEmptyCm}
          fullCm={settings.chamberFullCm}
          isStale={isStale}
        />
      </section>

      <TrendChart
        title="Ultrasonic Distance Trend"
        unit="cm"
        data={ultrasonicTrend}
        color="#38bdf8"
        height={220}
        isStale={isStale}
      />

      <WasteAccumulationPanel />
    </div>
  );
}
