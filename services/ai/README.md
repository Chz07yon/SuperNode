# Tech Nova Local Bridge & AI Verdict Service (`/services/ai`)

Polls `MAIN_ESP_URL` and `CAMERA_URL` over the local Wi-Fi hotspot, decodes on-demand 153,600-byte RGB565 QVGA frames in memory, runs the active `Detector` (`NullDetector` or `YoloDetector`), returns `PUSH`/`SKIP` via `/verdict`, writes metadata to Supabase, and purges transient frames once `cycle_state=done`.

## Endpoints

- `GET /health` — Bridge liveness, device reachability, and active model status
- `GET /status` — Full bridge, Main ESP32, ESP32-CAM, model slot, and last-cycle status
- `POST /reload-model` — Hot-reloads `services/ai/models/active/model.yaml` + weights without restarting

*(No MJPEG `/stream` and no `/snapshot` image endpoints exist; images stay ephemeral.)*
