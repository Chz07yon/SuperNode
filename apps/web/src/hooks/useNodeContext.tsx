"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { isSupabaseConfigured } from "@/lib/supabase/browser";
import {
  computeChamberFill,
  computeReadingFlow,
  computeTotalLitres,
  deriveSystemBanner,
  parseSettings,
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

// 2-3 clean fallback sample rows shown when Supabase is not connected or empty
function buildFallbackData(nowMs: number, nodeId: string) {
  const iso = (offsetMs: number) => new Date(nowMs - offsetMs).toISOString();

  const readings: ReadingWithFlowRow[] = [
    {
      id: 101,
      node_id: nodeId,
      ultrasonic_cm: 20.4,
      flow_pulses: null,
      flow_interval_ms: null,
      uptime_s: 4320,
      wifi_rssi: -56,
      fw: "esp32-1.0.0",
      source: "simulated",
      created_at: iso(120000),
      pulses_per_sec: null,
      flow_l_min: null,
    },
    {
      id: 102,
      node_id: nodeId,
      ultrasonic_cm: 19.6,
      flow_pulses: null,
      flow_interval_ms: null,
      uptime_s: 4380,
      wifi_rssi: -55,
      fw: "esp32-1.0.0",
      source: "simulated",
      created_at: iso(60000),
      pulses_per_sec: null,
      flow_l_min: null,
    },
    {
      id: 103,
      node_id: nodeId,
      ultrasonic_cm: 18.8,
      flow_pulses: null,
      flow_interval_ms: null,
      uptime_s: 4440,
      wifi_rssi: -54,
      fw: "esp32-1.0.0",
      source: "simulated",
      created_at: iso(3000),
      pulses_per_sec: null,
      flow_l_min: null,
    },
  ];

  const settingsRows: SettingRow[] = [
    {
      id: "s-1",
      node_id: nodeId,
      key: "chamber_empty_cm",
      value: "30",
      description: "Ultrasonic distance when empty (cm)",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: "s-2",
      node_id: nodeId,
      key: "chamber_full_cm",
      value: "5",
      description: "Ultrasonic distance when full (cm)",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: "s-3",
      node_id: nodeId,
      key: "chamber_nearly_full_pct",
      value: "80",
      description: "Nearly full warning threshold (%)",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: "s-4",
      node_id: nodeId,
      key: "stale_timeout_s",
      value: "15",
      description: "Telemetry stale timeout (seconds)",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: "s-5",
      node_id: nodeId,
      key: "servo_debris_pusher",
      value: "MG996R",
      description: "Servo driving debris pusher",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: "s-6",
      node_id: nodeId,
      key: "servo_bypass_gate",
      value: "SG90",
      description: "Servo driving bypass gate",
      updated_at: iso(60000),
      source: "simulated",
      created_at: iso(3600000),
    },
  ];

  const alerts: AlertRow[] = [
    {
      id: "a-demo-1",
      node_id: nodeId,
      alert_type: "waste_detected",
      severity: "info",
      title: "Light Debris Observed",
      message: "Minor debris detected near primary screen; chamber within safe capacity.",
      status: "active",
      acknowledged_by: null,
      acknowledged_at: null,
      resolved_by: null,
      resolved_at: null,
      metadata: {},
      source: "simulated",
      created_at: iso(180000),
      updated_at: iso(180000),
    },
    {
      id: "a-demo-2",
      node_id: nodeId,
      alert_type: "chamber_nearly_full",
      severity: "warning",
      title: "Scheduled Filter Check",
      message: "Routine visual inspection due after next sweep cycle.",
      status: "acknowledged",
      acknowledged_by: "operator",
      acknowledged_at: iso(90000),
      resolved_by: null,
      resolved_at: null,
      metadata: {},
      source: "simulated",
      created_at: iso(420000),
      updated_at: iso(90000),
    },
  ];

  const events: EventRow[] = [
    {
      id: 201,
      node_id: nodeId,
      event_type: "command_ack",
      severity: "info",
      message: "Command push_cycle (MG996R) done: ok: completed within safe limits",
      payload: {},
      source: "simulated",
      created_at: iso(300000),
    },
    {
      id: 202,
      node_id: nodeId,
      event_type: "chamber_snapshot",
      severity: "info",
      message: "Collection chamber level measured at 44.8%",
      payload: {},
      source: "simulated",
      created_at: iso(60000),
    },
  ];

  const commands: CommandRow[] = [
    {
      id: "c-demo-1",
      node_id: nodeId,
      action: "push_cycle",
      servo: "MG996R",
      status: "done",
      result: "ok: push_cycle completed",
      requested_by: "operator",
      sent_at: iso(305000),
      completed_at: iso(300000),
      source: "simulated",
      created_at: iso(306000),
    },
    {
      id: "c-demo-2",
      node_id: nodeId,
      action: "bypass_close",
      servo: "SG90",
      status: "done",
      result: "ok: bypass_close completed",
      requested_by: "operator",
      sent_at: iso(605000),
      completed_at: iso(600000),
      source: "simulated",
      created_at: iso(606000),
    },
  ];

  const mechanicalOperations: MechanicalOperationRow[] = [
    {
      id: 301,
      node_id: nodeId,
      command_id: "c-demo-1",
      action: "push_cycle",
      servo: "MG996R",
      status: "done",
      duration_ms: 1120,
      result: "ok: push_cycle completed",
      source: "simulated",
      created_at: iso(300000),
    },
    {
      id: 302,
      node_id: nodeId,
      command_id: "c-demo-2",
      action: "bypass_close",
      servo: "SG90",
      status: "done",
      duration_ms: 680,
      result: "ok: bypass_close completed",
      source: "simulated",
      created_at: iso(600000),
    },
  ];

  const chamberHistory: ChamberHistoryRow[] = [
    {
      id: 401,
      node_id: nodeId,
      ultrasonic_cm: 29.5,
      fill_pct: 2.0,
      event_type: "cleaned",
      notes: "Collection chamber emptied and seated",
      source: "simulated",
      created_at: iso(3600000),
    },
    {
      id: 402,
      node_id: nodeId,
      ultrasonic_cm: 18.8,
      fill_pct: 44.8,
      event_type: "snapshot",
      notes: "Routine ultrasonic sample",
      source: "simulated",
      created_at: iso(60000),
    },
  ];

  const maintenanceRecords: MaintenanceRecordRow[] = [
    {
      id: 501,
      node_id: nodeId,
      action: "primary_filter_cleaned",
      performed_by: "operator",
      notes: "Cleared primary mesh screen",
      source: "simulated",
      created_at: iso(5400000),
    },
    {
      id: 502,
      node_id: nodeId,
      action: "chamber_emptied",
      performed_by: "operator",
      notes: "Emptied removable collection chamber",
      source: "simulated",
      created_at: iso(3600000),
    },
  ];

  const engineState: DecisionEngineState = {
    last_beat: iso(2000),
    blockage_state: "NORMAL",
    waste_detected: false,
    flow_drop: false,
    potential_blockage: false,
    confirmed_overloading: false,
    telemetry_stale: false,
    ai_stale: false,
    current_flow: null,
    previous_flow: null,
    baseline_flow: null,
    flow_change_pct: null,
    flow_unit: "",
    chamber_fill_pct: 44.8,
    ai_summary: "NORMAL (0 obj, 0.0% cov)",
    recommended_action:
      "Chamber level nominal (44.8%). Continue ultrasonic and camera monitoring.",
    source: "simulated",
  };

  return {
    readings,
    settingsRows,
    alerts,
    events,
    commands,
    mechanicalOperations,
    chamberHistory,
    maintenanceRecords,
    engineState,
  };
}

export function NodeProvider({ children }: { children: React.ReactNode }) {
  const [nodeId, setNodeId] = useState("node-01");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [aiStatus, setAiStatus] = useState<AiServiceStatus>(DEFAULT_AI_STATUS);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const supabaseConfigured = isSupabaseConfigured();

  const {
    rows: rawSettingsRows,
    parsed: rawParsedSettings,
    refetch: refetchSettings,
  } = useSettings(nodeId);

  const {
    latest: rawLatestReading,
    recentReadings: rawRecentReadings,
    ageSeconds: rawAgeSeconds,
    isStale: rawIsStale,
    isOnline: rawIsOnline,
    loading: readingsLoading,
    error: readingsError,
    connectionState,
    refetch: refetchReadings,
  } = useLatestReading(nodeId, rawParsedSettings.staleTimeoutS, sourceFilter, 200);

  const { data: rawAlerts, refetch: refetchAlerts } = useRealtimeTable<AlertRow>(
    "alerts",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 100,
    }
  );

  const { data: rawEvents } = useRealtimeTable<EventRow>("events", {
    nodeId,
    sourceFilter,
    orderBy: "created_at",
    ascending: false,
    limit: 100,
  });

  const { data: rawCommands, refetch: refetchCommands } =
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

  const { data: rawMechanicalOperations } =
    useRealtimeTable<MechanicalOperationRow>("mechanical_operations", {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 50,
    });

  const { data: rawChamberHistory } = useRealtimeTable<ChamberHistoryRow>(
    "chamber_history",
    {
      nodeId,
      sourceFilter,
      orderBy: "created_at",
      ascending: false,
      limit: 100,
    }
  );

  const { data: rawMaintenanceRecords, refetch: refetchMaintenance } =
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

  const fallback = useMemo(() => buildFallbackData(nowMs, nodeId), [nowMs, nodeId]);

  const useFallbackReadings = !supabaseConfigured || (!readingsLoading && !rawLatestReading);

  const settingsRows =
    rawSettingsRows.length > 0 ? rawSettingsRows : fallback.settingsRows;
  const settings = useMemo(() => parseSettings(settingsRows), [settingsRows]);

  const recentReadings =
    rawRecentReadings.length > 0 ? rawRecentReadings : fallback.readings;
  const latestReading =
    rawLatestReading || recentReadings[recentReadings.length - 1] || null;

  const ageSeconds = useFallbackReadings ? 3 : rawAgeSeconds;
  const isStale = useFallbackReadings ? false : rawIsStale;
  const isOnline = useFallbackReadings ? true : rawIsOnline;

  const alerts = rawAlerts.length > 0 ? rawAlerts : fallback.alerts;
  const events = rawEvents.length > 0 ? rawEvents : fallback.events;
  const commands = rawCommands.length > 0 ? rawCommands : fallback.commands;
  const mechanicalOperations =
    rawMechanicalOperations.length > 0
      ? rawMechanicalOperations
      : fallback.mechanicalOperations;
  const chamberHistory =
    rawChamberHistory.length > 0 ? rawChamberHistory : fallback.chamberHistory;
  const maintenanceRecords =
    rawMaintenanceRecords.length > 0
      ? rawMaintenanceRecords
      : fallback.maintenanceRecords;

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
    if (row?.value) {
      try {
        return JSON.parse(row.value) as DecisionEngineState;
      } catch {
        return fallback.engineState;
      }
    }
    return fallback.engineState;
  }, [settingsRows, fallback.engineState]);

  const engineAgeSeconds = useMemo(() => {
    if (!supabaseConfigured) return 2;
    if (!engineState?.last_beat) return null;
    const ts = Date.parse(engineState.last_beat);
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  }, [supabaseConfigured, engineState?.last_beat, nowMs]);

  const engineOnline =
    !supabaseConfigured ||
    (engineAgeSeconds !== null && engineAgeSeconds <= 20);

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
