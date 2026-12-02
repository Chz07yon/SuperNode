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
    isStale,
    chamber,
    aiStatus,
    aiDetections,
    engineState,
  } = useNodeContext();

  const latestDet = aiDetections[0] || null;
  const aiSummary =
    engineState?.ai_summary ||
    (aiStatus.cameraOnline && aiStatus.modelConnected
      ? `${aiStatus.accumulationLevel} (${aiStatus.objectCount} obj, ${aiStatus.overallCoveragePct.toFixed(1)}%)`
      : latestDet
      ? `${latestDet.label} (${(latestDet.confidence * 100).toFixed(0)}%)`
      : aiStatus.cameraOnline
      ? "Camera Live"
      : "Standby");

  const blockageRisk = engineState?.blockage_state || "NORMAL";
  const riskTone = RISK_TONE[blockageRisk] || "normal";

  const recommendedAction =
    engineState?.recommended_action ||
    "Chamber and camera monitoring nominal. Continue routine operation.";

  const levelDisplay = !chamber.calibrated
    ? "Uncalibrated"
    : chamber.dropout
    ? "Sensor Dropout"
    : isStale
    ? "STALE"
    : `${chamber.fillPct}% (${chamber.statusLabel})`;

  return (
    <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Waste Accumulation Monitoring
          </h2>
          <DemoBadge source={engineState?.source ?? latestReading?.source} />
        </div>

        <StatusBadge tone={riskTone} label={blockageRisk} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
          <div className="text-[10px] uppercase text-slate-500">Chamber Level</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
            {levelDisplay}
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
