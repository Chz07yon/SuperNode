"use client";

import React, { useMemo } from "react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

const RISK_TONE: Record<string, BadgeTone> = {
  NORMAL: "normal",
  WASTE_DETECTED: "info",
  HIGH_ACCUMULATION: "warning",
  CONFIRMED_OVERLOADING: "critical",
};

export function WasteAccumulationPanel() {
  const {
    latestReading,
    recentReadings,
    isStale,
    chamber,
    aiDetections,
    cycles,
    modelConnected,
    bridgeOnline,
    engineState,
    engineOnline,
    engineAgeSeconds,
    settings,
  } = useNodeContext();

  const modelDetections = useMemo(
    () => aiDetections.filter((d) => d.model_version && d.model_version !== "none"),
    [aiDetections]
  );

  const recentLevels = useMemo(
    () =>
      modelDetections
        .slice(0, 6)
        .reverse()
        .map((d) => String(d.metadata?.accumulation_level || "—")),
    [modelDetections]
  );

  const ultrasonicDelta = useMemo(() => {
    if (recentReadings.length < 2) return null;
    const prev = recentReadings[recentReadings.length - 2]?.ultrasonic_cm;
    const cur = latestReading?.ultrasonic_cm;
    if (prev === null || prev === undefined || cur === null || cur === undefined) {
      return null;
    }
    return Number((Number(cur) - Number(prev)).toFixed(2));
  }, [recentReadings, latestReading]);

  const latestCycle = cycles[0] || null;
  const distDisplay =
    isStale
      ? "STALE"
      : latestReading?.ultrasonic_cm !== null && latestReading?.ultrasonic_cm !== undefined
      ? `${Number(latestReading.ultrasonic_cm).toFixed(1)} cm`
      : "—";

  const chamberDisplay = !chamber.calibrated
    ? "Uncalibrated"
    : chamber.dropout
    ? "Dropout"
    : `${chamber.fillPct}% (${chamber.statusLabel})`;

  const blockageRisk = engineState?.blockage_state || "NORMAL";
  const riskTone = RISK_TONE[blockageRisk] || "neutral";

  const aiTrendText = !modelConnected
    ? "Not available until a model is connected"
    : recentLevels.length > 0
    ? recentLevels.join(" → ")
    : "No model captures yet";

  const postPushResult = !latestCycle
    ? "No push cycles recorded"
    : engineState?.stuck_waste
    ? `STUCK_WASTE after ${latestCycle.cycle_id} (${latestCycle.outcome}, <= ${settings.rearmDistanceCm} cm)`
    : `${latestCycle.outcome.toUpperCase()} (${latestCycle.cycle_id})`;

  const recommendedAction = !bridgeOnline
    ? "Bridge offline — ESP32 runs local ultrasonic fallback; start bridge service and check camera."
    : !engineOnline
    ? "Decision engine heartbeat stale — start local bridge service."
    : engineState?.recommended_action || "Inspect filters during routine schedule.";

  return (
    <section className="rounded border border-navy-700 bg-navy-900 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Waste Accumulation Monitoring
          </h3>
          <DemoBadge source={engineState?.source || latestReading?.source} />
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-slate-400">
            Engine:{" "}
            {engineOnline
              ? `Active (${engineAgeSeconds}s ago)`
              : engineAgeSeconds !== null
              ? `Offline (${engineAgeSeconds}s ago)`
              : "Not running"}
          </span>
          <StatusBadge
            tone={modelConnected ? riskTone : blockageRisk === "CONFIRMED_OVERLOADING" ? "critical" : "warning"}
            label={
              !modelConnected && blockageRisk === "NORMAL"
                ? "ULTRASONIC ONLY (NO MODEL)"
                : blockageRisk
            }
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded border border-navy-700 bg-navy-950 p-3">
          <div className="text-[10px] uppercase text-slate-500">Camera Level Trend</div>
          <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
            {aiTrendText}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {modelConnected
              ? engineState?.ai_summary || "Model connected"
              : "AI MODEL NOT CONNECTED"}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-3">
          <div className="text-[10px] uppercase text-slate-500">Post-Push Result</div>
          <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
            {postPushResult}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Rearm threshold: {settings.rearmDistanceCm} cm · Pushes/1h:{" "}
            {engineState?.pushes_last_hour ?? 0}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-3">
          <div className="text-[10px] uppercase text-slate-500">
            Ultrasonic & Chamber Fill
          </div>
          <div className="mt-1 font-mono text-base font-bold text-slate-100">
            {distDisplay}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {ultrasonicDelta !== null
              ? `Delta: ${ultrasonicDelta >= 0 ? "+" : ""}${ultrasonicDelta} cm · `
              : ""}
            Chamber: {chamberDisplay}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-3">
          <div className="text-[10px] uppercase text-slate-500">Overloading State</div>
          <div className="mt-1.5">
            <StatusBadge tone={riskTone} label={blockageRisk} />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">
            {engineState?.stuck_waste
              ? "Stuck waste persisting after push"
              : "Ultrasonic + camera persistence"}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded border border-navy-700 bg-navy-950 px-3 py-2 text-xs text-slate-300">
        <span className="font-semibold text-cyan-300">Recommended Action: </span>
        {recommendedAction}
      </div>
    </section>
  );
}
