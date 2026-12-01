"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReadingWithFlowRow, SourceFilter } from "@/lib/types";
import {
  useRealtimeTable,
  type RealtimeConnectionState,
} from "./useRealtimeTable";

export interface UseLatestReadingResult {
  latest: ReadingWithFlowRow | null;
  recentReadings: ReadingWithFlowRow[];
  ageSeconds: number | null;
  isStale: boolean;
  isOnline: boolean;
  loading: boolean;
  error: string | null;
  connectionState: RealtimeConnectionState;
  refetch: () => Promise<void>;
}

export function useLatestReading(
  nodeId: string,
  staleTimeoutS: number,
  sourceFilter: SourceFilter = "all",
  historyLimit = 120
): UseLatestReadingResult {
  const {
    data,
    loading,
    error,
    connectionState,
    refetch,
  } = useRealtimeTable<ReadingWithFlowRow>("readings_with_flow", {
    nodeId,
    sourceFilter,
    orderBy: "created_at",
    ascending: false,
    limit: historyLimit,
    realtimeTable: "readings",
  });

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const latest = data.length > 0 ? data[0] : null;

  const ageSeconds = useMemo(() => {
    if (!latest?.created_at) return null;
    const ts = Date.parse(latest.created_at);
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  }, [latest?.created_at, nowMs]);

  const isStale = useMemo(() => {
    if (!latest || ageSeconds === null) return false;
    return ageSeconds > staleTimeoutS;
  }, [latest, ageSeconds, staleTimeoutS]);

  const isOnline = Boolean(latest) && !isStale;

  // Return chronological order for charts as well
  const recentReadings = useMemo(() => [...data].reverse(), [data]);

  return {
    latest,
    recentReadings,
    ageSeconds,
    isStale,
    isOnline,
    loading,
    error,
    connectionState,
    refetch,
  };
}
