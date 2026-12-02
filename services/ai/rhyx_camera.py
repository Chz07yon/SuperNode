"""Client and RGB565 decoder for the TECH NOVA RHYX M21-45 camera web server.

Protocol observed on http://10.78.165.149/:
  - GET /status             -> "EMPTY" or "READY:<version>"
  - GET /frame?v=<version>  -> 320x240x2 (153,600) bytes big-endian RGB565
  - GET /viewed?v=<version> -> acknowledges frame receipt
  - GET /capture            -> triggers a manual capture
"""

from __future__ import annotations

import time
from typing import Tuple

import httpx
import numpy as np

FRAME_WIDTH = 320
FRAME_HEIGHT = 240
EXPECTED_BYTES = FRAME_WIDTH * FRAME_HEIGHT * 2


def decode_rgb565_to_bgr(raw_bytes: bytes) -> np.ndarray:
    """Decode 320x240 big-endian RGB565 buffer into an OpenCV BGR uint8 image."""
    if len(raw_bytes) != EXPECTED_BYTES:
        raise ValueError(
            f"Expected {EXPECTED_BYTES} bytes for 320x240 RGB565, got {len(raw_bytes)}"
        )

    pixels16 = np.frombuffer(raw_bytes, dtype=">u2").reshape((FRAME_HEIGHT, FRAME_WIDTH))
    r = ((pixels16 >> 11) & 0x1F).astype(np.uint16) * 255 // 31
    g = ((pixels16 >> 5) & 0x3F).astype(np.uint16) * 255 // 63
    b = (pixels16 & 0x1F).astype(np.uint16) * 255 // 31

    bgr = np.stack((b, g, r), axis=-1).astype(np.uint8)
    return bgr


class RhyxCameraClient:
    """Polls a RHYX M21-45 HTTP endpoint for RGB565 frames."""

    def __init__(self, base_url: str, timeout_s: float = 4.0) -> None:
        self.base_url = base_url.rstrip("/")
        self._client = httpx.Client(timeout=timeout_s)
        self.last_version: int = 0
        self.last_frame_bgr: np.ndarray | None = None
        self.last_status_text: str = "CONNECTING"
        self.last_capture_monotonic: float = 0.0

    @classmethod
    def is_rhyx_endpoint(cls, url: str) -> bool:
        try:
            resp = httpx.get(f"{url.rstrip('/')}/status", timeout=2.5)
            if resp.status_code != 200:
                return False
            text = resp.text.strip()
            return text == "EMPTY" or text.startswith("READY:")
        except Exception:
            return False

    def poll_frame(self) -> Tuple[bool, np.ndarray | None, str]:
        """Returns (camera_reachable, bgr_frame_or_none, status_text)."""
        try:
            resp = self._client.get(f"{self.base_url}/status")
            if resp.status_code != 200:
                self.last_status_text = f"HTTP {resp.status_code}"
                return False, None, self.last_status_text

            status_text = resp.text.strip()
            self.last_status_text = status_text

            if status_text.startswith("READY:"):
                version_str = status_text.split(":", 1)[1].strip()
                version = int(version_str)
                if version != self.last_version:
                    frame_resp = self._client.get(
                        f"{self.base_url}/frame", params={"v": version}
                    )
                    if frame_resp.status_code == 200 and len(frame_resp.content) == EXPECTED_BYTES:
                        bgr = decode_rgb565_to_bgr(frame_resp.content)
                        self.last_frame_bgr = bgr
                        self.last_version = version
                        self.last_capture_monotonic = time.monotonic()
                        # Acknowledge receipt cleanly (non-fatal if ack drops)
                        try:
                            self._client.get(
                                f"{self.base_url}/viewed", params={"v": version}
                            )
                        except Exception:
                            pass
                        return True, bgr, f"READY:{version}"

            # Even when STATUS is EMPTY, camera is online; return last frame if available
            return True, self.last_frame_bgr, status_text
        except Exception as exc:
            self.last_status_text = f"OFFLINE ({exc})"
            return False, None, self.last_status_text

    def trigger_capture(self) -> Tuple[bool, str]:
        try:
            resp = self._client.get(f"{self.base_url}/capture")
            return resp.status_code == 200, resp.text.strip()
        except Exception as exc:
            return False, str(exc)

    def close(self) -> None:
        self._client.close()
