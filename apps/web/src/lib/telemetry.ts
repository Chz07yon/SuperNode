import type {
  AiServiceStatus,
  AlertRow,
  BridgeHeartbeat,
  CycleRow,
  DecisionEngineState,
  ParsedSettings,
  ReadingRow,
  ServoModel,
  SettingRow,
} from "./types";

function parsePositiveNumber(raw: string | null | undefined): number | null {
  if (!raw || raw.trim() === "") return null;
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function parseNonNegativeNumber(raw: string | null | undefined): number | null {
  if (!raw || raw.trim() === "") return null;
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function parseServo(raw: string | null | undefined): ServoModel | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === "MG996R" || trimmed === "SG90") return trimmed;
  return null;
}

export function parseSettings(rows: SettingRow[]): ParsedSettings {
  const map = new Map<string, string | null>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const staleRaw = parsePositiveNumber(map.get("stale_timeout_s"));
  const janitorRaw = parsePositiveNumber(map.get("janitor_ttl_seconds"));
  const rearmRaw = parsePositiveNumber(map.get("rearm_distance_cm"));
  const detectRaw = parsePositiveNumber(map.get("detect_distance_cm"));
  const rawCollect = (map.get("collect_mode") || "").trim().toUpperCase();

  return {
    chamberEmptyCm: parsePositiveNumber(map.get("chamber_empty_cm")),
    chamberFullCm: parseNonNegativeNumber(map.get("chamber_full_cm")),
    chamberNearlyFullPct: parsePositiveNumber(map.get("chamber_nearly_full_pct")),
    rearmDistanceCm: rearmRaw ?? 7,
    detectDistanceCm: detectRaw ?? 5,
    staleTimeoutS: staleRaw ?? 30,
    janitorTtlSeconds: janitorRaw ?? 60,
    retentionDays: parsePositiveNumber(map.get("retention_days")),
    collectMode: rawCollect === "ON" ? "ON" : "OFF",
    highAccumulationConsecutiveCaptures: parsePositiveNumber(
      map.get("high_accumulation_consecutive_captures")
    ),
    stuckWasteConsecutiveReadings: parsePositiveNumber(
      map.get("stuck_waste_consecutive_readings")
    ),
    pushCyclesPerHourLimit: parsePositiveNumber(
      map.get("push_cycles_per_hour_limit")
    ),
    clearHysteresisCaptures: parsePositiveNumber(
      map.get("clear_hysteresis_captures")
    ),
    minObjectCount: parsePositiveNumber(map.get("min_object_count")),
    minCoveragePct: parsePositiveNumber(map.get("min_coverage_pct")),
    minConfidence: parsePositiveNumber(map.get("min_confidence")),
    servoDebrisPusher: parseServo(map.get("servo_debris_pusher")),
    servoBypassGate: parseServo(map.get("servo_bypass_gate")),
  };
}

export interface ChamberComputation {
  calibrated: boolean;
  calibrationInvalid: boolean;
  dropout: boolean;
  fillPct: number | null;
  remainingCm: number | null;
  usableSpanCm: number | null;
  statusLabel:
    | "Uncalibrated"
    | "Sensor Dropout"
    | "Normal"
    | "Filling"
    | "Nearly Full"
    | "Full";
}

export function computeChamberFill(
  ultrasonicCm: number | null,
  settings: ParsedSettings
): ChamberComputation {
  const emptyCm = settings.chamberEmptyCm;
  const fullCm = settings.chamberFullCm;

  if (emptyCm === null || fullCm === null) {
    return {
      calibrated: false,
      calibrationInvalid: false,
      dropout: ultrasonicCm === null,
      fillPct: null,
      remainingCm: null,
      usableSpanCm: null,
      statusLabel: "Uncalibrated",
    };
  }

  const span = emptyCm - fullCm;
  if (span <= 0) {
    return {
      calibrated: false,
      calibrationInvalid: true,
      dropout: ultrasonicCm === null,
      fillPct: null,
      remainingCm: null,
      usableSpanCm: null,
      statusLabel: "Uncalibrated",
    };
  }

  if (ultrasonicCm === null) {
    return {
      calibrated: true,
      calibrationInvalid: false,
      dropout: true,
      fillPct: null,
      remainingCm: null,
      usableSpanCm: Number(span.toFixed(1)),
      statusLabel: "Sensor Dropout",
    };
  }

  const rawPct = ((emptyCm - ultrasonicCm) / span) * 100;
  const fillPct = Math.max(0, Math.min(100, Number(rawPct.toFixed(1))));
  const remainingCm = Math.max(0, Number((ultrasonicCm - fullCm).toFixed(1)));

  let statusLabel: ChamberComputation["statusLabel"] = "Normal";
  if (fillPct >= 95 || ultrasonicCm <= fullCm) {
    statusLabel = "Full";
  } else if (
    settings.chamberNearlyFullPct !== null &&
    fillPct >= settings.chamberNearlyFullPct
  ) {
    statusLabel = "Nearly Full";
  } else if (fillPct >= 40) {
    statusLabel = "Filling";
  }

  return {
    calibrated: true,
    calibrationInvalid: false,
    dropout: false,
    fillPct,
    remainingCm,
    usableSpanCm: Number(span.toFixed(1)),
    statusLabel,
  };
}

export function formatUptime(uptimeS: number | null | undefined): string {
  if (uptimeS === null || uptimeS === undefined || !Number.isFinite(uptimeS)) {
    return "—";
  }
  const s = Math.max(0, Math.floor(uptimeS));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatRssiQuality(rssi: number | null | undefined): string {
  if (rssi === null || rssi === undefined) return "Unavailable";
  if (rssi >= -55) return `${rssi} dBm (Strong)`;
  if (rssi >= -70) return `${rssi} dBm (Fair)`;
  if (rssi >= -82) return `${rssi} dBm (Weak)`;
  return `${rssi} dBm (Poor)`;
}

export function formatAge(ageSeconds: number | null): string {
  if (ageSeconds === null) return "Never";
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  const m = Math.floor(ageSeconds / 60);
  const s = ageSeconds % 60;
  if (m < 60) return `${m}m ${s}s ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
}

export interface SystemBannerState {
  level: "normal" | "attention" | "critical";
  label: "Normal" | "Attention" | "Critical";
  reason: string;
  recommendedAction: string;
}

export function deriveSystemBanner(params: {
  latestReading: ReadingRow | null;
  ageSeconds: number | null;
  isStale: boolean;
  settings: ParsedSettings;
  chamber: ChamberComputation;
  activeAlerts: AlertRow[];
  aiStatus: AiServiceStatus;
  bridgeOnline: boolean;
  bridgeHeartbeat: BridgeHeartbeat | null;
  engineState: DecisionEngineState | null;
  latestCycle: CycleRow | null;
}): SystemBannerState {
  const {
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
    latestCycle,
  } = params;

  const criticalAlerts = activeAlerts.filter((a) => a.severity === "critical");
  if (criticalAlerts.length > 0) {
    const first = criticalAlerts[0];
    return {
      level: "critical",
      label: "Critical",
      reason: `${criticalAlerts.length} critical alert(s) active — ${first.title}: ${first.message}`,
      recommendedAction:
        engineState?.recommended_action ||
        "Inspect filters, check pusher, and empty chamber if full.",
    };
  }

  if (!bridgeOnline) {
    return {
      level: "critical",
      label: "Critical",
      reason: "BRIDGE OFFLINE — no recent bridge heartbeat received. ESP32s fall back to local ultrasonic cleaning.",
      recommendedAction:
        "Start the laptop bridge service (`npm run dev:all`) on the hotspot and check camera connection.",
    };
  }

  if (!latestReading) {
    return {
      level: "attention",
      label: "Attention",
      reason: "No ultrasonic readings have been received for this node yet.",
      recommendedAction:
        "Check ESP32 power/Wi-Fi or run `npm run simulate` to emit test readings.",
    };
  }

  if (isStale) {
    return {
      level: "critical",
      label: "Critical",
      reason: `ESP32 OFFLINE — no reading received for ${ageSeconds ?? ">"}s (timeout ${settings.staleTimeoutS}s). Telemetry is STALE.`,
      recommendedAction:
        "Check pusher/ESP32 power and Wi-Fi hotspot connectivity, then check camera connection.",
    };
  }

  const cameraOnline = bridgeHeartbeat ? bridgeHeartbeat.camera_online : aiStatus.cameraOnline;
  if (!cameraOnline) {
    return {
      level: "attention",
      label: "Attention",
      reason: "CAMERA OFFLINE — bridge cannot reach ESP32-CAM; cycles will fall back to ultrasonic-only push.",
      recommendedAction: "Check camera power and hotspot IP.",
    };
  }

  if (chamber.calibrated && chamber.statusLabel === "Full") {
    return {
      level: "critical",
      label: "Critical",
      reason: `Collection chamber is FULL (${chamber.fillPct}%).`,
      recommendedAction: "Empty chamber immediately and inspect filters.",
    };
  }

  const warningAlerts = activeAlerts.filter((a) => a.severity === "warning");
  if (warningAlerts.length > 0) {
    const first = warningAlerts[0];
    return {
      level: "attention",
      label: "Attention",
      reason: `${warningAlerts.length} warning alert(s) active — ${first.title}: ${first.message}`,
      recommendedAction:
        engineState?.recommended_action || "Inspect filters and check camera/pusher status.",
    };
  }

  if (chamber.calibrated && chamber.statusLabel === "Nearly Full") {
    return {
      level: "attention",
      label: "Attention",
      reason: `Collection chamber is nearly full (${chamber.fillPct}%, threshold ${settings.chamberNearlyFullPct}%).`,
      recommendedAction: "Empty chamber soon and inspect filters.",
    };
  }

  if (chamber.dropout) {
    return {
      level: "attention",
      label: "Attention",
      reason: "Ultrasonic sensor reading is NULL (Sensor Dropout) while ESP32 heartbeat is online.",
      recommendedAction: "Check ultrasonic wiring and inspect filters.",
    };
  }

  const modelConnected = bridgeHeartbeat
    ? bridgeHeartbeat.model_connected
    : aiStatus.modelConnected;
  const distText =
    latestReading.ultrasonic_cm !== null
      ? `${Number(latestReading.ultrasonic_cm).toFixed(1)} cm`
      : "—";
  const chamberNote = chamber.calibrated
    ? ` Chamber ${chamber.fillPct}% (${chamber.statusLabel}).`
    : "";
  const cycleNote = latestCycle
    ? ` Last cycle ${latestCycle.cycle_id}: ${latestCycle.outcome}.`
    : "";
  const aiNote = !modelConnected
    ? " AI MODEL NOT CONNECTED (ultrasonic-only PUSH active)."
    : engineState?.ai_summary
    ? ` Camera: ${engineState.ai_summary}.`
    : "";

  return {
    level: modelConnected ? "normal" : "attention",
    label: modelConnected ? "Normal" : "Attention",
    reason: `Bridge & ESP32 live (${ageSeconds ?? 0}s old). Ultrasonic distance ${distText}.${chamberNote}${cycleNote}${aiNote}`,
    recommendedAction:
      engineState?.recommended_action ||
      "Inspect filters on routine schedule.",
  };
}
