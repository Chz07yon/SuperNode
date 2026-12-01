import React from "react";
import type { DataSource } from "@/lib/types";

export function DemoBadge({
  source,
  className = "",
}: {
  source?: DataSource | null;
  className?: string;
}) {
  if (source !== "simulated") return null;

  return (
    <span
      title="Simulated telemetry (source: simulated) — not physical hardware"
      className={`inline-flex items-center rounded border border-amber-600/80 bg-amber-950 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-300 ${className}`}
    >
      DEMO
    </span>
  );
}
