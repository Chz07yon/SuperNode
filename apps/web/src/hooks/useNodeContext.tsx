"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  computeChamberFill,
  deriveSystemBanner,
  type ChamberComputation,
  type SystemBannerState,
} from "@/lib/telemetry";
import type {
  AiDetectionRow,
  AiServiceStatus,
  AlertRow,
  BridgeHeartbeat,
  ChamberHistoryRow,
  CycleRow,
  DecisionEngineState,
  EventRow,
  MaintenanceRecordRow,
  ParsedSettings,
  ReadingRow,
  SettingRow,
  SourceFilter,
} from "@/lib/types";
import { useLatestReading } from "./useLatestReading";
import {
  useRealtimeTable,
  type RealtimeConnectionState,
} from "./useRealtimeTable";
import { useSettings } from "./useSettings";

interface NodeContextValue {
  nodeId: string;
  setNodeId: (id: string) => void;
  sourceFilter: SourceFilter;
  setSourceFilter: (f: SourceFilter) => void;
  settingsRows: SettingRow[];
  settings: ParsedSettings;
  refetchSettings: () => Promise<void>;
  latestReading: ReadingRow | null;
  recentReadings: ReadingRow[];
  ageSeconds: number | null;
  isStale: boolean;
  isOnline: boolean;
  readingsLoading: boolean;
  readingsError: string | null;
  connectionState: RealtimeConnectionState;
  refetchReadings: () => Promise<void>;
  chamber: ChamberComputation;
  alerts: AlertRow[];
  activeAlerts: AlertRow[];
  refetchAlerts: () => Promise<void>;
  events: EventRow[];
  cycles: CycleRow[];
  refetchCycles: () => Promise<void>;
  aiDetections: AiDetectionRow[];
  chamberHistory: ChamberHistoryRow[];
  maintenanceRecords: MaintenanceRecordRow[];
  refetchMaintenance: () => Promise<void>;
  aiStatus: AiServiceStatus;
  refreshAiStatus: () => Promise<void>;
  bridgeHeartbeat: BridgeHeartbeat | null;
  bridgeOnline: boolean;
  bridgeAgeSeconds: number | null;
  cameraOnline: boolean;
  modelConnected: boolean;
  engineState: DecisionEngineState | null;
  engineOnline: boolean;
  engineAgeSeconds: number | null;
  banner: SystemBannerState;
}

const NodeContext = createContext<NodeContextValue | null>(null);

const DEFAULT_AI_STATUS: AiServiceStatus = {
  serviceReachable: false,
  bridgeOnline: false,
  mainEspOnline: false,
  cameraOnline: false,
  modelConnected: false,
  modelVersion: "none",
  collectMode: false,
  lastBeat: null,
  detail: "Checking bridge service...",
};

export function NodeProvider({ children }: { children: React.ReactNode }) {
  const [nodeId, setNodeId] = useState("node-01");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [aiStatus, setAiStatus] = useState<AiServiceStatus>(DEFAULT_AI_STATUS);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const {
    rows: settingsRows,
    parsed: settings,
    refetch: refetchSettings,
  } = useSettings(nodeId);

  const {
    latest: latestReading,
    recentReadings,
    ageSeconds,
    isStale,
    isOnline,
    loading: readingsLoading,
    error: readingsError,
    connectionState,
    refetch: refetchReadings,
  } = useLatestReading(nodeId, settings.staleTimeoutS, sourceFilter, 200);

  const { data: alerts, refetch: refetchAlerts } = useRealtimeTable<AlertRow>(
    "alerts",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 100,
    }
  );

  const { data: events } = useRealtimeTable<EventRow>("events", {
    nodeId,
    sourceFilter,
    orderBy: "created_at",
    ascending: false,
    limit: 100,
  });

  const { data: cycles, refetch: refetchCycles } = useRealtimeTable<CycleRow>(
    "cycles",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 60,
    }
  );

  const { data: aiDetections } = useRealtimeTable<AiDetectionRow>(
    "ai_detections",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 60,
    }
  );

  const { data: chamberHistory } = useRealtimeTable<ChamberHistoryRow>(
    "chamber_history",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 100,
    }
  );

  const { data: maintenanceRecords, refetch: refetchMaintenance } =
    useRealtimeTable<MaintenanceRecordRow>("maintenance_records", {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 50,
    });

  const refreshAiStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/status", { cache: "no-store" });
      if (!res.ok) {
        setAiStatus({
          ...DEFAULT_AI_STATUS,
          detail: `Status probe HTTP ${res.status}`,
        });
        return;
      }
      const data = (await res.json()) as AiServiceStatus;
      setAiStatus(data);
    } catch {
      setAiStatus({
        ...DEFAULT_AI_STATUS,
        detail: "Bridge service unreachable",
      });
    }
  }, []);

  useEffect(() => {
    void refreshAiStatus();
    const timer = setInterval(() => {
      void refreshAiStatus();
    }, 10000);
    return () => clearInterval(timer);
  }, [refreshAiStatus]);

  const chamber = useMemo(
    () =>
      computeChamberFill(
        latestReading?.ultrasonic_cm !== undefined &&
          latestReading?.ultrasonic_cm !== null
          ? Number(latestReading.ultrasonic_cm)
          : null,
        settings
      ),
    [latestReading?.ultrasonic_cm, settings]
  );

  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === "active"),
    [alerts]
  );

  const bridgeHeartbeat = useMemo<BridgeHeartbeat | null>(() => {
    const row = settingsRows.find((r) => r.key === "bridge_heartbeat");
    if (!row?.value) return null;
    try {
      return JSON.parse(row.value) as BridgeHeartbeat;
    } catch {
      return null;
    }
  }, [settingsRows]);

  const bridgeAgeSeconds = useMemo(() => {
    const tsRaw = bridgeHeartbeat?.last_beat || aiStatus.lastBeat;
    if (!tsRaw) return null;
    const ts = Date.parse(tsRaw);
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  }, [bridgeHeartbeat?.last_beat, aiStatus.lastBeat, nowMs]);

  const bridgeOnline = Boolean(
    aiStatus.bridgeOnline ||
      (bridgeHeartbeat?.bridge_online &&
        bridgeAgeSeconds !== null &&
        bridgeAgeSeconds <= 25)
  );

  const cameraOnline = bridgeOnline
    ? Boolean(
        bridgeHeartbeat ? bridgeHeartbeat.camera_online : aiStatus.cameraOnline
      )
    : false;

  const modelConnected = Boolean(
    bridgeHeartbeat ? bridgeHeartbeat.model_connected : aiStatus.modelConnected
  );

  const engineState = useMemo<DecisionEngineState | null>(() => {
    const row = settingsRows.find((r) => r.key === "decision_engine_state");
    if (!row?.value) return null;
    try {
      return JSON.parse(row.value) as DecisionEngineState;
    } catch {
      return null;
    }
  }, [settingsRows]);

  const engineAgeSeconds = useMemo(() => {
    if (!engineState?.last_beat) return null;
    const ts = Date.parse(engineState.last_beat);
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  }, [engineState?.last_beat, nowMs]);

  const engineOnline =
    engineAgeSeconds !== null && engineAgeSeconds <= 25;

  const banner = useMemo(
    () =>
      deriveSystemBanner({
        latestReading,
        ageSeconds,
        isStale,
        settings,
        chamber,
        activeAlerts,
        aiStatus,
        bridgeOnline,
        bridgeHeartbeat,
        engineState,
        latestCycle: cycles[0] || null,
      }),
    [
      latestReading,
      ageSeconds,
      isStale,
      settings,
      chamber,
      activeAlerts,
      aiStatus,
      bridgeOnline,
      bridgeHeartbeat,
      engineState,
      cycles,
    ]
  );

  const value: NodeContextValue = {
    nodeId,
    setNodeId,
    sourceFilter,
    setSourceFilter,
    settingsRows,
    settings,
    refetchSettings,
    latestReading,
    recentReadings,
    ageSeconds,
    isStale,
    isOnline,
    readingsLoading,
    readingsError,
    connectionState,
    refetchReadings,
    chamber,
    alerts,
    activeAlerts,
    refetchAlerts,
    events,
    cycles,
    refetchCycles,
    aiDetections,
    chamberHistory,
    maintenanceRecords,
    refetchMaintenance,
    aiStatus,
    refreshAiStatus,
    bridgeHeartbeat,
    bridgeOnline,
    bridgeAgeSeconds,
    cameraOnline,
    modelConnected,
    engineState,
    engineOnline,
    engineAgeSeconds,
    banner,
  };

  return <NodeContext.Provider value={value}>{children}</NodeContext.Provider>;
}

export function useNodeContext(): NodeContextValue {
  const ctx = useContext(NodeContext);
  if (!ctx) {
    throw new Error("useNodeContext must be used inside NodeProvider");
  }
  return ctx;
}
