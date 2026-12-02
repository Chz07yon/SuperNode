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
            Ultrasonic chamber telemetry and ESP32 controller health for{" "}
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

      {/* Ultrasonic & Collection Chamber */}
      <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
          <MetricCard
            title="Ultrasonic Distance"
            value={
              ultrasonicVal !== null
                ? `${ultrasonicVal.toFixed(2)} cm`
                : latestReading
                ? "Sensor Dropout"
                : "No data"
            }
            subtitle="Air gap from top sensor to waste surface"
            source={latestReading?.source}
            isStale={isStale}
            badge={
              ultrasonicVal === null && latestReading
                ? { label: "Dropout", tone: "warning" }
                : { label: "Ultrasonic", tone: "info" }
            }
          />

          <MetricCard
            title="Chamber Fill & Status"
            value={
              !chamber.calibrated
                ? "Uncalibrated"
                : chamber.dropout
                ? "Dropout"
                : `${chamber.fillPct}%`
            }
            subtitle={
              !chamber.calibrated
                ? chamber.calibrationInvalid
                  ? "Invalid bounds (empty_cm must exceed full_cm)"
                  : "Set chamber_empty_cm & chamber_full_cm in Settings"
                : `Status: ${chamber.statusLabel}`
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
                  Calibrate chamber distances →
                </Link>
              ) : (
                `Nearly-full threshold: ${
                  settings.chamberNearlyFullPct !== null
                    ? `${settings.chamberNearlyFullPct}%`
                    : "Unset"
                }`
              )
            }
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
                ? `Total usable chamber span: ${chamber.usableSpanCm} cm`
                : "Requires empty and full distance calibration"
            }
            source={latestReading?.source}
            isStale={isStale}
          />

          {/* ESP32 Controller Health Card */}
          <div className="flex flex-col justify-between rounded border border-navy-700 bg-navy-900 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                ESP32 Controller Health
              </span>
              <StatusBadge
                tone={
                  !latestReading ? "neutral" : isOnline ? "normal" : "offline"
                }
                label={
                  !latestReading
                    ? "Awaiting"
                    : isOnline
                    ? "Connected"
                    : "Offline"
                }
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
                    : "Active"}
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

      {/* Ultrasonic Distance Trend */}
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
