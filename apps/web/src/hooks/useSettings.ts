"use client";

import { useMemo } from "react";
import { parseSettings } from "@/lib/telemetry";
import type { ParsedSettings, SettingRow } from "@/lib/types";
import { useRealtimeTable } from "./useRealtimeTable";

export function useSettings(nodeId: string): {
  rows: SettingRow[];
  parsed: ParsedSettings;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
} {
  const { data, loading, error, refetch } = useRealtimeTable<SettingRow>(
    "settings",
    {
      nodeId,
      sourceFilter: "all",
      orderBy: "key",
      ascending: true,
      limit: 50,
    }
  );

  const parsed = useMemo(() => parseSettings(data), [data]);

  return {
    rows: data,
    parsed,
    loading,
    error,
    refetch,
  };
}
