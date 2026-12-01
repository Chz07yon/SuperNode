# Firmware Patches (Non-Destructive)

These patch files preserve your original Arduino sketches untouched and remove all flow-sensor and Supabase-on-ESP32 code.

## Files
- `config.example.h`: Copy to `config.h` inside each sketch directory (`config.h` is git-ignored). Never commit real Wi-Fi passwords.
- `main_esp32_bridge.patch`: Adds `WebServer` (`/status`, `/readings?since=<seq>` 50-item ring buffer), startup `boot_id` via `esp_random()`, `cycle_state` tracking, `pumpWait()` (`server.handleClient()` inside every wait loop and delay), `waitForVerdict()` with `VERDICT_TIMEOUT_MS` (10 s), `MAX_SKIPS` (3), and fallback push. Preserves 7 cm detect/re-arm, 5 cm capture, 10 s sample, and servo angles/timings.
- `camera_esp32_verdict.patch`: Adds `/verdict?v=<n>&push=<0|1>` (409 on version mismatch or no pending frame) and `/verdict-status` (`PUSH:<n>` | `SKIP:<n>` | `PENDING`), cleared on `/delete` and new `/capture`. Keeps `/capture`, `/frame`, `/status`, `/delete` intact.

## Manual Steps
1. Copy `config.example.h` to `config.h` in both your Main ESP32 and ESP32-CAM sketch folders and set `WIFI_SSID`, `WIFI_PASSWORD`, and static hotspot IPs (`MAIN_ESP_IP`, `CAMERA_ESP_IP`).
2. Apply `main_esp32_bridge.patch` to your Main ESP32 sketch and remove any legacy flow-sensor pin/ISR code and Wi-Fi password literals.
3. Apply `camera_esp32_verdict.patch` to your ESP32-CAM sketch and remove any Wi-Fi password literals before sharing.
4. Flash both boards and verify `GET http://<MAIN_ESP_IP>/status` and `GET http://<CAMERA_ESP_IP>/status`.
