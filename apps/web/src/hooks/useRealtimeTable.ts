"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/lib/supabase/browser";
import type { SourceFilter } from "@/lib/types";

export type RealtimeConnectionState =
  | "unconfigured"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface UseRealtimeTableOptions {
  nodeId: string;
  sourceFilter?: SourceFilter;
  orderBy?: string;
  ascending?: boolean;
  limit?: number;
  realtimeTable?: string;
  enabled?: boolean;
}

export interface UseRealtimeTableResult<T> {
  data: T[];
  loading: boolean;
  error: string | null;
  connectionState: RealtimeConnectionState;
  lastSyncedAt: Date | null;
  refetch: () => Promise<void>;
}

export function useRealtimeTable<T extends { id: string | number }>(
  tableName: string,
  options: UseRealtimeTableOptions
): UseRealtimeTableResult<T> {
  const {
    nodeId,
    sourceFilter = "all",
    orderBy = "created_at",
    ascending = false,
    limit = 100,
    realtimeTable,
    enabled = true,
  } = options;

  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] =
    useState<RealtimeConnectionState>(
      isSupabaseConfigured() ? "connecting" : "unconfigured"
    );
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchRows = useCallback(async () => {
    if (!enabled || !isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    try {
      const supabase = getSupabaseBrowserClient();
      let query = supabase
        .from(tableName)
        .select("*")
        .eq("node_id", nodeId)
        .order(orderBy, { ascending })
        .limit(limit);

      if (sourceFilter !== "all") {
        query = query.eq("source", sourceFilter);
      }

      const { data: rows, error: queryErr } = await query;
      if (queryErr) {
        setError(queryErr.message);
      } else {
        setError(null);
        setData((rows as T[]) || []);
        setLastSyncedAt(new Date());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [enabled, tableName, nodeId, sourceFilter, orderBy, ascending, limit]);

  useEffect(() => {
    void fetchRows();
  }, [fetchRows]);

  // Refetch on browser reconnect or tab focus
  useEffect(() => {
    if (!enabled || !isSupabaseConfigured()) return;

    const handleOnline = () => {
      setConnectionState("reconnecting");
      void fetchRows();
      setReconnectTick((t) => t + 1);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchRows();
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, fetchRows]);

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured()) return;

    const supabase = getSupabaseBrowserClient();
    const targetTable = realtimeTable || tableName;
    let disposed = false;

    setConnectionState("connecting");

    const channel: RealtimeChannel = supabase
      .channel(`rt-${tableName}-${nodeId}-${sourceFilter}-${reconnectTick}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: targetTable,
          filter: `node_id=eq.${nodeId}`,
        },
        () => {
          // Refetch keeps ordering, sourceFilter, and Postgres view columns consistent
          void fetchRows();
        }
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          setConnectionState("connected");
          setError(null);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionState("reconnecting");
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            if (!disposed) {
              setReconnectTick((t) => t + 1);
            }
          }, 3000);
        } else if (status === "CLOSED") {
          setConnectionState("error");
        }
      });

    return () => {
      disposed = true;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      void supabase.removeChannel(channel);
    };
  }, [enabled, tableName, realtimeTable, nodeId, sourceFilter, reconnectTick, fetchRows]);

  return {
    data,
    loading,
    error,
    connectionState,
    lastSyncedAt,
    refetch: fetchRows,
  };
}
