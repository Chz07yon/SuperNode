# Tech Nova Smart Drainage — End-to-End Test Plan

**Note:** **Neither the flow sensor nor the pressure sensor is used.** All tests cover ultrasonic distance, ephemeral RGB565 camera frames, bridge catch-up/purge, decision-engine persistence (`STUCK_WASTE`), and Supabase RLS.

---

## 1. Automated Unit & Mock Tests

1. Run Python bridge, RGB565 codec, `NullDetector`, and decision-engine unit tests:
   ```powershell
   npm run test:engine
   ```
   Verifies:
   - RGB565 big-endian QVGA decode (`153,600` bytes + known Red/Green/Blue/White/Black pixels)
   - Bridge poll dedupe, `/readings?since=<seq>` catch-up, `boot_id` reboot reset, and `created_at` back-calculation
   - Purge after `cycle_state=done`, janitor TTL with empty setting (60 s safe default), `COLLECT_MODE=OFF` writing zero files to disk
   - `NullDetector` (`no-ai`, `verdict=None` in DB, `PUSH` to ESP32), verdict threshold rule, skip limit (`forced_after_skips`), bridge-down `fallback`, cycle without AI row
   - `STUCK_WASTE` ultrasonic persistence + hysteresis clear, stale-source ignore, camera rules skipped when no detector is loaded
2. Run Web TypeScript typecheck & unit tests:
   ```powershell
   npm --prefix apps/web run typecheck
   npm --prefix apps/web run test
   ```
3. Run live RLS & schema check (requires `.env`):
   ```powershell
   npm run verify:phase1
   ```

---

## 2. Simulated Scenarios (No Hardware Required)

With `npm run dev:all` running, exercise each scenario in a second terminal:

| # | Scenario | Command | Expected Dashboard & Alert Behaviour |
| --- | --- | --- | --- |
| 1 | Normal baseline | `npm run simulate -- --scenario normal` | Ultrasonic distance displays neutrally with `DEMO` badge. Chamber fill shows `Not Configured` unless bounds are set. |
| 2 | Rising waste | `npm run simulate -- --scenario rising_waste` | Ultrasonic drops toward 5 cm; simulated cycles (`push`) and AI detections appear in Camera & AI and History. |
| 3 | Waste persisting after push (`STUCK_WASTE`) | `npm run simulate -- --scenario waste_persisting_after_push` | After push cycle, ultrasonic stays `<= 7 cm`; engine escalates to `CONFIRMED_OVERLOADING` + `stuck_waste` alert, then clears with hysteresis above `7 cm`. |
| 4 | Chamber filling to full | `npm run simulate -- --scenario chamber_filling_to_full` | With `chamber_empty_cm=32` & `chamber_full_cm=6`, triggers `chamber_nearly_full` then `chamber_full` (`CONFIRMED_OVERLOADING`). |
| 5 | Camera offline | `npm run simulate -- --scenario camera_offline` | Top bar shows `CAMERA OFFLINE`, `camera_offline` alert opens, and fallback cycle without an AI row appears in Camera & AI / Mechanical tables. |
| 6 | ESP32 offline | `npm run simulate -- --scenario device_offline` | Telemetry goes `STALE`; top bar shows `ESP32 OFFLINE`; `esp32_offline` alert opens. |
| 7 | Bridge offline | `npm run simulate -- --scenario bridge_offline` | Top bar & Overview banner show `BRIDGE OFFLINE`. |
| 8 | ESP32 reboot | `npm run simulate -- --scenario esp32_reboot` | `boot_id` changes and `reading_seq` restarts at `1` without collision. |

---

## 3. Mock Hardware End-to-End Test

1. Start `python scripts/mock_camera.py` and `python scripts/mock_main_esp.py`.
2. Start `npm run dev:all` pointed at `MAIN_ESP_URL=http://127.0.0.1:8012` and `CAMERA_URL=http://127.0.0.1:8149`.
3. Verify failure modes:
   - Stop the bridge -> trigger mock cycle -> verify `fallback` push after timeout.
   - Re-start bridge -> verify `No model` returns `PUSH` (`no-ai`), `image_purged_at` is populated after `done`, and zero images exist in Supabase Storage or the dashboard.
