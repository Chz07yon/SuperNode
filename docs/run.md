# Tech Nova Smart Drainage — Run, Hotspot, Static IP & Bring-Up Guide

**Hardware scope:** Main ESP32 (ultrasonic sensor + single pusher servo) and ESP32-CAM (on-demand 320x240 RGB565 frame). **Neither the pressure sensor nor the flow sensor is used.**

---

## 1. Prerequisites

- **Node.js** `>= 20` + `npm`
- **Python** `>= 3.11` (venv recommended in `services/ai/.venv`)
- Active **Supabase** project (`SUPABASE_URL`, publishable key, secret key)

---

## 2. Fresh Clone Setup

### Step 1 — Install Dependencies
```powershell
npm install
npm --prefix apps/web install
python -m venv services/ai/.venv
services/ai/.venv/Scripts/pip install -r services/ai/requirements.txt
```

### Step 2 — Configure Environment Files
Copy every template and fill in your real keys (never commit `.env*` or `config.h`):

| Template | Copy To | Purpose |
| --- | --- | --- |
| `.env.example` | `.env` | Root scripts (`simulate.py`, fallback env) |
| `apps/web/.env.example` | `apps/web/.env.local` | Next.js dashboard + server-only `SUPABASE_SECRET_KEY` + `OPERATOR_PIN` |
| `services/ai/.env.example` | `services/ai/.env` | Bridge (`MAIN_ESP_URL`, `CAMERA_URL`, `COLLECT_MODE`, `SUPABASE_SECRET_KEY`) |
| `firmware/patches/config.example.h` | `config.h` (per sketch) | Wi-Fi credentials + static IPs (no Supabase keys) |

> **Important (`COLLECT_MODE`):** `services/ai/.env.example` sets `COLLECT_MODE=ON` for training-frame capture into local `/dataset/raw` on the laptop. **Switch `COLLECT_MODE=OFF` for deployment.**

### Step 3 — One-Command Start
```powershell
npm run dev:all
```
- Next.js Dashboard: `http://localhost:3000`
- Local Bridge + Decision Engine: `http://localhost:8000` (`GET /health`, `GET /status`, `POST /reload-model`)
- Dashboard only: `npm run dev`

---

## 3. Hotspot & Static IP Setup

1. Enable a **2.4 GHz** Wi-Fi hotspot on your laptop or phone (ESP32 does not support 5 GHz-only hotspots).
2. Assign or reserve static IPs on the same subnet (example):
   - Main ESP32 (`MAIN_ESP_URL`): `http://10.78.165.12`
   - ESP32-CAM (`CAMERA_URL`): `http://10.78.165.149`
3. Put those exact URLs in `services/ai/.env` (never hardcode IPs in code), and configure matching static IPs in `config.h`.
4. The browser **never** contacts either ESP32 directly; only the laptop bridge polls them on the hotspot and writes metadata to Supabase over outbound HTTPS (`443`).

---

## 4. Bring-Up Order (Mocks -> Camera -> Full Chain)

1. **Mocks first (no hardware):**
   - Terminal 1: `python scripts/mock_camera.py --port 8149`
   - Terminal 2: `python scripts/mock_main_esp.py --port 8012 --camera-url http://127.0.0.1:8149`
   - Terminal 3: set `MAIN_ESP_URL=http://127.0.0.1:8012` and `CAMERA_URL=http://127.0.0.1:8149`, then run `npm run dev:all`.
   - Trigger a mock cycle: `Invoke-RestMethod -Method Post http://127.0.0.1:8012/debug/trigger-cycle` and confirm `cycles`, `ai_detections` (`verdict_reason='no-ai'`, `image_purged_at` set), and `readings` appear in the dashboard.
2. **Real ESP32-CAM + Bridge:**
   - Flash `camera_esp32_verdict.patch` onto the ESP32-CAM, set `CAMERA_URL=http://<camera-static-ip>`, verify `GET http://<camera-static-ip>/status` and `GET /frame` (`153,600` bytes).
3. **Full hardware chain:**
   - Flash `main_esp32_bridge.patch` onto the Main ESP32, set `MAIN_ESP_URL=http://<main-static-ip>`, verify `GET http://<main-static-ip>/status`, `GET /readings?since=0`, and test:
     - **Bridge down** -> Main ESP32 falls back to pushing after `VERDICT_TIMEOUT_MS` (10 s) with `outcome='fallback'`.
     - **Camera unplugged** -> Main ESP32 falls back immediately; dashboard shows `CAMERA OFFLINE`.
     - **Wi-Fi drop / reboot** -> Main ESP32 buffers 50 readings in RAM, generates a new `boot_id`, and bridge catches up + back-calculates `created_at`.

---

## 5. MANUAL STEPS (Only You Can Perform These)

- [ ] **Export CSV backups** of `alerts`, `events`, and `readings` from Supabase Dashboard before running migration `004`.
- [ ] **Run the read-only flow-row `SELECT` query** in Supabase SQL Editor to verify zero unexpected `source = 'hardware'` flow rows exist.
- [ ] **Run SQL migrations manually in exact order** in Supabase SQL Editor:
  1. `supabase/migrations/004_remove_flow_sensor.sql`
  2. `supabase/migrations/005_bridge_ephemeral_images.sql` (amended)
  3. `supabase/migrations/006_drop_legacy_ingest_overload.sql` *(run LAST, only after no legacy client sends flow fields)*
- [ ] **Delete `snapshots` and `review` Storage buckets manually** in Supabase Dashboard -> Storage (empty objects first; SQL migrations cannot delete buckets).
- [ ] **Configure static IPs** on your hotspot/DHCP or inside `config.h` (`MAIN_ESP_URL`, `CAMERA_URL`).
- [ ] **Apply firmware patches by hand** from `/firmware/patches` to your two original Arduino sketches, and **remove any hardcoded Wi-Fi password lines** before sharing any sketch.
- [ ] **Keep the Supabase project active** (unpaused) before demos and testing.
