"""Tech Nova Smart Drainage - Camera + Ultralytics YOLO FastAPI Service.

Exposes:
  - GET /stream    MJPEG video stream (annotated, or raw labelled "No AI" if weights missing)
  - GET /snapshot  Latest raw/annotated JPEG snapshot
  - GET /status    Camera state, model state, FPS, ROI coverages, smoothed accumulation level
  - GET /health    Liveness check
"""

from __future__ import annotations

import os
import threading
import time
from collections import Counter
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Generator

import cv2
from dotenv import load_dotenv
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

try:
    from .engine_runner import DecisionEngineRunner
    from .gemini_judge import GeminiMeshJudge
    from .rhyx_camera import RhyxCameraClient
    from .supabase_sink import SupabaseAiSink
    from .vision import (
        AccumulationSmoother,
        AiThresholds,
        DetectedBox,
        NormalizedRoi,
        annotate_frame,
        classify_single_frame,
        compute_coverage,
        parse_roi,
        parse_thresholds,
    )
except ImportError:
    from engine_runner import DecisionEngineRunner
    from gemini_judge import GeminiMeshJudge
    from rhyx_camera import RhyxCameraClient
    from supabase_sink import SupabaseAiSink
    from vision import (
        AccumulationSmoother,
        AiThresholds,
        DetectedBox,
        NormalizedRoi,
        annotate_frame,
        classify_single_frame,
        compute_coverage,
        parse_roi,
        parse_thresholds,
    )

SERVICE_DIR = Path(__file__).resolve().parent
ROOT_DIR = SERVICE_DIR.parent.parent

# Load service .env first, falling back to repo root .env
load_dotenv(SERVICE_DIR / ".env")
load_dotenv(ROOT_DIR / ".env")

NODE_ID = os.getenv("NODE_ID", "node-01")
CAMERA_SOURCE_RAW = os.getenv("CAMERA_SOURCE", "0").strip()
YOLO_MODEL_RAW = os.getenv("YOLO_MODEL_PATH", "models/best.pt").strip()
DETECTION_CONFIDENCE = float(os.getenv("DETECTION_CONFIDENCE", "0.40"))
DETECTION_WRITE_INTERVAL_S = float(os.getenv("DETECTION_WRITE_INTERVAL_S", "2.0"))
OVERLOADING_COOLDOWN_S = float(os.getenv("OVERLOADING_SNAPSHOT_COOLDOWN_S", "30.0"))
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SECRET_KEY = os.getenv("SUPABASE_SECRET_KEY", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
GEMINI_ANALYSIS_COOLDOWN_S = float(os.getenv("GEMINI_ANALYSIS_COOLDOWN_S", "5.0"))


def resolve_camera_source(raw: str) -> int | str:
    if raw.isdigit():
        return int(raw)
    return raw


def resolve_model_path(raw: str) -> Path:
    p = Path(raw)
    if p.is_absolute():
        return p
    return SERVICE_DIR / p


class VisionPipeline:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

        self.camera_online = False
        self.model_connected = False
        self.fps = 0.0
        self.accumulation_level = "NORMAL"
        self.overall_coverage_pct = 0.0
        self.primary_zone_coverage_pct: float | None = None
        self.secondary_zone_coverage_pct: float | None = None
        self.object_count = 0
        self.counts: dict[str, int] = {}
        self.live_boxes: list[dict[str, Any]] = []
        self.last_frame_at: str | None = None
        self.detail = "Initializing pipeline..."

        self._latest_annotated_jpeg: bytes | None = None
        self._latest_raw_jpeg: bytes | None = None

        self._model: Any = None
        self._model_path = resolve_model_path(YOLO_MODEL_RAW)
        self._smoother = AccumulationSmoother(window_size=6)
        self._sink = SupabaseAiSink(SUPABASE_URL, SUPABASE_SECRET_KEY, NODE_ID)

        self._primary_roi: NormalizedRoi | None = None
        self._secondary_roi: NormalizedRoi | None = None
        self._thresholds = AiThresholds()

        self._last_settings_sync = 0.0
        self._last_detection_write = 0.0
        self._last_overloading_upload = 0.0
        self._prev_level = "NORMAL"
        self._rhyx_client: RhyxCameraClient | None = None
        self._gemini = GeminiMeshJudge(
            api_key=GEMINI_API_KEY,
            model=GEMINI_MODEL,
            cooldown_s=GEMINI_ANALYSIS_COOLDOWN_S,
        )

    def _try_load_model(self) -> None:
        if not self._model_path.exists():
            self._model = None
            self.model_connected = False
            return

        if self._model is not None:
            self.model_connected = True
            return

        try:
            from ultralytics import YOLO

            self._model = YOLO(str(self._model_path))
            self.model_connected = True
            print(f"[AI] Loaded YOLO model from {self._model_path}")
        except Exception as exc:
            self._model = None
            self.model_connected = False
            print(f"[AI] Failed to load YOLO model {self._model_path}: {exc}")

    def _sync_settings(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and (now - self._last_settings_sync) < 10.0:
            return
        self._last_settings_sync = now
        settings_map = self._sink.fetch_settings()
        if not settings_map:
            return
        self._primary_roi = parse_roi(settings_map.get("roi_primary_zone"))
        self._secondary_roi = parse_roi(settings_map.get("roi_secondary_zone"))
        self._thresholds = parse_thresholds(settings_map)

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._sync_settings(force=True)
        self._try_load_model()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=3.0)
        if self._rhyx_client is not None:
            self._rhyx_client.close()
        self._sink.close()

    def trigger_capture(self) -> tuple[bool, str]:
        if self._rhyx_client is not None:
            return self._rhyx_client.trigger_capture()
        return False, "Active camera is a continuous stream (not RHYX capture mode)"

    def _run_loop(self) -> None:
        source = resolve_camera_source(CAMERA_SOURCE_RAW)
        cap: cv2.VideoCapture | None = None
        use_rhyx = isinstance(source, str) and source.startswith(("http://", "https://")) and RhyxCameraClient.is_rhyx_endpoint(source)
        if use_rhyx:
            self._rhyx_client = RhyxCameraClient(str(source))
            print(f"[AI] Connected using RHYX M21-45 RGB565 protocol at {source}")

        frame_counter = 0
        fps_window_start = time.monotonic()
        current_fps = 0.0
        last_model_check = 0.0

        while not self._stop_event.is_set():
            now_mono = time.monotonic()

            # Periodically re-check best.pt presence so dropping or removing best.pt is detected live
            if now_mono - last_model_check >= 3.0:
                last_model_check = now_mono
                self._try_load_model()

            self._sync_settings(force=False)

            frame = None
            if isinstance(source, str) and source.startswith(("http://", "https://")) and (use_rhyx or self._rhyx_client is not None):
                if self._rhyx_client is None:
                    self._rhyx_client = RhyxCameraClient(str(source))
                reachable, rhyx_frame, rhyx_status = self._rhyx_client.poll_frame()
                if not reachable:
                    with self._lock:
                        self.camera_online = False
                        self.fps = 0.0
                        self._latest_annotated_jpeg = None
                        self._latest_raw_jpeg = None
                        self.detail = f"CAMERA OFFLINE ({rhyx_status})"
                    time.sleep(1.5)
                    continue
                if rhyx_frame is None:
                    # Camera reachable and waiting (STATUS: EMPTY) before first capture
                    with self._lock:
                        self.camera_online = True
                        self.fps = 0.0
                        self.detail = f"RHYX Camera connected ({rhyx_status}) — awaiting first frame"
                    time.sleep(0.5)
                    continue
                frame = rhyx_frame
                time.sleep(0.45)
            else:
                if cap is None or not cap.isOpened():
                    cap = cv2.VideoCapture(source)
                    if not cap.isOpened():
                        # Fallback check in case RHYX came online after startup
                        if isinstance(source, str) and source.startswith(("http://", "https://")) and RhyxCameraClient.is_rhyx_endpoint(source):
                            use_rhyx = True
                            cap.release()
                            cap = None
                            continue
                        with self._lock:
                            self.camera_online = False
                            self.fps = 0.0
                            self._latest_annotated_jpeg = None
                            self._latest_raw_jpeg = None
                            self.detail = (
                                "CAMERA OFFLINE"
                                if self.model_connected
                                else "CAMERA OFFLINE | AI MODEL NOT CONNECTED"
                            )
                        cap.release()
                        cap = None
                        time.sleep(2.0)
                        continue

                ok, cap_frame = cap.read()
                if not ok or cap_frame is None:
                    with self._lock:
                        self.camera_online = False
                        self.fps = 0.0
                        self._latest_annotated_jpeg = None
                        self._latest_raw_jpeg = None
                        self.detail = "CAMERA OFFLINE (frame read failed)"
                    cap.release()
                    cap = None
                    time.sleep(1.5)
                    continue
                frame = cap_frame

            frame_counter += 1
            elapsed_fps = time.monotonic() - fps_window_start
            if elapsed_fps >= 1.0:
                current_fps = frame_counter / elapsed_fps
                frame_counter = 0
                fps_window_start = time.monotonic()

            h, w = frame.shape[:2]
            boxes: list[DetectedBox] = []

            if self.model_connected and self._model is not None:
                try:
                    results = self._model.predict(
                        frame,
                        conf=DETECTION_CONFIDENCE,
                        verbose=False,
                    )
                    if results:
                        res = results[0]
                        names = res.names or {}
                        for box in res.boxes:
                            cls_id = int(box.cls[0].item())
                            conf = float(box.conf[0].item())
                            xyxy = box.xyxy[0].tolist()
                            cat = str(names.get(cls_id, f"class_{cls_id}"))
                            boxes.append(
                                DetectedBox(
                                    category=cat,
                                    confidence=conf,
                                    x1=int(xyxy[0]),
                                    y1=int(xyxy[1]),
                                    x2=int(xyxy[2]),
                                    y2=int(xyxy[3]),
                                )
                            )
                except Exception as exc:
                    print(f"[AI] Inference error: {exc}")

            overall_cov, primary_cov, secondary_cov = compute_coverage(
                boxes, w, h, self._primary_roi, self._secondary_roi
            )

            counts = dict(Counter(b.category for b in boxes))
            total_count = len(boxes)

            if self.model_connected:
                raw_level = classify_single_frame(overall_cov, total_count, self._thresholds)
                smoothed_level = self._smoother.update(
                    raw_level, self._thresholds.smoothing_window_frames
                )
            else:
                smoothed_level = "NORMAL"

            annotated = annotate_frame(
                frame=frame,
                boxes=boxes,
                model_connected=self.model_connected,
                primary_roi=self._primary_roi,
                secondary_roi=self._secondary_roi,
                accumulation_level=smoothed_level,
                overall_cov=overall_cov,
                primary_cov=primary_cov,
                secondary_cov=secondary_cov,
                fps=current_fps,
            )

            ok_raw, raw_buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
            ok_ann, ann_buf = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 82])
            raw_bytes = raw_buf.tobytes() if ok_raw else None
            ann_bytes = ann_buf.tobytes() if ok_ann else None

            captured_iso = datetime.now(timezone.utc).isoformat()
            with self._lock:
                self.camera_online = True
                self.fps = round(current_fps, 1)
                self.accumulation_level = smoothed_level
                self.overall_coverage_pct = overall_cov
                self.primary_zone_coverage_pct = primary_cov
                self.secondary_zone_coverage_pct = secondary_cov
                self.object_count = total_count
                self.counts = counts
                self.live_boxes = [b.to_dict() for b in boxes]
                self.last_frame_at = captured_iso
                self._latest_raw_jpeg = raw_bytes
                self._latest_annotated_jpeg = ann_bytes
                self.detail = (
                    "Streaming live with AI model"
                    if self.model_connected
                    else "Streaming raw feed (No AI — AI MODEL NOT CONNECTED)"
                )

            if raw_bytes is not None and self._gemini.enabled:
                frame_sig = (
                    self._rhyx_client.last_version
                    if self._rhyx_client is not None
                    else int(now_mono // max(1.0, GEMINI_ANALYSIS_COOLDOWN_S))
                )
                self._gemini.maybe_analyze_async(raw_bytes, frame_sig)

            # Handle OVERLOADING snapshot upload + throttled ai_detections write
            snapshot_path: str | None = None
            now_mono = time.monotonic()
            if (
                self.model_connected
                and smoothed_level == "OVERLOADING"
                and ann_bytes is not None
                and (
                    self._prev_level != "OVERLOADING"
                    or (now_mono - self._last_overloading_upload) >= OVERLOADING_COOLDOWN_S
                )
            ):
                self._last_overloading_upload = now_mono
                snapshot_path = self._sink.upload_snapshot(ann_bytes, prefix="overloading")
                self._sink.emit_overloading_event(
                    snapshot_path=snapshot_path,
                    overall_coverage_pct=overall_cov,
                    primary_zone_coverage_pct=primary_cov,
                    secondary_zone_coverage_pct=secondary_cov,
                    counts=counts,
                    total_count=total_count,
                )

            if self.model_connected and (
                (now_mono - self._last_detection_write) >= DETECTION_WRITE_INTERVAL_S
                or snapshot_path is not None
            ):
                self._last_detection_write = now_mono
                top_box = max(boxes, key=lambda b: b.confidence) if boxes else None
                self._sink.write_detection(
                    top_label=top_box.category if top_box else "no_waste",
                    top_confidence=top_box.confidence if top_box else 0.0,
                    boxes=[b.to_dict() for b in boxes],
                    counts=counts,
                    total_count=total_count,
                    overall_coverage_pct=overall_cov,
                    primary_zone_coverage_pct=primary_cov,
                    secondary_zone_coverage_pct=secondary_cov,
                    accumulation_level=smoothed_level,
                    snapshot_path=snapshot_path,
                )

            self._prev_level = smoothed_level
            # Small yield to avoid spinning 100% CPU on high-rate sources
            time.sleep(0.01)

        if cap is not None:
            cap.release()

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "node_id": NODE_ID,
                "camera_online": self.camera_online,
                "model_connected": self.model_connected,
                "has_frame": self._latest_annotated_jpeg is not None,
                "model_path": str(self._model_path),
                "fps": self.fps,
                "accumulation_level": self.accumulation_level,
                "overall_coverage_pct": self.overall_coverage_pct,
                "primary_zone_coverage_pct": self.primary_zone_coverage_pct,
                "secondary_zone_coverage_pct": self.secondary_zone_coverage_pct,
                "object_count": self.object_count,
                "counts": self.counts,
                "boxes": self.live_boxes,
                "gemini": self._gemini.get_state(),
                "last_frame_at": self.last_frame_at,
                "detail": self.detail,
            }

    def trigger_gemini_analysis(self) -> tuple[bool, dict[str, Any]]:
        raw = self.get_latest_jpeg(raw=True)
        if raw is None:
            return False, self._gemini.get_state()
        sig = (
            self._rhyx_client.last_version
            if self._rhyx_client is not None
            else int(time.monotonic())
        )
        started = self._gemini.maybe_analyze_async(raw, sig, force=True)
        return started, self._gemini.get_state()

    def get_latest_jpeg(self, raw: bool = False) -> bytes | None:
        with self._lock:
            if not self.camera_online:
                return None
            return self._latest_raw_jpeg if raw else self._latest_annotated_jpeg


pipeline = VisionPipeline()
decision_engine = DecisionEngineRunner(
    supabase_url=SUPABASE_URL,
    secret_key=SUPABASE_SECRET_KEY,
    node_id=NODE_ID,
    interval_s=float(os.getenv("DECISION_INTERVAL_S", "5.0")),
    ai_status_provider=pipeline.get_status,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    pipeline.start()
    decision_engine.start_background()
    try:
        yield
    finally:
        decision_engine.stop()
        pipeline.stop()


app = FastAPI(title="Tech Nova Smart Drainage AI Service", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/status")
def status() -> dict[str, Any]:
    return pipeline.get_status()


@app.get("/snapshot")
def snapshot(raw: bool = False) -> Response:
    jpeg = pipeline.get_latest_jpeg(raw=raw)
    if jpeg is None:
        return Response(content="CAMERA OFFLINE", status_code=503, media_type="text/plain")
    return Response(content=jpeg, media_type="image/jpeg")


def _mjpeg_generator() -> Generator[bytes, None, None]:
    while True:
        jpeg = pipeline.get_latest_jpeg(raw=False)
        if jpeg is None:
            break
        yield (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n\r\n" + jpeg + b"\r\n"
        )
        time.sleep(0.05)


@app.post("/camera/capture")
def trigger_camera_capture() -> dict[str, Any]:
    ok, msg = pipeline.trigger_capture()
    return {"ok": ok, "message": msg}


@app.post("/camera/analyze-gemini")
def trigger_gemini_analysis() -> dict[str, Any]:
    started, state = pipeline.trigger_gemini_analysis()
    return {"started": started, "gemini": state}


@app.get("/stream")
def stream() -> Response:
    if pipeline.get_latest_jpeg(raw=False) is None:
        return Response(content="CAMERA OFFLINE", status_code=503, media_type="text/plain")
    return StreamingResponse(
        _mjpeg_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )
