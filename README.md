# Tech Nova — Smart Drainage System

Operational municipal-style control-room dashboard, local Python bridge + ephemeral RGB565 AI verdict service + 5 s decision engine, Supabase Postgres/Realtime contract, and ESP32 Arduino patches.

**Hardware:** Main ESP32 (ultrasonic sensor + single pusher servo), ESP32-CAM (on-demand 320x240 RGB565 frame). **Neither a flow sensor nor a pressure sensor is used.**

## Repository Layout

- `apps/web/` — Next.js (App Router) + TypeScript + Tailwind + Recharts dashboard (reads Supabase only; zero images)
- `services/ai/` — FastAPI local bridge polling `MAIN_ESP_URL` & `CAMERA_URL`, RGB565 decoder, `NullDetector` / `YoloDetector` slot, ephemeral frame purge + janitor, and 5 s decision engine
- `firmware/patches/` — Non-destructive patches for Main ESP32 & ESP32-CAM sketches (`config.example.h`, `main_esp32_bridge.patch`, `camera_esp32_verdict.patch`)
- `supabase/migrations/` — Postgres schema (`001`–`006`), `readings_view`, `cycles`, RLS policies, and analytics RPCs
- `scripts/` — `mock_main_esp.py`, `mock_camera.py`, `roi_setup.py`, `simulate.py`, `verify_phase1.mjs`
- `docs/` — Operational, testing, wiring, and Supabase guides

## Quick Commands

```powershell
npm run dev            # Start Next.js dashboard on http://localhost:3000
npm run dev:all        # Start Next.js dashboard + Python local bridge/engine
npm test               # Run Python bridge/engine tests + Web TypeScript tests
npm run simulate       # Emit simulated ultrasonic, cycle & AI metadata rows
```
