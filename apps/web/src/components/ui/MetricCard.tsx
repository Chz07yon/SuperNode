import React from "react";
import type { DataSource } from "@/lib/types";
import { DemoBadge } from "./DemoBadge";
import { StatusBadge, type BadgeTone } from "./StatusBadge";

export function MetricCard({
  title,
  value,
  subtitle,
  badge,
  source,
  isStale = false,
  footer,
  className = "",
}: {
  title: string;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: { label: string; tone: BadgeTone };
  source?: DataSource | null;
  isStale?: boolean;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col justify-between rounded border bg-navy-900 p-3.5 ${
        isStale ? "border-red-900/70" : "border-navy-700"
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {title}
        </span>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <DemoBadge source={source} />
          {isStale ? (
            <StatusBadge tone="critical" label="STALE" />
          ) : badge ? (
            <StatusBadge tone={badge.tone} label={badge.label} />
          ) : null}
        </div>
      </div>

      <div className="mt-2">
        <div
          className={`tabular-nums text-2xl font-semibold tracking-tight ${
            isStale ? "text-slate-500 line-through decoration-red-500/70" : "text-slate-100"
          }`}
        >
          {value}
        </div>
        {subtitle && (
          <div className="mt-1 text-xs text-slate-400">
            {isStale ? "Last reading expired — awaiting live data" : subtitle}
          </div>
        )}
      </div>

      {footer && (
        <div className="mt-3 border-t border-navy-700/80 pt-2 text-[11px] text-slate-400">
          {footer}
        </div>
      )}
    </div>
  );
}
