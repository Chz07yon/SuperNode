# Tech Nova — Smart Drainage System

Operational municipal-style control-room dashboard, Python AI waste-detection + decision engine service, Supabase Postgres/Realtime/Storage contract, and ESP32 C++ firmware.

## Repository Layout

- `apps/web/` — Next.js (App Router) + TypeScript + Tailwind + Recharts dashboard and server-side Route Handlers
- `services/ai/` — FastAPI + OpenCV + Ultralytics YOLO MJPEG stream + 5 s decision engine
- `firmware/smart_drainage_esp32/` — ESP32 Arduino C++ firmware (`smart_drainage_esp32.ino`)
- `supabase/migrations/` — Postgres schema, `readings_with_flow` view, RLS policies, device RPCs, analytics RPCs
- `scripts/` — Hardware-contract simulator (`simulate.py`), `register_device_token.py`, `verify_phase1.mjs`
- `docs/` — Architecture & operational guides

## Documentation

- **Quick Start, Env Vars, Hotspot, Vercel/Tunnel & Demo-Day Checklist:** [docs/run.md](docs/run.md)
- **End-to-End Test Plan (Simulator & Hardware):** [docs/test-plan.md](docs/test-plan.md)
- **Supabase Data & HTTPS RPC Contract:** [docs/supabase-contract.md](docs/supabase-contract.md)
- **Hardware Wiring, Power Budget & Level-Shifting:** [docs/wiring.md](docs/wiring.md)
- **YOLO Model Training & Deployment:** [docs/model-training.md](docs/model-training.md)

## Quick Commands

```powershell
npm run dev:all        # Start Next.js dashboard + Python AI/decision engine
npm test               # Run Python decision/vision unit tests + Web TypeScript tests
npm run verify:phase1  # Verify live Supabase RLS, Realtime, and DEVICE_TOKEN RPCs
npm run simulate       # Run hardware-contract simulator (tagged source='simulated')
```
