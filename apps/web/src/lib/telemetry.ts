import type {
  AiServiceStatus,
  AlertRow,
  ParsedSettings,
  ReadingWithFlowRow,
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

  return {
    flowPulsesPerLitre: parsePositiveNumber(map.get("flow_pulses_per_litre")),
    chamberEmptyCm: parsePositiveNumber(map.get("chamber_empty_cm")),
    chamberFullCm: parseNonNegativeNumber(map.get("chamber_full_cm")),
    chamberNearlyFullPct: parsePositiveNumber(map.get("chamber_nearly_full_pct")),
    staleTimeoutS: staleRaw ?? 15,
    blockageFlowDropPct: parsePositiveNumber(map.get("blockage_flow_drop_pct")),
    blockageMinAiConfidence: parsePositiveNumber(map.get("blockage_min_ai_confidence")),
    blockagePersistenceWindowS: parsePositiveNumber(
      map.get("blockage_persistence_window_s")
    ),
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
  statusLabel: "Uncalibrated" | "Sensor Dropout" | "Normal" | "Filling" | "Nearly Full" | "Full";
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
  } else if (fillPct >= 25) {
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

export interface FlowDisplay {
  state: "no_data" | "dropout" | "no_flow" | "uncalibrated" | "live";
  primaryText: string;
  secondaryText: string;
  flowLMin: number | null;
  pulsesPerSec: number | null;
}

export function computeReadingFlow(
  reading: ReadingWithFlowRow | null,
  flowPulsesPerLitre: number | null
): FlowDisplay {
  if (!reading) {
    return {
      state: "no_data",
      primaryText: "No data",
      secondaryText: "Awaiting reading",
      flowLMin: null,
      pulsesPerSec: null,
    };
  }

  if (reading.flow_pulses === null || reading.flow_interval_ms === null || reading.flow_interval_ms <= 0) {
    return {
      state: "dropout",
      primaryText: "Sensor dropout",
      secondaryText: "Flow pulse data missing",
      flowLMin: null,
      pulsesPerSec: null,
    };
  }

  const pulsesPerSec =
    reading.pulses_per_sec !== null
      ? Number(reading.pulses_per_sec)
      : Number((reading.flow_pulses / (reading.flow_interval_ms / 1000)).toFixed(2));

  if (reading.flow_pulses === 0) {
    return {
      state: "no_flow",
      primaryText: "No flow",
      secondaryText:
        flowPulsesPerLitre !== null
          ? "0.00 L/min (0 pulses/sec — dry channel)"
          : "0.00 pulses/sec (dry channel)",
      flowLMin: 0,
      pulsesPerSec: 0,
    };
  }

  if (flowPulsesPerLitre === null) {
    return {
      state: "uncalibrated",
      primaryText: "Uncalibrated",
      secondaryText: `${pulsesPerSec.toFixed(2)} pulses/sec`,
      flowLMin: null,
      pulsesPerSec,
    };
  }

  const computedLMin =
    reading.flow_l_min !== null
      ? Number(reading.flow_l_min)
      : Number((((pulsesPerSec * 60) / flowPulsesPerLitre)).toFixed(2));

  return {
    state: "live",
    primaryText: `${computedLMin.toFixed(2)} L/min`,
    secondaryText: `${pulsesPerSec.toFixed(2)} pulses/sec`,
    flowLMin: computedLMin,
    pulsesPerSec,
  };
}

export function computeTotalLitres(
  readings: ReadingWithFlowRow[],
  flowPulsesPerLitre: number | null
): number | null {
  if (flowPulsesPerLitre === null || flowPulsesPerLitre <= 0) return null;
  let totalPulses = 0;
  let hasAny = false;
  for (const r of readings) {
    if (r.flow_pulses !== null && r.flow_pulses >= 0) {
      totalPulses += r.flow_pulses;
      hasAny = true;
    }
  }
  if (!hasAny) return 0;
  return Number((totalPulses / flowPulsesPerLitre).toFixed(2));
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
  latestReading: ReadingWithFlowRow | null;
  ageSeconds: number | null;
  isStale: boolean;
  settings: ParsedSettings;
  chamber: ChamberComputation;
  flow: FlowDisplay;
  activeAlerts: AlertRow[];
  aiStatus: AiServiceStatus;
}): SystemBannerState {
  const {
    latestReading,
    ageSeconds,
    isStale,
    settings,
    chamber,
    flow,
    activeAlerts,
    aiStatus,
  } = params;

  const criticalAlerts = activeAlerts.filter((a) => a.severity === "critical");
  if (criticalAlerts.length > 0) {
    const first = criticalAlerts[0];
    return {
      level: "critical",
      label: "Critical",
      reason: `${criticalAlerts.length} critical alert(s) active — ${first.title}: ${first.message}`,
      recommendedAction:
        "Inspect the Alerts page immediately, verify drain channel flow, and dispatch bypass/pusher actuation if safe.",
    };
  }

  if (!latestReading) {
    return {
      level: "attention",
      label: "Attention",
      reason: "No telemetry readings have been received for this node yet.",
      recommendedAction:
        "Power on the ESP32 controller or run the simulator (`npm run simulate`) to begin streaming readings.",
    };
  }

  if (isStale) {
    return {
      level: "critical",
      label: "Critical",
      reason: `Device OFFLINE — no reading received for ${ageSeconds ?? ">"}s (timeout is ${settings.staleTimeoutS}s). Telemetry is STALE.`,
      recommendedAction:
        "Check ESP32 power, Wi-Fi connectivity, and HTTPS RPC logs before relying on sensor readings.",
    };
  }

  if (chamber.statusLabel === "Full") {
    return {
      level: "critical",
      label: "Critical",
      reason: `Removable collection chamber is FULL (${chamber.fillPct}% capacity reached).`,
      recommendedAction:
        "Empty and clean the collection chamber, then record cleaning in History & Analytics.",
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
        "Review the active warning in Alerts and inspect the channel or collection chamber.",
    };
  }

  if (chamber.statusLabel === "Nearly Full") {
    return {
      level: "attention",
      label: "Attention",
      reason: `Collection chamber is nearly full (${chamber.fillPct}%, threshold ${settings.chamberNearlyFullPct}%).`,
      recommendedAction:
        "Schedule chamber emptying soon or inspect incoming debris load.",
    };
  }

  if (chamber.dropout || flow.state === "dropout") {
    const missing = [
      chamber.dropout ? "ultrasonic sensor" : null,
      flow.state === "dropout" ? "flow pulse sensor" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      level: "attention",
      label: "Attention",
      reason: `Sensor dropout reported on ${missing} while ESP32 heartbeat remains online.`,
      recommendedAction:
        "Inspect physical wiring and sensor power leads on the affected hardware channel.",
    };
  }

  const missingConfig: string[] = [];
  if (!chamber.calibrated) missingConfig.push("chamber empty/full distances");
  if (settings.flowPulsesPerLitre === null) missingConfig.push("flow pulses/litre");
  if (!settings.servoDebrisPusher || !settings.servoBypassGate) {
    missingConfig.push("servo assignments");
  }

  if (missingConfig.length > 0) {
    return {
      level: "attention",
      label: "Attention",
      reason: `Node is online, but calibration/mapping is incomplete (${missingConfig.join(", ")}).`,
      recommendedAction:
        "Open Devices & Settings to enter measured chamber bounds, flow pulse calibration, and servo mappings.",
    };
  }

  const aiNote = !aiStatus.cameraOnline
    ? " Camera is currently offline."
    : !aiStatus.modelConnected
    ? " AI model is not connected."
    : "";

  const flowNote =
    flow.state === "no_flow"
      ? "Channel reports No flow (dry drain — normal)."
      : `Flow at ${flow.primaryText}.`;

  return {
    level: "normal",
    label: "Normal",
    reason: `Telemetry is live (${ageSeconds ?? 0}s old). Chamber at ${chamber.fillPct}% (${chamber.statusLabel}). ${flowNote}${aiNote}`,
    recommendedAction:
      "No operator intervention required. Continue standard monitoring.",
  };
}
