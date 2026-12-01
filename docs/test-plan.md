# End-to-End Test Plan (Simulator First, Then Real Hardware)

Execute **Part 1** completely before connecting physical sensors or servos, then repeat **Part 2** with the ESP32 and camera.

---

## Part 0 — Automated Unit & Security Verification

1. Run unit tests (flow conversion, chamber %, accumulation classification, rolling-window smoothing, decision-engine state machine, dry-drain non-alerting):
   ```powershell
   npm test
   ```
   Expected: all Python tests and `apps/web` TypeScript tests pass.
2. Run live database RLS & RPC security verification:
   ```powershell
   npm run verify:phase1
   ```
   Expected:
   - `device_ingest_reading` succeeds with valid `DEVICE_TOKEN` and delivers via Realtime.
   - Wrong `DEVICE_TOKEN` is rejected on all 3 device RPCs.
   - Publishable/anon key `INSERT` / `UPDATE` / `DELETE` is rejected by RLS.
   - `device_tokens` is inaccessible to publishable key.

---

## Part 1 — Simulator End-to-End Checklist (No Hardware Required)

Start the dashboard and standalone decision engine (or `npm run dev:all`):
```powershell
npm run dev:all
```

| # | Check | Command / Action | Expected Result |
| --- | --- | --- | --- |
| 1 | Uncalibrated telemetry | Run `npm run simulate -- --scenario normal` | Readings stream live with **`DEMO`** badge. Flow shows **`Uncalibrated`** + `pulses/sec`. Chamber shows **`Uncalibrated`**. |
| 2 | Dry drain (0 flow) | Run `npm run simulate -- --scenario dry_drain --count 8` | Flow shows **`No flow`**. Blockage state stays **`NORMAL`**. Zero alerts created. |
| 3 | Calibration & Settings write | Open **Devices & Settings**, set `chamber_empty_cm=32`, `chamber_full_cm=6`, `chamber_nearly_full_pct=80`, `flow_pulses_per_litre=450`, `servo_debris_pusher=MG996R`, `servo_bypass_gate=SG90`, save. | Saves via `POST /api/settings`. Flow updates to `L/min`, Chamber % computes immediately. |
| 4 | Rising waste & Chamber page | Run `npm run simulate -- --scenario rising_waste` | **Collection Chamber** (`/chamber`) fill bar animates upward; `Nearly Full` / `Full` warnings trigger; **Chamber Emptied** confirmation logs `chamber_history` and resets warnings. |
| 5 | Blockage escalation + deduplication | Run `npm run simulate -- --scenario escalation_cycle --interval 2 --with-ai` | States escalate `NORMAL → WASTE_DETECTED → POTENTIAL_BLOCKAGE → CONFIRMED_OVERLOADING`, creating **one** deduplicated alert, then clearing with hysteresis. |
| 6 | Sensor dropout | Run `npm run simulate -- --scenario sensor_dropout` | Missing ultrasonic/flow values display `Sensor Dropout` (never fake `0`); `sensor_*_stale` warning opens after consecutive dropouts. |
| 7 | Stale / Offline & Control Lock | Stop simulator and wait > `stale_timeout_s` (15 s). | Metrics turn **`STALE`**, node turns **`OFFLINE`**, **Mechanical & Filters** manual buttons disable with explanation, and `POST /api/commands` returns `HTTP 409`. |
| 8 | Manual command + PIN + Ack | Run `npm run simulate -- --scenario normal --consume-commands`. On `/mechanical`, click **Run Push Cycle**, confirm + enter `OPERATOR_PIN`. | Live tracker moves `pending → sent → done`, and `mechanical_operations` records the run. |
| 9 | Command expiry | Run `npm run simulate -- --scenario normal` (without `--consume-commands`), send a command, wait `command_expiry_s` (30 s). | Status transitions `pending → expired` and logs in `mechanical_operations`. |
| 10 | Degraded engine / camera | Stop `services/ai` (`engine`). | Dashboard shows **`CAMERA OFFLINE`**, **`AI MODEL NOT CONNECTED`**, and **`Detection engine offline`** — never a blank page. |
| 11 | History & CSV export | Open `/history`, test `1H` / `24H` / `7D`, toggle **Hide simulated**, click **Export Tab CSV** and **Incident Report CSV**. | Charts load cleanly; CSVs open in Microsoft Excel with `source` column intact. |

---

## Part 2 — Real Hardware End-to-End Checklist

Stop the simulator (`Ctrl+C`) and verify `Source: Hardware Only` (or confirm no `DEMO` badges appear).

| # | Check | Action | Expected Result |
| --- | --- | --- | --- |
| 1 | ESP32 telemetry | Power on ESP32 flashed with `config.h` (`source="hardware"`). | Readings arrive every 5 s with **no `DEMO` badge**; RSSI, uptime, and `fw` update. |
| 2 | Ultrasonic median & flow | Wave hand / target at ultrasonic sensor; pour measured water through flow sensor. | Distance tracks smoothly; raw pulses increment on **Live Monitoring** (`No flow` when dry). |
| 3 | Real servo actuation | On `/mechanical`, confirm & send `push_cycle`, `bypass_open`, `bypass_close` with `OPERATOR_PIN`. | Physical `MG996R` / `SG90` actuates within ~2–3 s within safe angle limits and reports `done`. |
| 4 | Hardware offline detection | Unplug ESP32 USB power. | Within `stale_timeout_s` (15 s), dashboard marks telemetry `STALE`, node `OFFLINE`, and locks manual controls. |
| 5 | Camera & YOLO live stream | Start `services/ai` with USB webcam / RTSP camera and `/services/ai/models/best.pt`. | `/camera` displays live MJPEG stream with bounding boxes, ROI coverages, and ~2 s `ai_detections` rows. |
| 6 | Missing weights fallback | Temporarily rename `best.pt` to `best.pt.bak`. | `/camera` displays `AI MODEL NOT CONNECTED` while continuing to stream raw feed labelled `No AI`. |
| 7 | Overloading snapshot & signed URL | Hold debris across drain view until smoothed state hits `OVERLOADING`. | Frame uploads to private `snapshots` bucket; event appears on `/camera` and `/history` and opens via signed URL. |
