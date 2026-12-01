"""Local Bridge Service: polls Main ESP32 + ESP32-CAM, runs Detector, writes Supabase metadata.

The browser never contacts either ESP32 directly.
The bridge never calls /capture or /delete on the camera (Main ESP32 owns those).
"""

from __future__ import annotations

import json
import re
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

try:
    from .detector import (
        BaseDetector,
        DetectionOutput,
        NullDetector,
        VerdictConfig,
        load_active_detector,
    )
    from .ephemeral_store import DEFAULT_JANITOR_TTL_SECONDS, EphemeralFrameStore
    from .image_codec import FRAME_BYTES, decode_rgb565_qvga
    from .supabase_sink import SupabaseBridgeSink
    from .vision import AiThresholds, NormalizedRoi, parse_roi, parse_thresholds
except ImportError:
    from detector import (
        BaseDetector,
        DetectionOutput,
        NullDetector,
        VerdictConfig,
        load_active_detector,
    )
    from ephemeral_store import DEFAULT_JANITOR_TTL_SECONDS, EphemeralFrameStore
    from image_codec import FRAME_BYTES, decode_rgb565_qvga
    from supabase_sink import SupabaseBridgeSink
    from vision import AiThresholds, NormalizedRoi, parse_roi, parse_thresholds

READY_RE = re.compile(r"READY\s*:\s*(\d+)", re.IGNORECASE)


def parse_camera_ready_version(raw_status: str) -> tuple[str, int | None]:
    """Parse camera /status text or JSON for READY:<n>."""
    txt = raw_status.strip()
    if txt.startswith("{"):
        try:
            obj = json.loads(txt)
            state_str = str(obj.get("state") or obj.get("status") or "")
            m = READY_RE.search(state_str)
            if m:
                return state_str, int(m.group(1))
            if state_str.upper() == "READY" and obj.get("frame_version") is not None:
                return f"READY:{obj['frame_version']}", int(obj["frame_version"])
            return state_str or txt, None
        except Exception:
            pass
    m = READY_RE.search(txt)
    if m:
        return txt, int(m.group(1))
    return txt, None


def compute_backdated_timestamp(
    *,
    poll_now: datetime,
    status_uptime_ms: int | None,
    reading_uptime_ms: int | None,
) -> str:
    """Back-calculate created_at for catch-up readings using device_uptime_ms difference."""
    if (
        status_uptime_ms is not None
        and reading_uptime_ms is not None
        and status_uptime_ms >= reading_uptime_ms
    ):
        delta_ms = status_uptime_ms - reading_uptime_ms
        return (poll_now - timedelta(milliseconds=delta_ms)).isoformat()
    return poll_now.isoformat()


def resolve_collect_mode(settings_val: str | None, env_val: str | None) -> bool:
    """Safe default OFF; explicit setting or env ON enables local /dataset/raw capture."""
    for candidate in (settings_val, env_val):
        if candidate is not None and candidate.strip() != "":
            return candidate.strip().upper() in ("1", "TRUE", "ON", "YES")
    return False


def resolve_janitor_ttl(settings_val: str | None) -> float:
    if settings_val and settings_val.strip():
        try:
            parsed = float(settings_val.strip())
            if parsed > 0:
                return parsed
        except ValueError:
            pass
    return DEFAULT_JANITOR_TTL_SECONDS


@dataclass
class DeviceHealth:
    online: bool = False
    consecutive_failures: int = 0
    next_retry_mono: float = 0.0
    last_ok_at: str | None = None
    last_error: str | None = None

    def record_ok(self) -> None:
        self.online = True
        self.consecutive_failures = 0
        self.next_retry_mono = 0.0
        self.last_ok_at = datetime.now(timezone.utc).isoformat()
        self.last_error = None

    def record_error(self, err: str, now_mono: float) -> None:
        self.online = False
        self.consecutive_failures += 1
        backoff = min(15.0, float(2 ** min(self.consecutive_failures - 1, 4)))
        self.next_retry_mono = now_mono + backoff
        self.last_error = err


class BridgeService:
    def __init__(
        self,
        *,
        node_id: str,
        main_esp_url: str,
        camera_url: str,
        models_active_dir: Path,
        sink: SupabaseBridgeSink,
        store: EphemeralFrameStore | None = None,
        collect_mode_env: str = "OFF",
        main_poll_s: float = 2.0,
        camera_poll_s: float = 0.5,
        source: str = "hardware",
        http_client: httpx.Client | None = None,
    ) -> None:
        self.node_id = node_id
        self.main_esp_url = main_esp_url.rstrip("/")
        self.camera_url = camera_url.rstrip("/")
        self.models_active_dir = models_active_dir
        self.sink = sink
        self.collect_mode_env = collect_mode_env
        self.main_poll_s = main_poll_s
        self.camera_poll_s = camera_poll_s
        self.source = source

        self._client = http_client or httpx.Client(timeout=2.5)
        self._owns_client = http_client is None
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._main_thread: threading.Thread | None = None
        self._cam_thread: threading.Thread | None = None

        self.purge_failures: list[str] = []
        self.store = store or EphemeralFrameStore(on_purge_failure=self._on_purge_failure)

        self.main_health = DeviceHealth()
        self.camera_health = DeviceHealth()

        self.detector: BaseDetector = NullDetector()
        self.detector_detail: str = "Initializing..."

        self._last_boot_id: str | None = None
        self._last_seq: int = 0
        self._seen_boot_seqs: set[tuple[str, int]] = set()
        self._last_frame_version_handled: int | None = None
        self._recorded_done_cycles: set[str] = set()
        self._active_cycle_id: str | None = None
        self._last_main_status: dict[str, Any] | None = None
        self._last_cycle_summary: dict[str, Any] | None = None

        self._settings_map: dict[str, str | None] = {}
        self._last_settings_sync: float = 0.0
        self._last_heartbeat_mono: float = 0.0
        self._last_janitor_mono: float = 0.0

        self._primary_roi: NormalizedRoi | None = None
        self._secondary_roi: NormalizedRoi | None = None
        self._thresholds = AiThresholds()
        self._verdict_cfg = VerdictConfig()

    def _on_purge_failure(self, cycle_id: str, msg: str) -> None:
        with self._lock:
            self.purge_failures.append(f"{cycle_id}: {msg}")
            self.purge_failures = self.purge_failures[-10:]

    def reload_model(self) -> dict[str, Any]:
        detector, detail = load_active_detector(self.models_active_dir)
        with self._lock:
            self.detector = detector
            self.detector_detail = detail
        print(f"[BRIDGE][MODEL] {detail} (version={detector.model_version})")
        return {
            "model_connected": detector.model_connected,
            "model_version": detector.model_version,
            "detail": detail,
        }

    def sync_settings(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and (now - self._last_settings_sync) < 10.0:
            return
        self._last_settings_sync = now
        smap = self.sink.fetch_settings()
        if not smap:
            return
        with self._lock:
            self._settings_map = smap
            self._primary_roi = parse_roi(smap.get("roi_primary_zone"))
            self._secondary_roi = parse_roi(smap.get("roi_secondary_zone"))
            self._thresholds = parse_thresholds(smap)
            self._verdict_cfg = self._parse_verdict_cfg(smap)

    @staticmethod
    def _parse_verdict_cfg(smap: dict[str, str | None]) -> VerdictConfig:
        def _opt_int(key: str) -> int | None:
            raw = smap.get(key)
            if not raw or not raw.strip():
                return None
            try:
                return int(float(raw.strip()))
            except ValueError:
                return None

        def _opt_float(key: str) -> float | None:
            raw = smap.get(key)
            if not raw or not raw.strip():
                return None
            try:
                return float(raw.strip())
            except ValueError:
                return None

        return VerdictConfig(
            min_object_count=_opt_int("min_object_count"),
            min_coverage_pct=_opt_float("min_coverage_pct"),
            min_confidence=_opt_float("min_confidence"),
        )

    def poll_main_once(self, now_dt: datetime | None = None) -> dict[str, Any] | None:
        """Poll MAIN_ESP_URL /status, catch up /readings?since=<seq>, record cycle outcomes & purges."""
        now_mono = time.monotonic()
        if not self.main_esp_url:
            self.main_health.record_error("MAIN_ESP_URL unset", now_mono)
            return None
        if now_mono < self.main_health.next_retry_mono:
            return None

        poll_now = now_dt or datetime.now(timezone.utc)
        try:
            resp = self._client.get(f"{self.main_esp_url}/status")
            resp.raise_for_status()
            status = resp.json()
            self.main_health.record_ok()
        except Exception as exc:
            self.main_health.record_error(str(exc), now_mono)
            return None

        boot_id = str(status.get("boot_id") or "boot-0")
        seq = int(status.get("seq") or 0)
        status_uptime_ms = (
            int(status["device_uptime_ms"])
            if status.get("device_uptime_ms") is not None
            else None
        )
        cycle_id = status.get("cycle_id")
        cycle_state = str(status.get("cycle_state") or "idle").lower()

        with self._lock:
            if self._last_boot_id is not None and boot_id != self._last_boot_id:
                print(
                    f"[BRIDGE][ESP] Boot ID changed ({self._last_boot_id} -> {boot_id}); resetting seq cursor."
                )
                self._last_seq = 0
                self._seen_boot_seqs.clear()
                self._last_frame_version_handled = None
            self._last_boot_id = boot_id
            since_seq = self._last_seq
            self._last_main_status = status
            if cycle_id and cycle_state != "done":
                self._active_cycle_id = str(cycle_id)

        # Catch up any readings >= since_seq
        readings_to_insert: list[dict[str, Any]] = []
        max_seq_seen = since_seq
        try:
            r_resp = self._client.get(
                f"{self.main_esp_url}/readings",
                params={"since": str(since_seq)},
            )
            if r_resp.status_code < 300:
                payload = r_resp.json()
                raw_list = (
                    payload.get("readings", [])
                    if isinstance(payload, dict)
                    else payload
                    if isinstance(payload, list)
                    else []
                )
                for item in raw_list:
                    r_seq = int(item["seq"])
                    key = (boot_id, r_seq)
                    if key in self._seen_boot_seqs:
                        continue
                    r_uptime = (
                        int(item["device_uptime_ms"])
                        if item.get("device_uptime_ms") is not None
                        else status_uptime_ms
                    )
                    created_iso = compute_backdated_timestamp(
                        poll_now=poll_now,
                        status_uptime_ms=status_uptime_ms,
                        reading_uptime_ms=r_uptime,
                    )
                    readings_to_insert.append(
                        {
                            "node_id": self.node_id,
                            "reading_seq": r_seq,
                            "boot_id": boot_id,
                            "cycle_id": item.get("cycle_id") or cycle_id,
                            "device_uptime_ms": r_uptime,
                            "ultrasonic_cm": item.get("ultrasonic_cm"),
                            "uptime_s": int((r_uptime or 0) // 1000),
                            "wifi_rssi": item.get("rssi", status.get("rssi")),
                            "fw": status.get("fw"),
                            "source": self.source,
                            "created_at": created_iso,
                        }
                    )
                    max_seq_seen = max(max_seq_seen, r_seq)
        except Exception:
            pass

        # Fallback: if /readings endpoint yielded nothing new while /status seq advanced
        if not readings_to_insert and seq > since_seq and (boot_id, seq) not in self._seen_boot_seqs:
            readings_to_insert.append(
                {
                    "node_id": self.node_id,
                    "reading_seq": seq,
                    "boot_id": boot_id,
                    "cycle_id": cycle_id,
                    "device_uptime_ms": status_uptime_ms,
                    "ultrasonic_cm": status.get("ultrasonic_cm"),
                    "uptime_s": int((status_uptime_ms or 0) // 1000),
                    "wifi_rssi": status.get("rssi"),
                    "fw": status.get("fw"),
                    "source": self.source,
                    "created_at": poll_now.isoformat(),
                }
            )
            max_seq_seen = max(max_seq_seen, seq)

        if readings_to_insert:
            ok = self.sink.insert_readings(readings_to_insert)
            if ok:
                with self._lock:
                    for row in readings_to_insert:
                        self._seen_boot_seqs.add((boot_id, int(row["reading_seq"])))
                    self._last_seq = max(self._last_seq, max_seq_seen)

        # Record cycle outcome & purge transient frame when cycle_state == 'done'
        if cycle_id and cycle_state == "done" and str(cycle_id) not in self._recorded_done_cycles:
            outcome = str(status.get("last_outcome") or "push").lower()
            if outcome not in ("push", "skip", "fallback", "forced_after_skips"):
                outcome = "push"
            skip_count = int(status.get("skip_count") or 0)
            started_iso = compute_backdated_timestamp(
                poll_now=poll_now,
                status_uptime_ms=status_uptime_ms,
                reading_uptime_ms=status.get("cycle_started_uptime_ms"),
            )
            finished_iso = compute_backdated_timestamp(
                poll_now=poll_now,
                status_uptime_ms=status_uptime_ms,
                reading_uptime_ms=status.get("cycle_finished_uptime_ms"),
            )
            self.sink.upsert_cycle(
                cycle_id=str(cycle_id),
                boot_id=boot_id,
                outcome=outcome,
                skip_count=skip_count,
                started_at=started_iso,
                finished_at=finished_iso,
                source=self.source,
            )
            self._recorded_done_cycles.add(str(cycle_id))
            self._purge_cycle_image(str(cycle_id))
            with self._lock:
                self._last_cycle_summary = {
                    **(self._last_cycle_summary or {}),
                    "cycle_id": str(cycle_id),
                    "outcome": outcome,
                    "skip_count": skip_count,
                    "finished_at": finished_iso,
                }

        return status

    def _purge_cycle_image(self, cycle_id: str) -> None:
        if not self.store.has_cycle(cycle_id):
            return
        purged_at = self.store.purge_cycle(cycle_id)
        if purged_at is None:
            self._on_purge_failure(cycle_id, "Transient frame purge returned None")
            return
        ok = self.sink.mark_detection_purged(cycle_id, purged_at)
        if not ok:
            self._on_purge_failure(cycle_id, "Failed updating ai_detections.image_purged_at")
        with self._lock:
            if self._last_cycle_summary and self._last_cycle_summary.get("cycle_id") == cycle_id:
                self._last_cycle_summary["image_purged_at"] = purged_at

    def poll_camera_once(self) -> DetectionOutput | None:
        """Poll CAMERA_URL /status; on READY:<n> fetch /frame, decode RGB565, run detector, send /verdict."""
        now_mono = time.monotonic()
        if not self.camera_url:
            self.camera_health.record_error("CAMERA_URL unset", now_mono)
            return None
        if now_mono < self.camera_health.next_retry_mono:
            return None

        try:
            s_resp = self._client.get(f"{self.camera_url}/status")
            s_resp.raise_for_status()
            self.camera_health.record_ok()
        except Exception as exc:
            self.camera_health.record_error(str(exc), now_mono)
            return None

        _, frame_version = parse_camera_ready_version(s_resp.text)
        if frame_version is None:
            return None

        with self._lock:
            if frame_version == self._last_frame_version_handled:
                return None
            last_main = self._last_main_status or {}
            last_state = str(last_main.get("cycle_state") or "idle").lower()
            cycle_id = last_main.get("cycle_id") if last_state in ("capturing", "awaiting_verdict", "servo_moving") else None

        # Refresh main ESP /status if camera became READY before the 2s main poll saw the new cycle_id
        if not cycle_id and self.main_esp_url:
            try:
                m_resp = self._client.get(f"{self.main_esp_url}/status")
                if m_resp.status_code < 300:
                    m_status = m_resp.json()
                    with self._lock:
                        self._last_main_status = m_status
                    cycle_id = m_status.get("cycle_id")
            except Exception:
                pass

        with self._lock:
            if not cycle_id:
                cycle_id = self._active_cycle_id or f"{self._last_boot_id or 'cam'}-v{frame_version}"
            detector = self.detector
            primary_roi = self._primary_roi
            secondary_roi = self._secondary_roi
            thresholds = self._thresholds
            verdict_cfg = self._verdict_cfg
            collect_mode = resolve_collect_mode(
                self._settings_map.get("collect_mode"),
                self.collect_mode_env,
            )

        t_start = time.monotonic()
        try:
            f_resp = self._client.get(f"{self.camera_url}/frame")
            f_resp.raise_for_status()
            raw_bytes = f_resp.content
            if len(raw_bytes) != FRAME_BYTES:
                raise ValueError(
                    f"Unexpected /frame byte length {len(raw_bytes)} (expected {FRAME_BYTES})"
                )
            bgr_frame = decode_rgb565_qvga(raw_bytes)
        except Exception as exc:
            print(f"[BRIDGE][CAM] Frame fetch/decode error for v={frame_version}: {exc}")
            return None

        self.store.register_frame(
            cycle_id=str(cycle_id),
            frame_version=frame_version,
            raw_bytes=raw_bytes,
            bgr_frame=bgr_frame,
            collect_mode=collect_mode,
        )

        out = detector.detect(
            bgr_frame,
            primary_roi=primary_roi,
            secondary_roi=secondary_roi,
            thresholds=thresholds,
            verdict_cfg=verdict_cfg,
        )
        latency_ms = int(round((time.monotonic() - t_start) * 1000.0))

        # Send verdict to camera (retry once)
        push_flag = "1" if out.verdict_for_esp == "PUSH" else "0"
        verdict_sent = False
        for attempt in range(2):
            try:
                v_resp = self._client.get(
                    f"{self.camera_url}/verdict",
                    params={"v": str(frame_version), "push": push_flag},
                )
                if v_resp.status_code < 300:
                    verdict_sent = True
                    break
                if v_resp.status_code == 409:
                    print(f"[BRIDGE][CAM] /verdict 409 stale frame v={frame_version}")
                    break
            except Exception as exc:
                print(f"[BRIDGE][CAM] /verdict attempt {attempt + 1} failed: {exc}")
                time.sleep(0.15)

        total_ms = int(round((time.monotonic() - t_start) * 1000.0))
        print(
            f"[BRIDGE][CAM] cycle={cycle_id} v={frame_version} model={out.model_version} "
            f"esp_verdict={out.verdict_for_esp} reason={out.verdict_reason} "
            f"sent={verdict_sent} latency={total_ms}ms"
        )

        self.sink.write_detection(
            cycle_id=str(cycle_id),
            frame_version=frame_version,
            model_version=out.model_version,
            top_label=out.top_label,
            top_confidence=out.top_confidence,
            boxes=[b.to_dict() for b in out.boxes],
            counts=out.counts,
            total_count=out.object_count,
            overall_coverage_pct=out.overall_coverage_pct,
            primary_zone_coverage_pct=out.primary_zone_coverage_pct,
            secondary_zone_coverage_pct=out.secondary_zone_coverage_pct,
            accumulation_level=out.accumulation_level,
            verdict=out.db_verdict,
            verdict_reason=out.verdict_reason,
            latency_ms=latency_ms,
            source=self.source,
        )

        with self._lock:
            self._last_frame_version_handled = frame_version
            self._last_cycle_summary = {
                "cycle_id": str(cycle_id),
                "frame_version": frame_version,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "model_connected": out.model_connected,
                "model_version": out.model_version,
                "object_count": out.object_count,
                "counts": out.counts,
                "overall_coverage_pct": out.overall_coverage_pct,
                "accumulation_level": out.accumulation_level,
                "verdict": out.db_verdict,
                "verdict_reason": out.verdict_reason,
                "latency_ms": total_ms,
                "image_purged_at": None,
            }
        return out

    def run_janitor_once(self) -> list[str]:
        ttl = resolve_janitor_ttl(self._settings_map.get("janitor_ttl_seconds"))
        purged = self.store.run_janitor(ttl_seconds=ttl)
        for cid in purged:
            self.sink.mark_detection_purged(cid, datetime.now(timezone.utc).isoformat())
        return purged

    def publish_heartbeat(self) -> None:
        status = self.get_status()
        self.sink.upsert_setting(
            "bridge_heartbeat",
            json.dumps(status),
            "Live bridge heartbeat & device reachability snapshot.",
            source=self.source,
        )

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            collect_mode = resolve_collect_mode(
                self._settings_map.get("collect_mode"),
                self.collect_mode_env,
            )
            return {
                "node_id": self.node_id,
                "bridge_online": True,
                "last_beat": datetime.now(timezone.utc).isoformat(),
                "main_esp_online": self.main_health.online,
                "main_esp_last_ok_at": self.main_health.last_ok_at,
                "main_esp_error": self.main_health.last_error,
                "camera_online": self.camera_health.online,
                "camera_last_ok_at": self.camera_health.last_ok_at,
                "camera_error": self.camera_health.last_error,
                "model_connected": self.detector.model_connected,
                "model_version": self.detector.model_version,
                "detector_detail": self.detector_detail,
                "collect_mode": collect_mode,
                "active_ephemeral_frames": self.store.active_count(),
                "purge_failures": list(self.purge_failures),
                "last_cycle": self._last_cycle_summary,
                "boot_id": self._last_boot_id,
                "last_seq": self._last_seq,
            }

    def start(self) -> None:
        self.store.cleanup_startup()
        self.sink.check_legacy_storage_buckets()
        self.reload_model()
        self.sync_settings(force=True)
        self._stop_event.clear()
        self._main_thread = threading.Thread(target=self._main_loop, daemon=True)
        self._cam_thread = threading.Thread(target=self._camera_loop, daemon=True)
        self._main_thread.start()
        self._cam_thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._main_thread:
            self._main_thread.join(timeout=3.0)
        if self._cam_thread:
            self._cam_thread.join(timeout=3.0)
        if self._owns_client:
            self._client.close()
        self.sink.close()

    def _main_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.sync_settings(force=False)
                self.poll_main_once()
                now_mono = time.monotonic()
                if now_mono - self._last_janitor_mono >= 10.0:
                    self._last_janitor_mono = now_mono
                    self.run_janitor_once()
                if now_mono - self._last_heartbeat_mono >= 5.0:
                    self._last_heartbeat_mono = now_mono
                    self.publish_heartbeat()
            except Exception as exc:
                print(f"[BRIDGE][MAIN] Loop error: {exc}")
            self._stop_event.wait(self.main_poll_s)

    def _camera_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.poll_camera_once()
            except Exception as exc:
                print(f"[BRIDGE][CAM] Loop error: {exc}")
            self._stop_event.wait(self.camera_poll_s)
