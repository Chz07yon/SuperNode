"""Ephemeral frame storage, cycle-done purge, TTL janitor, and local COLLECT_MODE saver.

Images are kept in memory during normal operation (never written to disk when COLLECT_MODE is OFF,
and never uploaded to Supabase Storage).
"""

from __future__ import annotations

import shutil
import tempfile
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

DEFAULT_JANITOR_TTL_SECONDS = 60.0


@dataclass
class EphemeralFrameEntry:
    cycle_id: str
    frame_version: int
    raw_bytes: bytes
    created_mono: float
    created_at_iso: str
    temp_file: Path | None = None


class EphemeralFrameStore:
    def __init__(
        self,
        *,
        temp_dir: Path | None = None,
        dataset_raw_dir: Path | None = None,
        on_purge_failure: Callable[[str, str], None] | None = None,
    ) -> None:
        self.temp_dir = temp_dir or (Path(tempfile.gettempdir()) / "tech_nova_bridge_frames")
        self.dataset_raw_dir = dataset_raw_dir or Path("dataset/raw")
        self.on_purge_failure = on_purge_failure
        self._lock = threading.Lock()
        self._active: dict[str, EphemeralFrameEntry] = {}

    def cleanup_startup(self) -> int:
        """Delete any leftover files in the bridge temp folder at startup."""
        removed = 0
        if not self.temp_dir.exists():
            return 0
        for child in list(self.temp_dir.iterdir()):
            try:
                if child.is_dir():
                    shutil.rmtree(child)
                else:
                    child.unlink()
                removed += 1
            except Exception as exc:
                print(f"[JANITOR][ERROR] Startup cleanup failed for {child}: {exc}")
                if self.on_purge_failure:
                    self.on_purge_failure("startup", f"Startup cleanup failed for {child}: {exc}")
        return removed

    def register_frame(
        self,
        *,
        cycle_id: str,
        frame_version: int,
        raw_bytes: bytes,
        bgr_frame: np.ndarray,
        collect_mode: bool,
        session_name: str | None = None,
    ) -> Path | None:
        """Store transient copy in memory; write to /dataset/raw ONLY when collect_mode is True."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            self._active[cycle_id] = EphemeralFrameEntry(
                cycle_id=cycle_id,
                frame_version=frame_version,
                raw_bytes=raw_bytes,
                created_mono=time.monotonic(),
                created_at_iso=now_iso,
            )

        if not collect_mode:
            return None

        session = session_name or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        out_dir = self.dataset_raw_dir / session
        out_dir.mkdir(parents=True, exist_ok=True)
        safe_cycle = cycle_id.replace("/", "_").replace("\\", "_")
        out_path = out_dir / f"cycle_{safe_cycle}_v{frame_version}.png"
        ok, png_buf = cv2.imencode(".png", bgr_frame)
        if ok:
            out_path.write_bytes(png_buf.tobytes())
            return out_path
        return None

    def purge_cycle(self, cycle_id: str) -> str | None:
        """Purge the bridge's transient copy for cycle_id and return ISO purged timestamp."""
        with self._lock:
            entry = self._active.pop(cycle_id, None)

        if entry is None:
            return None

        try:
            if entry.temp_file is not None and entry.temp_file.exists():
                entry.temp_file.unlink()
            return datetime.now(timezone.utc).isoformat()
        except Exception as exc:
            msg = f"Failed to purge ephemeral frame for cycle {cycle_id}: {exc}"
            print(f"[PURGE][ERROR] {msg}")
            if self.on_purge_failure:
                self.on_purge_failure(cycle_id, msg)
            return None

    def run_janitor(
        self,
        ttl_seconds: float | None = None,
        *,
        now_mono: float | None = None,
        now_epoch: float | None = None,
    ) -> list[str]:
        """Remove any in-memory or temp-dir leftovers older than ttl_seconds (safe default 60s)."""
        ttl = ttl_seconds if (ttl_seconds is not None and ttl_seconds > 0) else DEFAULT_JANITOR_TTL_SECONDS
        mono_now = now_mono if now_mono is not None else time.monotonic()
        epoch_now = now_epoch if now_epoch is not None else time.time()

        purged_cycles: list[str] = []
        with self._lock:
            expired_ids = [
                cid
                for cid, entry in self._active.items()
                if (mono_now - entry.created_mono) >= ttl
            ]
        for cid in expired_ids:
            if self.purge_cycle(cid) is not None:
                purged_cycles.append(cid)

        if self.temp_dir.exists():
            for child in list(self.temp_dir.iterdir()):
                try:
                    age = epoch_now - child.stat().st_mtime
                    if age >= ttl:
                        if child.is_dir():
                            shutil.rmtree(child)
                        else:
                            child.unlink()
                        purged_cycles.append(child.name)
                except Exception as exc:
                    msg = f"Janitor failed removing stale temp artifact {child}: {exc}"
                    print(f"[JANITOR][ERROR] {msg}")
                    if self.on_purge_failure:
                        self.on_purge_failure(child.name, msg)

        return purged_cycles

    def active_count(self) -> int:
        with self._lock:
            return len(self._active)

    def has_cycle(self, cycle_id: str) -> bool:
        with self._lock:
            return cycle_id in self._active
