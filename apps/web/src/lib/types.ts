export type DataSource = "hardware" | "simulated";
export type SourceFilter = "all" | DataSource;

export type CommandAction = "push_cycle" | "bypass_open" | "bypass_close";
export type ServoModel = "MG996R" | "SG90";
export type CommandStatus = "pending" | "sent" | "done" | "failed" | "expired";
export type AlertStatus = "active" | "acknowledged" | "resolved";
export type AlertSeverity = "info" | "warning" | "critical";
export type EventSeverity = "info" | "warning" | "critical";
export type BlockageState =
  | "NORMAL"
  | "WASTE_DETECTED"
  | "FLOW_DROP"
  | "POTENTIAL_BLOCKAGE"
  | "CONFIRMED_OVERLOADING";

export interface ReadingRow {
  id: number;
  node_id: string;
  ultrasonic_cm: number | null;
  flow_pulses: number | null;
  flow_interval_ms: number | null;
  uptime_s: number;
  wifi_rssi: number | null;
  fw: string | null;
  source: DataSource;
  created_at: string;
}

export interface ReadingWithFlowRow extends ReadingRow {
  pulses_per_sec: number | null;
  flow_l_min: number | null;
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
  label: string;
  confidence: number;
  bbox: unknown;
  blockage_score: number | null;
  snapshot_path: string | null;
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
  flow_drop: boolean;
  potential_blockage: boolean;
  confirmed_overloading: boolean;
  telemetry_stale: boolean;
  ai_stale: boolean;
  current_flow: number | null;
  previous_flow: number | null;
  baseline_flow: number | null;
  flow_change_pct: number | null;
  flow_unit: string;
  chamber_fill_pct: number | null;
  ai_summary: string;
  recommended_action: string;
  source: DataSource;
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
  flowPulsesPerLitre: number | null;
  chamberEmptyCm: number | null;
  chamberFullCm: number | null;
  chamberNearlyFullPct: number | null;
  staleTimeoutS: number;
  blockageFlowDropPct: number | null;
  blockageMinAiConfidence: number | null;
  blockagePersistenceWindowS: number | null;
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

export interface GeminiVisionVerdict {
  enabled: boolean;
  model: string;
  analyzing: boolean;
  last_analyzed_at: string | null;
  condition: "normal_flow" | "debris_present" | "mesh_blocked" | null;
  water_flowing: boolean | null;
  garbage_present: boolean | null;
  estimated_blockage_pct: number | null;
  confidence: number | null;
  detected_items: string[];
  reason: string | null;
  recommended_action: string | null;
  error: string | null;
}

export interface AiServiceStatus {
  serviceReachable: boolean;
  cameraOnline: boolean;
  modelConnected: boolean;
  streamUrl: string | null;
  fps: number;
  accumulationLevel: AccumulationLevel;
  overallCoveragePct: number;
  primaryZoneCoveragePct: number | null;
  secondaryZoneCoveragePct: number | null;
  objectCount: number;
  counts: Record<string, number>;
  liveBoxes?: Array<{ category: string; confidence: number }>;
  gemini?: GeminiVisionVerdict | null;
  lastFrameAt: string | null;
  detail: string;
}
