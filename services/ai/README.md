# Python AI Waste-Detection Service (`services/ai`)

FastAPI + OpenCV + Ultralytics YOLO service serving the annotated MJPEG stream and pushing throttled detections and `OVERLOADING` snapshots to Supabase.

## Setup (Python venv)

```powershell
python -m venv services/ai/.venv
services/ai/.venv/Scripts/pip install -r services/ai/requirements.txt
copy services/ai/.env.example services/ai/.env
```

## Run Standalone or Together with Dashboard

- Standalone (from repo root):
  ```powershell
  services/ai/.venv/Scripts/python -m uvicorn services.ai.main:app --host 0.0.0.0 --port 8000
  ```
- Combined (`apps/web` + `services/ai`):
  ```powershell
  npm run dev:all
  ```

## Behavior
- **Camera available + `models/best.pt` present**: Runs YOLO inference, draws boxes + configured ROIs, updates smoothed accumulation level (`NORMAL` / `MODERATE` / `HIGH` / `OVERLOADING`), writes `ai_detections` every ~2s, and uploads `OVERLOADING` frames to the private `snapshots` bucket.
- **Camera available + `models/best.pt` missing**: Reports `model_connected: false` (`AI MODEL NOT CONNECTED`) and serves the raw feed labelled `"No AI"`.
- **Camera unavailable**: Reports `camera_online: false` (`CAMERA OFFLINE`) and returns HTTP `503` on `/stream` and `/snapshot`.
