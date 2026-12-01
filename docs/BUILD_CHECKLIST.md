# Tech Nova Smart Drainage — Master Build Checklist

Tracks progress across the Master Build Prompt (Sections 1–11).
Section 12 (Training) is **GATED** and must **NOT** start until `"START TRAINING PHASE"`.

- [x] **Section 4 — Database (`005` amended in place, `006` added, `001`–`004` untouched)**
  - [x] `005_bridge_ephemeral_images.sql` amended with `boot_id`, `reading_seq`, `cycle_id`, `device_uptime_ms`, `UNIQUE (node_id, boot_id, reading_seq)`, `ai_detections` metadata (`verdict` nullable, `model_version`, `image_purged_at`, `latency_ms`, `frame_version`, `verdict_reason`, `snapshot_path` dropped), `cycles` table + RLS + Realtime, and `settings` seeds (`rearm_distance_cm=7`, `detect_distance_cm=5`, empty threshold keys).
  - [x] `006_drop_legacy_ingest_overload.sql` created (apply last).
- [ ] **Section 2 & 3 — Ephemeral Image Pipeline, RGB565 Decode, Detector Slot (`NullDetector` / `YoloDetector`)**
- [ ] **Section 5 — Local Bridge Service, Mocks (`mock_main_esp.py`, `mock_camera.py`), Simulator, ROI Setup**
- [ ] **Section 6 — Decision Engine & Deduplicated Alerts**
- [ ] **Section 7 — Frontend Dashboard, API Routes, TypeScript Types**
- [ ] **Section 8 — Firmware Patches (`/firmware/patches`)**
- [ ] **Section 9 — Complete Flow-Sensor Removal & Audit Verification**
- [ ] **Section 10 — Automated Tests (Python + Web + Mocks)**
- [ ] **Section 11 — Documentation & `.env.example` Files + Manual Steps**
- [ ] **Section 12 — Training Phase (GATED — DO NOT START)**
