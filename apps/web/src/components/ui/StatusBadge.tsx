import React from "react";

export type BadgeTone =
  | "normal"
  | "warning"
  | "critical"
  | "offline"
  | "info"
  | "neutral";

const TONE_CLASSES: Record<BadgeTone, string> = {
  normal: "border-emerald-700/80 bg-emerald-950/80 text-emerald-300",
  warning: "border-amber-700/80 bg-amber-950/80 text-amber-300",
  critical: "border-red-700/80 bg-red-950/80 text-red-300",
  offline: "border-red-800 bg-red-950 text-red-300",
  info: "border-cyan-700/80 bg-cyan-950/80 text-cyan-300",
  neutral: "border-slate-700 bg-slate-900 text-slate-300",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  normal: "bg-emerald-400",
  warning: "bg-amber-400",
  critical: "bg-red-400",
  offline: "bg-red-500",
  info: "bg-cyan-400",
  neutral: "bg-slate-400",
};

export function StatusBadge({
  tone = "neutral",
  label,
  showDot = true,
  className = "",
}: {
  tone?: BadgeTone;
  label: string;
  showDot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${TONE_CLASSES[tone]} ${className}`}
    >
      {showDot && (
        <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[tone]}`} />
      )}
      {label}
    </span>
  );
}
