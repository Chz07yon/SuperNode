# Tech Nova Smart Drainage — Run, Network, Deployment & Demo-Day Guide

Goal: fresh clone to running dashboard in under 15 minutes.

---

## 1. Prerequisites

- **Node.js** `>= 20` (tested on `v24.15.0`) + `npm`
- **Python** `>= 3.11` (tested on `3.13.17`)
- An active **Supabase** project (`SUPABASE_URL`, publishable key, secret key)

---

## 2. Fresh Clone Setup (< 15 Minutes)

### Step 1 — Install Node Dependencies
```powershell
npm install
npm --prefix apps/web install
```

### Step 2 — Create Python Virtualenv for `/services/ai`
```powershell
python -m venv services/ai/.venv
services/ai/.venv/Scripts/pip install -r services/ai/requirements.txt
```
*(macOS/Linux: `services/ai/.venv/bin/pip install -r services/ai/requirements.txt`)*

### Step 3 — Apply Supabase SQL Migrations (In Order)
Open the **Supabase SQL Editor** and execute:
1. `supabase/migrations/001_schema.sql`
2. `supabase/migrations/002_phase5_decision_engine.sql`
3. `supabase/migrations/003_phase7_analytics.sql`

### Step 4 — Configure Environment Files
Copy every template and fill in your real keys (never commit `.env*` or `config.h`):

| Template | Copy To | Purpose |
| --- | --- | --- |
| `.env.example` | `.env` | Root scripts (`simulate.py`, `register-token`, fallback env) |
| `apps/web/.env.example` | `apps/web/.env.local` | Next.js dashboard + server-only `SUPABASE_SECRET_KEY` + `OPERATOR_PIN` |
| `services/ai/.env.example` | `services/ai/.env` | FastAPI + OpenCV + YOLO + decision engine |
| `firmware/smart_drainage_esp32/config.example.h` | `firmware/smart_drainage_esp32/config.h` | ESP32 Wi-Fi, Supabase URL/publishable key, `DEVICE_TOKEN` |

### Step 5 — Register `DEVICE_TOKEN`
```powershell
npm run register-token
```
Verify security & Realtime setup:
```powershell
npm run verify:phase1
```

### Step 6 — One-Command Start
```powershell
npm run dev:all
```
- Next.js Dashboard: `http://localhost:3000`
- Python AI + Decision Engine: `http://localhost:8000` (`GET /status`, `GET /stream`)

*(If running simulator without physical camera/ESP32, open a second terminal and run `npm run simulate -- --scenario escalation_cycle --consume-commands`.)*

---

## 3. Phone Hotspot Setup (Shared Network for ESP32 & Laptop)

At a hackathon / build-a-thon venue, campus Wi-Fi often blocks device-to-device traffic or uses enterprise auth that ESP32 cannot join. Use a phone hotspot:

1. **Enable 2.4 GHz Hotspot Band:** ESP32 only supports **2.4 GHz Wi-Fi** (not 5 GHz-only hotspots). On iPhone enable *Maximize Compatibility*; on Android select *2.4 GHz band*.
2. **Connect Laptop + ESP32:** Put the same hotspot SSID & password in `firmware/smart_drainage_esp32/config.h`, and connect the laptop running `services/ai` to that same hotspot.
3. **If using ESP32-CAM (`CAMERA_SOURCE=http://<esp32-cam-ip>:81/stream`):**
   - Check the ESP32-CAM serial monitor for its hotspot IP.
   - Open Windows Firewall / macOS Firewall if needed for outbound HTTP to the ESP32-CAM and inbound port `8000` if viewing from another local device.
4. **Supabase HTTPS:** Both laptop and ESP32 reach Supabase directly over outbound HTTPS (`443`) through the hotspot cellular connection — no inbound ports on the laptop are needed for Supabase.

---

## 4. Deployment Notes (Vercel + Mixed-Content Warning)

- **Dashboard (`apps/web`) on Vercel:**
  - Set Vercel **Root Directory** to `apps/web`.
  - Add server-side env vars in Vercel Project Settings: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `OPERATOR_PIN`, and `AI_SERVICE_URL`.
- **AI Service (`services/ai`) stays local** next to the physical camera.
- **CRITICAL — HTTPS Mixed Content Block:**
  - A Vercel-hosted dashboard loads over **`https://`**.
  - Browsers **block** an `https://` page from loading an `http://localhost:8000/stream` or `http://192.168.x.x:8000/stream` `<img>` MJPEG feed (mixed content error).
  - **Option A (Recommended for Demo):** Run the dashboard locally (`npm run dev:all` on `http://localhost:3000`). Both dashboard and stream are local HTTP with zero latency or tunnel dependency.
  - **Option B (Remote Vercel Demo via Secure Tunnel):** Expose the local AI service over HTTPS using Cloudflare Tunnel:
    ```powershell
    cloudflared tunnel --url http://localhost:8000
    ```
    Copy the generated `https://<random>.trycloudflare.com` URL into Vercel's `AI_SERVICE_URL` env var and redeploy.

---

## 5. Demo-Day Checklist

Run through this 5-minute check before judges arrive:

- [ ] **Supabase project is active (not paused)** — open Supabase Dashboard and verify `readings` responds.
- [ ] **`DEVICE_TOKEN` registered** (`npm run register-token`) and matches `config.h` on the flashed ESP32.
- [ ] **Calibration & mappings entered in Devices & Settings (`/settings`)**:
  - `flow_pulses_per_litre` (bench measured)
  - `chamber_empty_cm` & `chamber_full_cm` + `chamber_nearly_full_pct`
  - `servo_debris_pusher` & `servo_bypass_gate` (`MG996R` / `SG90`)
- [ ] **ROI zones drawn** on **Camera & AI → Configure ROI Zones** (`roi_primary_zone`, `roi_secondary_zone`).
- [ ] **Camera source working** (`CAMERA_SOURCE` live) and `/services/ai/models/best.pt` present.
- [ ] **Simulator is OFF** (`Ctrl+C` stopped) and dashboard source filter is set to **Hardware Only** (no `DEMO` badges).
- [ ] **External `MG996R` 5V–6V ≥ 3A supply** powered on with **shared `GND`** connected to ESP32.
