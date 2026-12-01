# Flow Sensor Removal Audit Checklist

Generated in **Step 1** (used as the verification checklist for **Step 7**).
Case-insensitive repository search terms: `flow`, `L/min`, `litre`, `volume`, `pulse`, `calibration`, `K-factor`, `flow_pulses`, `flow_interval`, `flow_pulses_per_litre`, `readings_with_flow`, `FLOW_DROP`, `"No flow"`, `"Uncalibrated"`, `"reduced flow"`, `"zero flow"`, `"water flow"`, `baseline`, `active-flow`, plus `POTENTIAL_BLOCKAGE` / `sensor_flow_stale` / `dry_drain`.

| File | Line(s) | What it is | Planned Action | Verified Removed / Kept (Step 7) |
| :--- | :--- | :--- | :--- | :--- |
| `README.md` | 10 | Mentions `readings_with_flow` view in repo layout | **Rewrite** | [ ] |
| `apps/web/src/app/alerts/page.tsx` | 4, 134, 136 | `Volume2` / `VolumeX` Lucide icons (audio chime toggle) | **Keep** (unrelated audio icon) | [ ] |
| `apps/web/src/app/alerts/page.tsx` | 302 | CSS `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/app/api/analytics/export/route.ts` | 7, 74, 86, 93–98, 105–110 | `"flow"` export tab, `flow_l_min_*` / `pulses_per_sec_*` CSV columns | **Delete** | [ ] |
| `apps/web/src/app/api/analytics/export/route.ts` | 237, 270 | `"potential_blockage"` / `POTENTIAL_BLOCKAGE` event/alert filters | **Delete / Rewrite** | [ ] |
| `apps/web/src/app/api/settings/route.ts` | 5, 10, 24–25, 31, 35, 45–46, 171 | Whitelisted flow settings (`flow_pulses_per_litre`, `blockage_flow_drop_pct`, `flow_active_min_l_min`, `flow_active_min_pulses_per_sec`) | **Delete** | [ ] |
| `apps/web/src/app/camera/page.tsx` | 287, 339, 366 | CSS `overflow-hidden` / `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/app/chamber/page.tsx` | 116–123, 190–260 | Ultrasonic chamber calibration (`chamber.calibrated`, `"Uncalibrated"`) | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/app/chamber/page.tsx` | 277 | CSS `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/app/history/page.tsx` | 27, 39, 52–57, 125, 194, 335–344, 564–610 | `"flow"` tab, default tab `"flow"`, `ReadingsBucketRow` flow fields, `flowChartData`, flow bucket table | **Delete / Rewrite** | [ ] |
| `apps/web/src/app/history/page.tsx` | 247, 409 | `"potential_blockage"` / `POTENTIAL_BLOCKAGE` filters | **Delete / Rewrite** | [ ] |
| `apps/web/src/app/history/page.tsx` | 577, 635, 690, 737, 788, 847, 898, 952, 990 | CSS `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/app/mechanical/page.tsx` | 709, 750, 805 | CSS `overflow-hidden` / `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/app/monitoring/page.tsx` | 29–30, 47–61, 78, 236–280, 307–309 | `flow`, `totalLitres`, `flowTrend`, "Flow Sensor & Volume" section, `Flow Rate` & `Total Volume` cards, `Flow Rate Trend` chart | **Delete / Rewrite** | [ ] |
| `apps/web/src/app/monitoring/page.tsx` | 118–170 | Ultrasonic chamber calibration (`"Uncalibrated"`, `Calibrate chamber distances`) | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/app/page.tsx` | 24, 48–62, 144–166, 361–363, 410–413 | `flow`, `flowTrendData`, `Flow Rate` KPI card, `Flow Trend` chart, `Channel Flow` / `Pulse Sensor` summary item | **Delete** | [ ] |
| `apps/web/src/app/page.tsx` | 174–202 | Ultrasonic chamber `"Uncalibrated"` checks | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/app/settings/page.tsx` | 11–14, 41–44, 65–74, 121, 126, 132–134 | `flow_pulses_per_litre`, `blockage_flow_drop_pct`, `flow_active_min_*` form fields & submit payload | **Delete** | [ ] |
| `apps/web/src/app/settings/page.tsx` | 173, 223, 230 | Generic "Calibration & Thresholds" headings (used for ultrasonic chamber bounds) | **Keep / Rewrite** | [ ] |
| `apps/web/src/components/camera/RoiEditorModal.tsx` | 171, 243, 249 | `Filter Zone ROI Calibration` labels & `overflow-hidden` | **Keep** (ROI calibration & CSS) | [ ] |
| `apps/web/src/components/layout/DashboardShell.tsx` | 94, 279 | CSS `overflow-hidden` / `overflow-y-auto` | **Keep** (unrelated CSS) | [ ] |
| `apps/web/src/components/ui/ChamberGraphic.tsx` | 17–128 | Ultrasonic chamber `calibrated` / `UNCALIBRATED` SVG overlay | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/components/ui/WasteAccumulationPanel.tsx` | 11–12, 22, 36–62, 91–94, 134–164 | `FLOW_DROP`, `POTENTIAL_BLOCKAGE`, `Current vs Previous Flow`, `Flow Change %`, `No flow`, `vs active baseline` | **Delete / Rewrite** | [ ] |
| `apps/web/src/components/ui/WasteAccumulationPanel.tsx` | 83–84 | Ultrasonic `chamber.calibrated ? ... : "Uncalibrated"` | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/hooks/useLatestReading.ts` | 4, 11–12, 34 | Queries `readings_with_flow` with `ReadingWithFlowRow` | **Rewrite** | [ ] |
| `apps/web/src/hooks/useNodeContext.tsx` | 13–17, 31, 50–51, 60–61, 128–131, 241–248, 284, 294, 318–319 | `computeReadingFlow`, `computeTotalLitres`, `flow`, `totalLitres`, `ReadingWithFlowRow` | **Delete / Rewrite** | [ ] |
| `apps/web/src/lib/telemetry.ts` | 5, 40, 45, 136–224, 268, 273, 283, 296, 310–315, 370, 381, 391–399 | Flow settings parsing, `FlowDisplay`, `computeReadingFlow`, `computeTotalLitres`, flow dropout/missing-config/banner strings | **Delete / Rewrite** | [ ] |
| `apps/web/src/lib/telemetry.ts` | 56–127 | Ultrasonic `ChamberComputation` (`calibrated`, `Uncalibrated`) | **Keep** (ultrasonic chamber calibration) | [ ] |
| `apps/web/src/lib/types.ts` | 13–14, 21–22, 30–33, 95–96, 100–104, 157, 162 | `FLOW_DROP`, `POTENTIAL_BLOCKAGE`, `flow_pulses`, `flow_interval_ms`, `ReadingWithFlowRow`, `DecisionEngineState` flow fields, `ParsedSettings` flow keys | **Delete / Rewrite** | [ ] |
| `apps/web/tests/telemetry.test.ts` | 5, 12–43, 68–90, 127, 146, 155, 162 | `computeReadingFlow`, `ReadingWithFlowRow`, flow unit tests (`Uncalibrated`, `L/min`, `No flow`) | **Delete / Rewrite** | [ ] |
| `apps/web/tests/telemetry.test.ts` | 93–106 | Ultrasonic chamber calibration tests | **Keep** | [ ] |
| `docs/model-training.md` | 41 | Mentions `dry drain (No flow)` as lighting/wetness example | **Rewrite** | [ ] |
| `docs/run.md` | 103–104 | Demo checklist item `flow_pulses_per_litre` | **Delete / Rewrite** | [ ] |
| `docs/supabase-contract.md` | 32–33, 40–43, 91, 104, 109, 147–148, 166–167, 277 | Documents `flow_pulses`, `flow_interval_ms`, `readings_with_flow`, `flow_drop` alert, flow settings, `device_ingest_reading` flow params, `analytics_readings_buckets` flow cols | **Rewrite** | [ ] |
| `docs/test-plan.md` | 9, 35–40, 56 | Unit test summary, `dry_drain`, `flow_pulses_per_litre`, `POTENTIAL_BLOCKAGE`, flow sensor hardware check | **Rewrite** | [ ] |
| `docs/wiring.md` | 8, 21, 36, 50, 62–65, 69–71 | Flow sensor `GPIO 19` wiring, power table row, `FLOW_INTERRUPT_MODE`, flow bench calibration | **Delete / Rewrite** | [ ] |
| `firmware/smart_drainage_esp32/config.example.h` | 38, 50, 77 | `PIN_FLOW_SENSOR`, `FLOW_INTERRUPT_MODE`, `LOCAL_BYPASS_FLOW_MIN_PULSES` | **Delete** | [ ] |
| `firmware/smart_drainage_esp32/smart_drainage_esp32.ino` | 5, 34–35, 61–63, 112, 118–121, 319–320, 589–594, 690–691, 721–744 | Flow ISR, pulse counter, `p_flow_pulses` / `p_flow_interval_ms` RPC fields, flow-based local bypass trigger | **Delete / Rewrite** (via `/firmware/patches` without touching originals) | [ ] |
| `firmware/smart_drainage_esp32/smart_drainage_esp32.ino` | 162 | `pulseIn(PIN_ULTRASONIC_ECHO, HIGH, ULTRASONIC_TIMEOUT_US)` | **Keep** (HC-SR04 ultrasonic echo timing) | [ ] |
| `scripts/simulate.py` | 13–19, 40–50, 168–249, 312, 343, 375–376 | `dry_drain` & `flow_drop_blockage` scenarios, `p_flow_pulses` / `p_flow_interval_ms` payloads, flow printouts | **Delete / Rewrite** | [ ] |
| `scripts/verify_phase1.mjs` | 7, 76–77, 99–118, 127–128 | Tests `p_flow_pulses` / `p_flow_interval_ms`, queries `readings_with_flow`, asserts `flow_pulses_per_litre` | **Rewrite** | [ ] |
| `services/ai/decision_engine.py` | 17–18, 30–33, 65–70, 90, 92, 109–110, 114–118, 151–153, 178–187, 244–270, 370–444, 452–602 | `FLOW_DROP`, `POTENTIAL_BLOCKAGE`, `ReadingSample` flow fields, `flow_dropout_streak`, `active_flow_baseline`, `_select_flow_metric`, `sensor_flow_stale`, `flow_drop` / `settled_dry_drain` logic, flow-based alerts & recommended actions | **Delete / Rewrite** | [ ] |
| `services/ai/engine_runner.py` | 104, 121–124, 411, 424, 438, 443–447, 516 | Queries `readings_with_flow`, reads flow fields, writes `flow_*` fields to `decision_engine_state` & logs | **Rewrite** | [ ] |
| `services/ai/tests/test_decision_engine.py` | 30–44, 70–292 | `pulses_per_sec` / `flow_l_min` helper, `test_dry_drain_zero_flow_must_not_alert`, flow-drop escalation, `sensor_flow_stale` test | **Delete / Rewrite** | [ ] |
| `supabase/migrations/001_schema.sql` | 2, 15–16, 189–233, 264, 339–374, 555, 560 | Original `readings` flow columns, `readings_with_flow` view, `device_ingest_reading` flow args, flow settings seeds | **Keep** (immutable migration; superseded by `004_remove_flow_sensor.sql`) | [ ] |
| `supabase/migrations/002_phase5_decision_engine.sql` | 41–42 | Original `flow_active_min_*` setting seeds | **Keep** (immutable migration; rows deleted in `004_remove_flow_sensor.sql`) | [ ] |
| `supabase/migrations/003_phase7_analytics.sql` | 6, 17–22, 42–47, 57 | Original `analytics_readings_buckets` returning flow stats from `readings_with_flow` | **Keep** (immutable migration; replaced in `004_remove_flow_sensor.sql`) | [ ] |
