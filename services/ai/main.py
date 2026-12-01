"""Tech Nova Smart Drainage — Local Bridge + AI Verdict + Decision Engine Service.

Exposes:
  - GET  /health        Bridge liveness & device/model summary
  - GET  /status        Bridge, Main ESP32, ESP32-CAM, model slot & last cycle status
  - POST /reload-model  Hot-reload /services/ai/models/active/model.yaml + weights

No MJPEG /stream and no /snapshot image endpoints exist; images stay ephemeral.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

try:
    from .bridge import BridgeService
    from .engine_runner import DecisionEngineRunner
    from .ephemeral_store import EphemeralFrameStore
    from .supabase_sink import SupabaseBridgeSink
except ImportError:
    from bridge import BridgeService
    from engine_runner import DecisionEngineRunner
    from ephemeral_store import EphemeralFrameStore
    from supabase_sink import SupabaseBridgeSink

SERVICE_DIR = Path(__file__).resolve().parent
ROOT_DIR = SERVICE_DIR.parent.parent

# Load service .env first, falling back to repo root .env
load_dotenv(SERVICE_DIR / ".env")
load_dotenv(ROOT_DIR / ".env")

NODE_ID = os.getenv("NODE_ID", "node-01")
MAIN_ESP_URL = os.getenv("MAIN_ESP_URL", "http://10.78.165.12").strip()
CAMERA_URL = os.getenv("CAMERA_URL", "http://10.78.165.149").strip()
COLLECT_MODE = os.getenv("COLLECT_MODE", "OFF").strip()
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SECRET_KEY = os.getenv("SUPABASE_SECRET_KEY", "")
MODELS_ACTIVE_DIR = Path(
    os.getenv("MODELS_ACTIVE_DIR", str(SERVICE_DIR / "models" / "active"))
)
DATASET_RAW_DIR = Path(os.getenv("DATASET_RAW_DIR", str(ROOT_DIR / "dataset" / "raw")))

sink = SupabaseBridgeSink(SUPABASE_URL, SUPABASE_SECRET_KEY, NODE_ID)
bridge = BridgeService(
    node_id=NODE_ID,
    main_esp_url=MAIN_ESP_URL,
    camera_url=CAMERA_URL,
    models_active_dir=MODELS_ACTIVE_DIR,
    sink=sink,
    store=EphemeralFrameStore(dataset_raw_dir=DATASET_RAW_DIR),
    collect_mode_env=COLLECT_MODE,
    main_poll_s=float(os.getenv("MAIN_POLL_INTERVAL_S", "2.0")),
    camera_poll_s=float(os.getenv("CAMERA_POLL_INTERVAL_S", "0.5")),
)
decision_engine = DecisionEngineRunner(
    supabase_url=SUPABASE_URL,
    secret_key=SUPABASE_SECRET_KEY,
    node_id=NODE_ID,
    interval_s=float(os.getenv("DECISION_INTERVAL_S", "5.0")),
    ai_status_provider=bridge.get_status,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    bridge.start()
    decision_engine.start_background()
    try:
        yield
    finally:
        decision_engine.stop()
        bridge.stop()


app = FastAPI(title="Tech Nova Smart Drainage Bridge & AI Service", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, Any]:
    st = bridge.get_status()
    return {
        "status": "ok",
        "bridge_online": True,
        "node_id": st["node_id"],
        "main_esp_online": st["main_esp_online"],
        "camera_online": st["camera_online"],
        "model_connected": st["model_connected"],
        "model_version": st["model_version"],
    }


@app.get("/status")
def status() -> dict[str, Any]:
    return bridge.get_status()


@app.post("/reload-model")
def reload_model() -> dict[str, Any]:
    return bridge.reload_model()
