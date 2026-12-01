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
  computeReadingFlow,
  computeTotalLitres,
  deriveSystemBanner,
  type ChamberComputation,
  type FlowDisplay,
  type SystemBannerState,
} from "@/lib/telemetry";
import type {
  AiDetectionRow,
  AiServiceStatus,
  AlertRow,
  ChamberHistoryRow,
  CommandRow,
  DecisionEngineState,
  EventRow,
  MaintenanceRecordRow,
  MechanicalOperationRow,
  ParsedSettings,
  ReadingWithFlowRow,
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
  latestReading: ReadingWithFlowRow | null;
  recentReadings: ReadingWithFlowRow[];
  ageSeconds: number | null;
  isStale: boolean;
  isOnline: boolean;
  readingsLoading: boolean;
  readingsError: string | null;
  connectionState: RealtimeConnectionState;
  refetchReadings: () => Promise<void>;
  chamber: ChamberComputation;
  flow: FlowDisplay;
  totalLitres: number | null;
  alerts: AlertRow[];
  activeAlerts: AlertRow[];
  refetchAlerts: () => Promise<void>;
  events: EventRow[];
  commands: CommandRow[];
  refetchCommands: () => Promise<void>;
  aiDetections: AiDetectionRow[];
  mechanicalOperations: MechanicalOperationRow[];
  chamberHistory: ChamberHistoryRow[];
  maintenanceRecords: MaintenanceRecordRow[];
  refetchMaintenance: () => Promise<void>;
  aiStatus: AiServiceStatus;
  refreshAiStatus: () => Promise<void>;
  engineState: DecisionEngineState | null;
  engineOnline: boolean;
  engineAgeSeconds: number | null;
  banner: SystemBannerState;
}

const NodeContext = createContext<NodeContextValue | null>(null);

const DEFAULT_AI_STATUS: AiServiceStatus = {
  serviceReachable: false,
  cameraOnline: false,
  modelConnected: false,
  streamUrl: null,
  fps: 0,
  accumulationLevel: "NORMAL",
  overallCoveragePct: 0,
  primaryZoneCoveragePct: null,
  secondaryZoneCoveragePct: null,
  objectCount: 0,
  counts: {},
  lastFrameAt: null,
  detail: "Checking AI service...",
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

  // When flow calibration changes in settings, re-query readings_with_flow
  useEffect(() => {
    void refetchReadings();
  }, [settings.flowPulsesPerLitre, refetchReadings]);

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

  const { data: commands, refetch: refetchCommands } =
    useRealtimeTable<CommandRow>("commands", {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 50,
    });

  const { data: aiDetections } = useRealtimeTable<AiDetectionRow>(
    "ai_detections",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 50,
    }
  );

  const { data: mechanicalOperations } =
    useRealtimeTable<MechanicalOperationRow>("mechanical_operations", {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 50,
    });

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
        detail: "AI service unreachable",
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

  const flow = useMemo(
    () => computeReadingFlow(latestReading, settings.flowPulsesPerLitre),
    [latestReading, settings.flowPulsesPerLitre]
  );

  const totalLitres = useMemo(
    () => computeTotalLitres(recentReadings, settings.flowPulsesPerLitre),
    [recentReadings, settings.flowPulsesPerLitre]
  );

  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === "active"),
    [alerts]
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
    engineAgeSeconds !== null && engineAgeSeconds <= 20;

  const banner = useMemo(
    () =>
      deriveSystemBanner({
        latestReading,
        ageSeconds,
        isStale,
        settings,
        chamber,
        flow,
        activeAlerts,
        aiStatus,
      }),
    [
      latestReading,
      ageSeconds,
      isStale,
      settings,
      chamber,
      flow,
      activeAlerts,
      aiStatus,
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
    flow,
    totalLitres,
    alerts,
    activeAlerts,
    refetchAlerts,
    events,
    commands,
    refetchCommands,
    aiDetections,
    mechanicalOperations,
    chamberHistory,
    maintenanceRecords,
    refetchMaintenance,
    aiStatus,
    refreshAiStatus,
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
