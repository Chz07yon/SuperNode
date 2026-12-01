import React from "react";
import { formatAge } from "@/lib/telemetry";

export function StaleIndicator({
  ageSeconds,
  staleTimeoutS,
  isStale,
  hasReading,
}: {
  ageSeconds: number | null;
  staleTimeoutS: number;
  isStale: boolean;
  hasReading: boolean;
}) {
  if (!hasReading) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-400">
        NO TELEMETRY
      </span>
    );
  }

  if (isStale) {
    return (
      <span
        title={`No reading received for ${ageSeconds}s (stale timeout: ${staleTimeoutS}s)`}
        className="inline-flex items-center gap-1.5 rounded border border-red-700 bg-red-950 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
        STALE ({formatAge(ageSeconds)})
      </span>
    );
  }

  return (
    <span
      title={`Live within ${staleTimeoutS}s timeout`}
      className="inline-flex items-center gap-1.5 rounded border border-emerald-800/80 bg-emerald-950/60 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      LIVE ({formatAge(ageSeconds)})
    </span>
  );
}
