"use client";

import React from "react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

const RISK_TONE: Record<string, BadgeTone> = {
  NORMAL: "normal",
  WASTE_DETECTED: "info",
  FLOW_DROP: "warning",
  POTENTIAL_BLOCKAGE: "warning",
  CONFIRMED_OVERLOADING: "critical",
};

export function WasteAccumulationPanel() {
  const {
    latestReading,
    recentReadings,
    isStale,
    chamber,
    flow,
    aiStatus,
    aiDetections,
    engineState,
    engineOnline,
    engineAgeSeconds,
    settings,
  } = useNodeContext();

  const prevReading =
    recentReadings.length >= 2
      ? recentReadings[recentReadings.length - 2]
      : null;

  const useLMin = settings.flowPulsesPerLitre !== null;

  const currentFlowVal =
    engineState?.current_flow ??
    (useLMin ? flow.flowLMin : flow.pulsesPerSec);

  const previousFlowVal =
    engineState?.previous_flow ??
    (prevReading
      ? useLMin
        ? prevReading.flow_l_min
        : prevReading.pulses_per_sec
      : null);

  const flowUnit = engineState?.flow_unit || (useLMin ? "L/min" : "pulses/sec");

  let changePct = engineState?.flow_change_pct ?? null;
  if (
    changePct === null &&
    currentFlowVal !== null &&
    previousFlowVal !== null &&
    previousFlowVal > 0
  ) {
    changePct = Number(
      (((currentFlowVal - previousFlowVal) / previousFlowVal) * 100).toFixed(1)
    );
  }

  const latestDet = aiDetections[0] || null;
  const aiSummary =
    engineState?.ai_summary ||
    (aiStatus.cameraOnline && aiStatus.modelConnected
      ? `${aiStatus.accumulationLevel} (${aiStatus.objectCount} obj, ${aiStatus.overallCoveragePct.toFixed(1)}%)`
      : latestDet
      ? `${latestDet.label} (${(latestDet.confidence * 100).toFixed(0)}%)`
      : !aiStatus.cameraOnline
      ? "CAMERA OFFLINE"
      : "AI MODEL NOT CONNECTED");

  const blockageRisk = engineState?.blockage_state || "NORMAL";
  const riskTone = RISK_TONE[blockageRisk] || "neutral";

  const recommendedAction = !engineOnline
    ? "Detection engine offline — start the Python AI / decision engine service to resume automated blockage evaluation."
    : engineState?.recommended_action ||
      "Awaiting initial evaluation window from decision engine.";

  const levelDisplay = !chamber.calibrated
    ? "Uncalibrated"
    : chamber.dropout
    ? "Sensor Dropout"
    : isStale
    ? "STALE"
    : `${chamber.fillPct}% (${chamber.statusLabel})`;

  const formatFlowNum = (val: number | null | undefined) => {
    if (val === null || val === undefined) return "—";
    if (val === 0) return "No flow";
    return `${val.toFixed(2)} ${flowUnit}`;
  };

  return (
    <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Waste Accumulation Monitoring
          </h2>
          <DemoBadge source={engineState?.source ?? latestReading?.source} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!engineOnline ? (
            <StatusBadge
              tone="critical"
              label={
                engineAgeSeconds === null
                  ? "Detection engine offline"
                  : `Detection engine offline (${engineAgeSeconds}s)`
              }
            />
          ) : (
            <StatusBadge tone="normal" label="Engine Live" />
          )}
          <StatusBadge tone={riskTone} label={blockageRisk} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">Chamber Level</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
            {levelDisplay}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">
            Current vs Previous Flow
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
            {isStale ? "STALE" : formatFlowNum(currentFlowVal)}
          </div>
          <div className="font-mono text-[11px] text-slate-400">
            Prev: {formatFlowNum(previousFlowVal)}
            {engineState?.baseline_flow !== null &&
            engineState?.baseline_flow !== undefined
              ? ` · Base: ${engineState.baseline_flow.toFixed(1)}`
              : ""}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">Flow Change %</div>
          <div
            className={`mt-1 font-mono text-sm font-semibold ${
              changePct !== null && changePct <= -40
                ? "text-amber-300"
                : "text-slate-100"
            }`}
          >
            {changePct !== null
              ? `${changePct > 0 ? "+" : ""}${changePct.toFixed(1)}%`
              : "—"}
          </div>
          <div className="text-[11px] text-slate-400">
            {currentFlowVal === 0 && !engineState?.flow_drop
              ? "Dry channel (normal)"
              : "vs active baseline"}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">AI Result</div>
          <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
            {aiSummary}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">Blockage Risk</div>
          <div className="mt-1">
            <StatusBadge tone={riskTone} label={blockageRisk} />
          </div>
        </div>
      </div>

      <div className="mt-3 rounded border border-navy-700/80 bg-navy-950 px-3 py-2 text-xs text-slate-200">
        <span className="font-semibold text-cyan-300">Recommended Action:</span>{" "}
        {recommendedAction}
      </div>
    </section>
  );
}
