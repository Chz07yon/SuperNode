"use client";

import React from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { DemoBadge } from "./DemoBadge";

export interface TrendPoint {
  time: string;
  value: number | null;
  source?: "hardware" | "simulated";
}

export function TrendChart({
  title,
  unit,
  data,
  color = "#38bdf8",
  height = 180,
  isStale = false,
  emptyMessage = "No readings available yet.",
  domain,
}: {
  title: string;
  unit: string;
  data: TrendPoint[];
  color?: string;
  height?: number;
  isStale?: boolean;
  emptyMessage?: string;
  domain?: [number | "auto", number | "auto"];
}) {
  const hasSimulated = data.some((d) => d.source === "simulated");

  return (
    <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {title}
          </h3>
          {unit && (
            <span className="font-mono text-[11px] text-slate-500">({unit})</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {hasSimulated && <DemoBadge source="simulated" />}
          {isStale && (
            <span className="rounded border border-red-800 bg-red-950 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-300">
              STALE
            </span>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded border border-dashed border-navy-700 text-xs text-slate-500"
        >
          {emptyMessage}
        </div>
      ) : (
        <div style={{ width: "100%", height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 6, right: 8, left: -16, bottom: 0 }}
            >
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
              <XAxis
                dataKey="time"
                stroke="#64748b"
                tick={{ fontSize: 10, fill: "#64748b" }}
                minTickGap={28}
              />
              <YAxis
                stroke="#64748b"
                tick={{ fontSize: 10, fill: "#64748b" }}
                domain={domain || ["auto", "auto"]}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0b111d",
                  border: "1px solid #334155",
                  borderRadius: "4px",
                  fontSize: "12px",
                  color: "#e2e8f0",
                }}
                formatter={(val: unknown) =>
                  val === null || val === undefined
                    ? ["Dropout", title]
                    : [`${Number(val).toFixed(2)} ${unit}`, title]
                }
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke={isStale ? "#64748b" : color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 3 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
