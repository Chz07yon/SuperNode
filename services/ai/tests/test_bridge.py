"""Unit and mock-integration tests for RGB565 codec, Bridge, Ephemeral Store, NullDetector, and Mocks."""

from __future__ import annotations

import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent.parent.parent
AI_DIR = Path(__file__).resolve().parent.parent
for p in (str(ROOT_DIR), str(AI_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from scripts.mock_camera import MockCameraState  # noqa: E402
from scripts.mock_main_esp import MockMainEspState  # noqa: E402
from services.ai.bridge import BridgeService, compute_backdated_timestamp  # noqa: E402
from services.ai.detector import (  # noqa: E402
    NullDetector,
    VerdictConfig,
    evaluate_verdict,
    load_active_detector,
)
from services.ai.ephemeral_store import EphemeralFrameStore  # noqa: E402
from services.ai.image_codec import (  # noqa: E402
    FRAME_BYTES,
    FRAME_HEIGHT,
    FRAME_WIDTH,
    decode_rgb565_qvga,
    encode_bgr_to_rgb565_be,
)
from services.ai.vision import AiThresholds, DetectedBox  # noqa: E402


class FakeSink:
    def __init__(self) -> None:
        self.settings: dict[str, str | None] = {}
        self.readings: list[dict] = []
        self.detections: list[dict] = []
        self.purged: list[tuple[str, str]] = []
        self.cycles: list[dict] = []

    def check_legacy_storage_buckets(self) -> list[str]:
        return []

    def fetch_settings(self) -> dict[str, str | None]:
        return dict(self.settings)

    def insert_readings(self, rows: list[dict]) -> bool:
        self.readings.extend(rows)
        return True

    def write_detection(self, **kwargs) -> bool:
        self.detections.append(kwargs)
        return True

    def mark_detection_purged(self, cycle_id: str, purged_at_iso: str) -> bool:
        self.purged.append((cycle_id, purged_at_iso))
        return True

    def upsert_cycle(self, **kwargs) -> bool:
        self.cycles.append(kwargs)
        return True

    def upsert_setting(self, key: str, value: str, description: str, source: str = "hardware") -> bool:
        return True

    def close(self) -> None:
        pass


def make_inprocess_transport(esp: MockMainEspState, cam: MockCameraState) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if host == "mock-esp.local":
            if path == "/status":
                return httpx.Response(200, json=esp.status_dict())
            if path == "/readings":
                since = int(request.url.params.get("since", "0"))
                return httpx.Response(200, json=esp.readings_since(since))
        if host == "mock-cam.local":
            if path == "/status":
                return httpx.Response(200, text=cam.status_text())
            if path == "/frame":
                frame = cam.get_frame()
                if frame is None:
                    return httpx.Response(404, text="NO_FRAME")
                return httpx.Response(200, content=frame)
            if path == "/verdict":
                v = int(request.url.params["v"])
                push = int(request.url.params["push"])
                code, msg = cam.set_verdict(v, push)
                return httpx.Response(code, text=msg)
        return httpx.Response(404, text="NOT_FOUND")

    return httpx.MockTransport(handler)


def make_cam_requester(cam: MockCameraState):
    def _req(path: str) -> str:
        if path == "/capture":
            return f"CAPTURED:{cam.capture()}"
        if path == "/delete":
            cam.delete()
            return "DELETED"
        if path == "/verdict-status":
            return cam.get_verdict_status()
        if path.startswith("/verdict?"):
            qs = parse_qs(path.split("?", 1)[1])
            code, msg = cam.set_verdict(int(qs["v"][0]), int(qs["push"][0]))
            if code >= 400:
                raise RuntimeError(msg)
            return msg
        raise RuntimeError(f"Unsupported path: {path}")

    return _req


class BridgeAndCodecTests(unittest.TestCase):
    def test_rgb565_decode_known_pixels_and_size_check(self) -> None:
        with self.assertRaises(ValueError):
            decode_rgb565_qvga(b"\x00" * 100)

        arr = np.zeros((FRAME_HEIGHT, FRAME_WIDTH), dtype=">u2")
        arr[0, 0] = 0xF800
        arr[0, 1] = 0x07E0
        arr[0, 2] = 0x001F
        arr[0, 3] = 0xFFFF
        arr[0, 4] = 0x0000
        raw = arr.tobytes()
        self.assertEqual(len(raw), FRAME_BYTES)

        bgr = decode_rgb565_qvga(raw)
        self.assertEqual(bgr.shape, (FRAME_HEIGHT, FRAME_WIDTH, 3))
        self.assertEqual(tuple(bgr[0, 0]), (0, 0, 255))
        self.assertEqual(tuple(bgr[0, 1]), (0, 255, 0))
        self.assertEqual(tuple(bgr[0, 2]), (255, 0, 0))
        self.assertEqual(tuple(bgr[0, 3]), (255, 255, 255))
        self.assertEqual(tuple(bgr[0, 4]), (0, 0, 0))

    def test_null_detector_verdict_and_empty_slot(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            detector, detail = load_active_detector(Path(td))
            self.assertIsInstance(detector, NullDetector)
            self.assertFalse(detector.model_connected)
            self.assertEqual(detector.model_version, "none")
            self.assertIn("AI MODEL NOT CONNECTED", detail)

            out = detector.detect(
                np.zeros((FRAME_HEIGHT, FRAME_WIDTH, 3), dtype=np.uint8),
                primary_roi=None,
                secondary_roi=None,
                thresholds=AiThresholds(),
                verdict_cfg=VerdictConfig(),
            )
            self.assertEqual(out.verdict_for_esp, "PUSH")
            self.assertIsNone(out.db_verdict)
            self.assertEqual(out.verdict_reason, "no-ai")
            self.assertIsNone(out.accumulation_level)

    def test_verdict_rule(self) -> None:
        boxes = [DetectedBox("waste", 0.80, 0, 0, 100, 100)]
        v_push, _ = evaluate_verdict(
            boxes=boxes,
            overall_coverage_pct=12.0,
            cfg=VerdictConfig(min_object_count=1, min_coverage_pct=20.0, min_confidence=0.5),
        )
        self.assertEqual(v_push, "PUSH")

        v_skip, _ = evaluate_verdict(
            boxes=[DetectedBox("waste", 0.30, 0, 0, 100, 100)],
            overall_coverage_pct=12.0,
            cfg=VerdictConfig(min_object_count=1, min_coverage_pct=10.0, min_confidence=0.6),
        )
        self.assertEqual(v_skip, "SKIP")

    def test_created_at_back_calculation(self) -> None:
        poll_now = datetime(2026, 12, 2, 12, 0, 30, tzinfo=timezone.utc)
        ts = compute_backdated_timestamp(
            poll_now=poll_now,
            status_uptime_ms=50000,
            reading_uptime_ms=30000,
        )
        self.assertEqual(ts, (poll_now - timedelta(seconds=20)).isoformat())

    def test_collect_mode_off_writes_nothing_to_disk_and_janitor_empty_setting(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            temp_dir = Path(td) / "temp"
            dataset_dir = Path(td) / "dataset" / "raw"
            store = EphemeralFrameStore(temp_dir=temp_dir, dataset_raw_dir=dataset_dir)
            bgr = np.zeros((FRAME_HEIGHT, FRAME_WIDTH, 3), dtype=np.uint8)
            raw = encode_bgr_to_rgb565_be(bgr)

            saved = store.register_frame(
                cycle_id="boot-1",
                frame_version=1,
                raw_bytes=raw,
                bgr_frame=bgr,
                collect_mode=False,
            )
            self.assertIsNone(saved)
            self.assertFalse(dataset_dir.exists())
            self.assertFalse(temp_dir.exists())
            self.assertTrue(store.has_cycle("boot-1"))

            entry = store._active["boot-1"]
            purged = store.run_janitor(
                ttl_seconds=None,
                now_mono=entry.created_mono + 65.0,
            )
            self.assertEqual(purged, ["boot-1"])
            self.assertFalse(store.has_cycle("boot-1"))

    def test_bridge_dedupe_catchup_reboot_purge_and_cycle_without_ai(self) -> None:
        cam_state = MockCameraState()
        esp_state = MockMainEspState(
            verdict_timeout_s=2.0,
            max_skips=3,
            cam_requester=make_cam_requester(cam_state),
        )
        client = httpx.Client(transport=make_inprocess_transport(esp_state, cam_state))

        with tempfile.TemporaryDirectory() as td:
            sink = FakeSink()
            bridge = BridgeService(
                node_id="node-01",
                main_esp_url="http://mock-esp.local",
                camera_url="http://mock-cam.local",
                models_active_dir=Path(td) / "empty_models",
                sink=sink,  # type: ignore[arg-type]
                store=EphemeralFrameStore(
                    temp_dir=Path(td) / "tmp",
                    dataset_raw_dir=Path(td) / "raw",
                ),
                collect_mode_env="OFF",
                http_client=client,
            )
            bridge.reload_model()

            # 1. Catch-up & dedupe
            esp_state.emit_reading(18.0)
            esp_state.emit_reading(15.0)
            esp_state.emit_reading(12.0)

            bridge.poll_main_once()
            self.assertEqual([r["reading_seq"] for r in sink.readings], [1, 2, 3])
            bridge.poll_main_once()
            self.assertEqual(len(sink.readings), 3)

            # 2. Reboot simulation: seq restarts at 1 under a new boot_id
            old_boot = esp_state.boot_id
            new_boot = esp_state.reboot()
            self.assertNotEqual(old_boot, new_boot)
            esp_state.emit_reading(14.0)
            bridge.poll_main_once()
            self.assertEqual(len(sink.readings), 4)
            self.assertEqual(sink.readings[-1]["boot_id"], new_boot)
            self.assertEqual(sink.readings[-1]["reading_seq"], 1)

            # 3. Full cycle: ESP captures, bridge gets READY:1, sends PUSH (no-ai), ESP finishes, bridge purges
            outcome_holder: list[str] = []
            t = threading.Thread(target=lambda: outcome_holder.append(esp_state.run_cycle(poll_interval_s=0.02)))
            t.start()
            for _ in range(40):
                if cam_state.status_text().startswith("READY:"):
                    bridge.poll_camera_once()
                    break
                time.sleep(0.02)
            t.join(timeout=5.0)

            self.assertEqual(outcome_holder, ["push"])
            self.assertEqual(len(sink.detections), 1)
            self.assertEqual(sink.detections[0]["verdict_reason"], "no-ai")
            self.assertIsNone(sink.detections[0]["verdict"])

            bridge.poll_main_once()
            self.assertEqual(len(sink.cycles), 1)
            self.assertEqual(sink.cycles[0]["outcome"], "push")
            self.assertEqual(len(sink.purged), 1)
            self.assertEqual(bridge.store.active_count(), 0)

            # 4. Cycle without an AI row (e.g. bridge missed camera poll -> fallback)
            esp_state.verdict_timeout_s = 0.05
            fb = esp_state.run_cycle(poll_interval_s=0.02)
            self.assertEqual(fb, "fallback")
            bridge.poll_main_once()
            self.assertEqual(len(sink.cycles), 2)
            self.assertEqual(sink.cycles[1]["outcome"], "fallback")
            self.assertEqual(len(sink.detections), 1)  # cycle exists without AI row

            bridge.stop()
            client.close()

    def test_mock_skip_limit_and_bridge_down_fallback(self) -> None:
        cam_state = MockCameraState()
        esp = MockMainEspState(
            verdict_timeout_s=0.15,
            max_skips=3,
            cam_requester=make_cam_requester(cam_state),
        )

        # 1. Bridge down (no verdict sent) -> fallback push after timeout
        self.assertEqual(esp.run_cycle(poll_interval_s=0.02), "fallback")

        # 2. Skip limit (3 consecutive SKIPs -> 3rd forces push)
        outcomes: list[str] = []
        for _ in range(3):
            holder: list[str] = []
            t = threading.Thread(target=lambda h=holder: h.append(esp.run_cycle(poll_interval_s=0.02)))
            t.start()
            for _ in range(40):
                st = cam_state.status_text()
                if st.startswith("READY:"):
                    cam_state.set_verdict(int(st.split(":")[1]), 0)
                    break
                time.sleep(0.01)
            t.join(timeout=3.0)
            outcomes.extend(holder)

        self.assertEqual(outcomes, ["skip", "skip", "forced_after_skips"])


if __name__ == "__main__":
    unittest.main()
