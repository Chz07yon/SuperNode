import assert from "node:assert/strict";
import test from "node:test";
import {
  computeChamberFill,
  deriveSystemBanner,
  parseSettings,
} from "../src/lib/telemetry.ts";
import type {
  AiServiceStatus,
  ParsedSettings,
  ReadingRow,
} from "../src/lib/types.ts";

function makeReading(overrides: Partial<ReadingRow> = {}): ReadingRow {
  return {
    id: 1,
    node_id: "node-01",
    ultrasonic_cm: 20,
    reading_seq: 1,
    boot_id: "boot-a",
    cycle_id: null,
    device_uptime_ms: 120000,
    uptime_s: 120,
    wifi_rssi: -58,
    fw: "1.1.0",
    source: "hardware",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ParsedSettings> = {}): ParsedSettings {
  return {
    chamberEmptyCm: null,
    chamberFullCm: null,
    chamberNearlyFullPct: null,
    rearmDistanceCm: 7,
    detectDistanceCm: 5,
    staleTimeoutS: 30,
    janitorTtlSeconds: 60,
    retentionDays: null,
    collectMode: "OFF",
    highAccumulationConsecutiveCaptures: null,
    stuckWasteConsecutiveReadings: null,
    pushCyclesPerHourLimit: null,
    clearHysteresisCaptures: null,
    minObjectCount: null,
    minCoveragePct: null,
    minConfidence: null,
    servoDebrisPusher: null,
    servoBypassGate: null,
    ...overrides,
  };
}

function makeAiStatus(overrides: Partial<AiServiceStatus> = {}): AiServiceStatus {
  return {
    serviceReachable: true,
    bridgeOnline: true,
    mainEspOnline: true,
    cameraOnline: true,
    modelConnected: false,
    modelVersion: "none",
    collectMode: false,
    lastBeat: new Date().toISOString(),
    detail: "AI MODEL NOT CONNECTED",
    ...overrides,
  };
}

test("chamber percentage stays Uncalibrated until empty and full cm are set", () => {
  const uncal = computeChamberFill(15, makeSettings());
  assert.equal(uncal.calibrated, false);
  assert.equal(uncal.fillPct, null);
  assert.equal(uncal.statusLabel, "Uncalibrated");

  const cal = makeSettings({
    chamberEmptyCm: 30,
    chamberFullCm: 5,
    chamberNearlyFullPct: 80,
  });
  const mid = computeChamberFill(17.5, cal);
  assert.equal(mid.calibrated, true);
  assert.equal(mid.fillPct, 50);
  assert.equal(mid.statusLabel, "Filling");

  const nearlyFull = computeChamberFill(10, cal);
  assert.equal(nearlyFull.fillPct, 80);
  assert.equal(nearlyFull.statusLabel, "Nearly Full");

  const full = computeChamberFill(5, cal);
  assert.equal(full.fillPct, 100);
  assert.equal(full.statusLabel, "Full");
});

test("parseSettings applies safe defaults for rearm, detect, janitor, and collectMode", () => {
  const parsed = parseSettings([
    {
      id: "1",
      node_id: "node-01",
      key: "janitor_ttl_seconds",
      value: null,
      description: null,
      updated_at: "",
      source: "hardware",
      created_at: "",
    },
    {
      id: "2",
      node_id: "node-01",
      key: "rearm_distance_cm",
      value: "7",
      description: null,
      updated_at: "",
      source: "hardware",
      created_at: "",
    },
  ]);

  assert.equal(parsed.rearmDistanceCm, 7);
  assert.equal(parsed.detectDistanceCm, 5);
  assert.equal(parsed.janitorTtlSeconds, 60);
  assert.equal(parsed.collectMode, "OFF");
  assert.equal(parsed.staleTimeoutS, 30);
});

test("deriveSystemBanner reports BRIDGE OFFLINE, ESP32 OFFLINE, CAMERA OFFLINE, and no-model honestly", () => {
  const settings = makeSettings();
  const reading = makeReading();
  const chamber = computeChamberFill(20, settings);

  const bridgeDown = deriveSystemBanner({
    latestReading: reading,
    ageSeconds: 2,
    isStale: false,
    settings,
    chamber,
    activeAlerts: [],
    aiStatus: makeAiStatus({ bridgeOnline: false }),
    bridgeOnline: false,
    bridgeHeartbeat: null,
    engineState: null,
    latestCycle: null,
  });
  assert.equal(bridgeDown.level, "critical");
  assert.match(bridgeDown.reason, /BRIDGE OFFLINE/);

  const espDown = deriveSystemBanner({
    latestReading: reading,
    ageSeconds: 45,
    isStale: true,
    settings,
    chamber,
    activeAlerts: [],
    aiStatus: makeAiStatus(),
    bridgeOnline: true,
    bridgeHeartbeat: {
      node_id: "node-01",
      bridge_online: true,
      last_beat: new Date().toISOString(),
      main_esp_online: false,
      camera_online: true,
      model_connected: false,
      model_version: "none",
    },
    engineState: null,
    latestCycle: null,
  });
  assert.equal(espDown.level, "critical");
  assert.match(espDown.reason, /ESP32 OFFLINE/);

  const noModelLive = deriveSystemBanner({
    latestReading: reading,
    ageSeconds: 2,
    isStale: false,
    settings,
    chamber,
    activeAlerts: [],
    aiStatus: makeAiStatus({ modelConnected: false }),
    bridgeOnline: true,
    bridgeHeartbeat: {
      node_id: "node-01",
      bridge_online: true,
      last_beat: new Date().toISOString(),
      main_esp_online: true,
      camera_online: true,
      model_connected: false,
      model_version: "none",
    },
    engineState: null,
    latestCycle: null,
  });
  assert.equal(noModelLive.level, "attention");
  assert.match(noModelLive.reason, /AI MODEL NOT CONNECTED/);
});
