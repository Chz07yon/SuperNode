import test from "node:test";
import assert from "node:assert/strict";
import {
  computeChamberFill,
  computeReadingFlow,
  deriveSystemBanner,
  parseSettings,
} from "../src/lib/telemetry.ts";
import type {
  AiServiceStatus,
  ParsedSettings,
  ReadingWithFlowRow,
  SettingRow,
} from "../src/lib/types.ts";

function makeReading(
  overrides: Partial<ReadingWithFlowRow> = {}
): ReadingWithFlowRow {
  return {
    id: 1,
    node_id: "node-01",
    ultrasonic_cm: 20,
    flow_pulses: 20,
    flow_interval_ms: 2000,
    uptime_s: 100,
    wifi_rssi: -58,
    fw: "esp32-1.0.0",
    source: "hardware",
    created_at: new Date().toISOString(),
    pulses_per_sec: 10,
    flow_l_min: null,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ParsedSettings> = {}): ParsedSettings {
  return {
    flowPulsesPerLitre: null,
    chamberEmptyCm: null,
    chamberFullCm: null,
    chamberNearlyFullPct: null,
    staleTimeoutS: 15,
    blockageFlowDropPct: null,
    blockageMinAiConfidence: null,
    blockagePersistenceWindowS: null,
    servoDebrisPusher: null,
    servoBypassGate: null,
    ...overrides,
  };
}

const OFFLINE_AI: AiServiceStatus = {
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
  detail: "Offline",
};

test("flow conversion returns Uncalibrated with pulses/sec when calibration unset", () => {
  const reading = makeReading({ flow_pulses: 30, flow_interval_ms: 2000, pulses_per_sec: 15, flow_l_min: null });
  const flow = computeReadingFlow(reading, null);
  assert.equal(flow.state, "uncalibrated");
  assert.equal(flow.primaryText, "Uncalibrated");
  assert.equal(flow.secondaryText, "15.00 pulses/sec");
  assert.equal(flow.flowLMin, null);
});

test("flow conversion computes L/min when calibrated", () => {
  // 15 pulses/sec * 60 / 450 pulses/L = 2.00 L/min
  const reading = makeReading({ flow_pulses: 30, flow_interval_ms: 2000, pulses_per_sec: 15, flow_l_min: 2.0 });
  const flow = computeReadingFlow(reading, 450);
  assert.equal(flow.state, "live");
  assert.equal(flow.primaryText, "2.00 L/min");
  assert.equal(flow.flowLMin, 2.0);
});

test("zero flow displays as No flow, not a fault", () => {
  const reading = makeReading({ flow_pulses: 0, flow_interval_ms: 2000, pulses_per_sec: 0, flow_l_min: 0 });
  const flow = computeReadingFlow(reading, 450);
  assert.equal(flow.state, "no_flow");
  assert.equal(flow.primaryText, "No flow");
});

test("chamber percentage stays Uncalibrated until empty and full cm are set", () => {
  const uncal = computeChamberFill(20, makeSettings());
  assert.equal(uncal.calibrated, false);
  assert.equal(uncal.fillPct, null);
  assert.equal(uncal.statusLabel, "Uncalibrated");

  const calSettings = makeSettings({
    chamberEmptyCm: 30,
    chamberFullCm: 5,
    chamberNearlyFullPct: 80,
  });
  // Midpoint 17.5 cm in [30 -> 5] span = 50%
  const mid = computeChamberFill(17.5, calSettings);
  assert.equal(mid.calibrated, true);
  assert.equal(mid.fillPct, 50);
  assert.equal(mid.remainingCm, 12.5);
  assert.equal(mid.statusLabel, "Filling");

  // 9.0 cm -> (30 - 9) / 25 = 84% -> Nearly Full
  const near = computeChamberFill(9.0, calSettings);
  assert.equal(near.fillPct, 84);
  assert.equal(near.statusLabel, "Nearly Full");

  // 5.0 cm -> 100% -> Full
  const full = computeChamberFill(5.0, calSettings);
  assert.equal(full.fillPct, 100);
  assert.equal(full.statusLabel, "Full");
});

test("parseSettings keeps unset calibration null and defaults staleTimeoutS to 15", () => {
  const rows: SettingRow[] = [
    {
      id: "1",
      node_id: "node-01",
      key: "flow_pulses_per_litre",
      value: null,
      description: null,
      updated_at: new Date().toISOString(),
      source: "hardware",
      created_at: new Date().toISOString(),
    },
    {
      id: "2",
      node_id: "node-01",
      key: "stale_timeout_s",
      value: "15",
      description: null,
      updated_at: new Date().toISOString(),
      source: "hardware",
      created_at: new Date().toISOString(),
    },
  ];
  const parsed = parseSettings(rows);
  assert.equal(parsed.flowPulsesPerLitre, null);
  assert.equal(parsed.chamberEmptyCm, null);
  assert.equal(parsed.staleTimeoutS, 15);
});

test("deriveSystemBanner reports Critical when telemetry is stale", () => {
  const settings = makeSettings({ staleTimeoutS: 15 });
  const reading = makeReading();
  const chamber = computeChamberFill(20, settings);
  const flow = computeReadingFlow(reading, null);
  const banner = deriveSystemBanner({
    latestReading: reading,
    ageSeconds: 22,
    isStale: true,
    settings,
    chamber,
    flow,
    activeAlerts: [],
    aiStatus: OFFLINE_AI,
  });
  assert.equal(banner.level, "critical");
  assert.match(banner.reason, /STALE/);
});
