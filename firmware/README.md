# ESP32 Firmware (`firmware/smart_drainage_esp32`)

Arduino C++ firmware implementing the Supabase HTTPS RPC contract in `/docs/supabase-contract.md`.

## Required Libraries
Install via Arduino Library Manager (or `arduino-cli lib install`):
- **ESP32 Arduino Core** (Espressif `esp32` board package)
- **ESP32Servo**
- **ArduinoJson** (v7.x)

## Setup & Flash
1. Copy `firmware/smart_drainage_esp32/config.example.h` to `firmware/smart_drainage_esp32/config.h` (`config.h` is gitignored).
2. Fill in `WIFI_SSID`, `WIFI_PASSWORD`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DEVICE_TOKEN`, and verify GPIO pins against `/docs/wiring.md`.
3. Ensure `DEVICE_TOKEN` is registered in `public.device_tokens` (`npm run register-token`).
4. Open `firmware/smart_drainage_esp32/smart_drainage_esp32.ino` in Arduino IDE, select your ESP32 board, and upload.

## Security & Safety Notes
- `TLS_ALLOW_INSECURE_PROTOTYPE` defaults to `1` (`setInsecure()`) for prototype testing; set to `0` and paste `SUPABASE_ROOT_CA_PEM` before production deployment.
- Servos enforce `SERVO_MIN_ANGLE`..`SERVO_MAX_ANGLE` and `SERVO_HARD_TIMEOUT_MS` (auto-detach on completion or timeout).
- If Wi-Fi/cloud drops beyond `CLOUD_OFFLINE_THRESHOLD_MS`, local emergency autonomy triggers `push_cycle` / `bypass_open` from configured local thresholds.
