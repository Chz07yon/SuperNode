import React from "react";
import type { ChamberComputation } from "@/lib/telemetry";

export function ChamberGraphic({
  chamber,
  ultrasonicCm,
  emptyCm,
  fullCm,
  isStale,
}: {
  chamber: ChamberComputation;
  ultrasonicCm: number | null;
  emptyCm: number | null;
  fullCm: number | null;
  isStale: boolean;
}) {
  const fillPct = chamber.calibrated && chamber.fillPct !== null && !isStale
    ? chamber.fillPct
    : 0;

  const fillColor =
    chamber.statusLabel === "Full"
      ? "#dc2626"
      : chamber.statusLabel === "Nearly Full"
        ? "#d97706"
        : chamber.statusLabel === "Filling"
          ? "#06b6d4"
          : "#10b981";

  // SVG internal chamber box: y=44 (top/full) to y=176 (bottom/empty), height=132
  const innerTop = 44;
  const innerHeight = 132;
  const fillHeight = Math.round((fillPct / 100) * innerHeight);
  const wasteTopY = innerTop + innerHeight - fillHeight;

  return (
    <div className="flex flex-col items-center rounded border border-navy-700 bg-navy-900 p-3.5">
      <div className="mb-2 flex w-full items-center justify-between text-xs">
        <span className="font-semibold uppercase tracking-wider text-slate-300">
          Collection Chamber Profile
        </span>
        <span className="font-mono text-[11px] text-slate-400">
          {isStale
            ? "STALE"
            : chamber.calibrated && chamber.fillPct !== null
              ? `${chamber.fillPct}%`
              : chamber.statusLabel}
        </span>
      </div>

      <svg
        viewBox="0 0 220 200"
        className="h-48 w-full max-w-[240px]"
        role="img"
        aria-label="Removable collection chamber fill schematic"
      >
        {/* Top-mounted ultrasonic sensor housing */}
        <rect x="82" y="6" width="56" height="14" rx="2" fill="#1e293b" stroke="#475569" />
        <circle cx="98" cy="13" r="3" fill="#38bdf8" />
        <circle cx="122" cy="13" r="3" fill="#38bdf8" />
        <text x="110" y="30" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace">
          ULTRASONIC
        </text>

        {/* Measurement beam */}
        {!isStale && ultrasonicCm !== null && (
          <line
            x1="110"
            y1="34"
            x2="110"
            y2={chamber.calibrated && chamber.fillPct !== null ? wasteTopY : 172}
            stroke="#38bdf8"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
        )}

        {/* Chamber walls */}
        <rect
          x="45"
          y={innerTop}
          width="130"
          height={innerHeight}
          fill="#070b12"
          stroke="#475569"
          strokeWidth="2"
        />

        {/* Full threshold line */}
        <line x1="40" y1={innerTop + 6} x2="180" y2={innerTop + 6} stroke="#ef4444" strokeWidth="1" strokeDasharray="2 2" />
        <text x="184" y={innerTop + 9} fill="#f87171" fontSize="8" fontFamily="monospace">
          {fullCm !== null ? `${fullCm}cm` : "FULL"}
        </text>

        {/* Empty bottom label */}
        <text x="184" y={innerTop + innerHeight} fill="#64748b" fontSize="8" fontFamily="monospace">
          {emptyCm !== null ? `${emptyCm}cm` : "EMPTY"}
        </text>

        {/* Waste fill level (smooth CSS transition, flat control-room style) */}
        {chamber.calibrated && chamber.fillPct !== null && !isStale && (
          <rect
            x="47"
            y={wasteTopY}
            width="126"
            height={Math.max(0, fillHeight - 1)}
            fill={fillColor}
            fillOpacity="0.65"
            className="transition-all duration-500 ease-out"
          />
        )}

        {/* Center text overlay when uncalibrated / dropout / stale */}
        {(isStale || !chamber.calibrated || chamber.dropout) && (
          <text
            x="110"
            y="112"
            textAnchor="middle"
            fill="#cbd5e1"
            fontSize="10"
            fontFamily="monospace"
            fontWeight="bold"
          >
            {isStale
              ? "TELEMETRY STALE"
              : chamber.dropout
                ? "SENSOR DROPOUT"
                : "UNCALIBRATED"}
          </text>
        )}
      </svg>

      <div className="mt-2 grid w-full grid-cols-2 gap-2 border-t border-navy-700 pt-2 font-mono text-[11px] text-slate-400">
        <div>
          Empty: <span className="text-slate-200">{emptyCm !== null ? `${emptyCm} cm` : "Unset"}</span>
        </div>
        <div className="text-right">
          Full: <span className="text-slate-200">{fullCm !== null ? `${fullCm} cm` : "Unset"}</span>
        </div>
      </div>
    </div>
  );
}
