"use client";

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="w-full max-w-lg rounded border border-red-800 bg-navy-900 p-5 text-slate-200">
        <div className="flex items-center gap-2 text-red-400">
          <AlertTriangle className="h-5 w-5" />
          <h2 className="text-sm font-bold uppercase tracking-wider">
            Control Room View Degraded
          </h2>
        </div>
        <p className="mt-2 text-xs text-slate-300">
          An unexpected client error occurred while rendering this view:{" "}
          <span className="font-mono text-red-200">
            {error.message || "Unknown error"}
          </span>
        </p>
        <div className="mt-4">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload View
          </button>
        </div>
      </div>
    </div>
  );
}
