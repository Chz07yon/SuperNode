export type DataSource = "hardware" | "simulated";
export type SourceFilter = "all" | DataSource;

export type CommandAction = "push_cycle" | "bypass_open" | "bypass_close";
export type ServoModel = "MG996R" | "SG90";
export type CommandStatus = "pending" | "sent" | "done" | "failed" | "expired";
export type AlertStatus = "active" | "acknowledged" | "resolved";
export type AlertSeverity = "info" | "warning" | "critical";
export type EventSeverity = "info" | "warning" | "critical";
export type CycleOutcome = "push" | "skip" | "fallback" | "forced_after_skips";
export type AiVerdict = "PUSH" | "SKIP";

export type BlockageState =
  | "NORMAL"
  | "WASTE_DETECTED"
  | "HIGH_ACCUMULATION"
  | "CONFIRMED_OVERLOADING";

export interface ReadingRow {
  id: number;
  node_id: string;
  ultrasonic_cm: number | null;
  reading_seq: number | null;
  boot_id: string | null;
  cycle_id: string | null;
  device_uptime_ms: number | null;
  uptime_s: number;
  wifi_rssi: number | null;
  fw: string | null;
  source: DataSource;
  created_at: string;
}

export interface CycleRow {
  id: number;
  node_id: string;
  cycle_id: string;
  boot_id: string | null;
  outcome: CycleOutcome;
  skip_count: number;
  started_at: string | null;
  finished_at: string | null;
  source: DataSource;
  created_at: string;
  updated_at?: string;
}

export interface CommandRow {
  id: string;
  node_id: string;
  action: CommandAction;
  servo: ServoModel;
  status: CommandStatus;
  result: string | null;
  requested_by: string;
  sent_at: string | null;
  completed_at: string | null;
  source: DataSource;
  created_at: string;
}

export interface AiDetectionRow {
  id: number;
  node_id: string;
  cycle_id: string | null;
  frame_version: number | null;
  image_purged_at: string | null;
  model_version: string;
  verdict: AiVerdict | null;
  verdict_reason: string | null;
  latency_ms: number | null;
  label: string;
  confidence: number;
  bbox: unknown;
  blockage_score: number | null;
  metadata: Record<string, unknown>;
  source: DataSource;
  created_at: string;
}

export interface EventRow {
  id: number;
  node_id: string;
  event_type: string;
  severity: EventSeverity;
  message: string;
  payload: Record<string, unknown>;
  source: DataSource;
  created_at: string;
}

export interface AlertRow {
  id: string;
  node_id: string;
  alert_type: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  status: AlertStatus;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  metadata: Record<string, unknown>;
  source: DataSource;
  created_at: string;
  updated_at?: string;
}

export interface DecisionEngineState {
  last_beat: string;
  blockage_state: BlockageState;
  waste_detected: boolean;
  high_accumulation: boolean;
  stuck_waste: boolean;
  confirmed_overloading: boolean;
  telemetry_stale: boolean;
  ai_stale: boolean;
  model_connected: boolean;
  chamber_fill_pct: number | null;
  pushes_last_hour: number;
  ai_summary: string;
  recommended_action: string;
  source: DataSource;
}

export interface BridgeHeartbeat {
  node_id: string;
  bridge_online: boolean;
  last_beat: string;
  main_esp_online: boolean;
  main_esp_last_ok_at?: string | null;
  main_esp_error?: string | null;
  camera_online: boolean;
  camera_last_ok_at?: string | null;
  camera_error?: string | null;
  model_connected: boolean;
  model_version: string;
  collect_mode?: boolean;
  last_cycle?: Record<string, unknown> | null;
}

export interface SettingRow {
  id: string;
  node_id: string;
  key: string;
  value: string | null;
  description: string | null;
  updated_at: string;
  source: DataSource;
  created_at: string;
}

export interface MechanicalOperationRow {
  id: number;
  node_id: string;
  command_id: string | null;
  action: CommandAction;
  servo: ServoModel;
  status: "done" | "failed" | "expired";
  duration_ms: number | null;
  result: string | null;
  source: DataSource;
  created_at: string;
}

export interface ChamberHistoryRow {
  id: number;
  node_id: string;
  ultrasonic_cm: number | null;
  fill_pct: number | null;
  event_type: string;
  notes: string | null;
  source: DataSource;
  created_at: string;
}

export interface MaintenanceRecordRow {
  id: number;
  node_id: string;
  action: string;
  performed_by: string;
  notes: string | null;
  source: DataSource;
  created_at: string;
}

export interface ParsedSettings {
  chamberEmptyCm: number | null;
  chamberFullCm: number | null;
  chamberNearlyFullPct: number | null;
  rearmDistanceCm: number;
  detectDistanceCm: number;
  staleTimeoutS: number;
  janitorTtlSeconds: number;
  retentionDays: number | null;
  collectMode: string;
  highAccumulationConsecutiveCaptures: number | null;
  stuckWasteConsecutiveReadings: number | null;
  pushCyclesPerHourLimit: number | null;
  clearHysteresisCaptures: number | null;
  minObjectCount: number | null;
  minCoveragePct: number | null;
  minConfidence: number | null;
  servoDebrisPusher: ServoModel | null;
  servoBypassGate: ServoModel | null;
}

export type AccumulationLevel = "NORMAL" | "MODERATE" | "HIGH" | "OVERLOADING";

export interface NormalizedRoi {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AiServiceStatus {
  serviceReachable: boolean;
  bridgeOnline: boolean;
  mainEspOnline: boolean;
  cameraOnline: boolean;
  modelConnected: boolean;
  modelVersion: string;
  collectMode: boolean;
  lastBeat: string | null;
  detail: string;
}
