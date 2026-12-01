"use client";

import React from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface BucketChartPoint {
  label: string;
  avg: number | null;
  min: number | null;
  max: number | null;
}

export function BucketRangeChart({
  title,
  unit,
  data,
  bucketLabel,
  loading,
  emptyMessage = "No aggregated buckets in selected range.",
}: {
  title: string;
  unit: string;
  data: BucketChartPoint[];
  bucketLabel: string;
  loading: boolean;
  emptyMessage?: string;
}) {
  return (
    <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            {title}
          </h3>
          <span className="font-mono text-[11px] text-slate-400">({unit})</span>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          SQL Bucket: {bucketLabel} · {data.length} point(s)
        </span>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center rounded border border-dashed border-navy-700 text-xs text-slate-400">
          Loading SQL aggregation...
        </div>
      ) : data.length === 0 ? (
        <div className="flex h-64 items-center justify-center rounded border border-dashed border-navy-700 text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
            >
              <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                stroke="#64748b"
                tick={{ fontSize: 10, fill: "#64748b" }}
                minTickGap={28}
              />
              <YAxis
                stroke="#64748b"
                tick={{ fontSize: 10, fill: "#64748b" }}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0b111d",
                  border: "1px solid #334155",
                  borderRadius: "4px",
                  fontSize: "12px",
                  color: "#e2e8f0",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "11px" }} />
              <Line
                type="monotone"
                dataKey="max"
                name={`Max (${unit})`}
                stroke="#0284c7"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="avg"
                name={`Avg (${unit})`}
                stroke="#22d3ee"
                strokeWidth={2}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="min"
                name={`Min (${unit})`}
                stroke="#64748b"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                dot={false}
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
