"""Mock ESP32-CAM HTTP server implementing /capture, /status, /frame, /delete, /verdict, /verdict-status.

Produces a valid 153,600-byte big-endian RGB565 QVGA (320x240) frame so the bridge
service and firmware cycle logic can be tested without real camera hardware.
"""

from __future__ import annotations

import argparse
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from services.ai.image_codec import FRAME_HEIGHT, FRAME_WIDTH, encode_bgr_to_rgb565_be


def build_test_rgb565_frame(frame_version: int = 1) -> bytes:
    """Create a deterministic 320x240 BGR test pattern encoded as big-endian RGB565 (153,600 bytes)."""
    bgr = np.zeros((FRAME_HEIGHT, FRAME_WIDTH, 3), dtype=np.uint8)
    bgr[:, :] = (35, 25, 18)  # dark channel background
    # Colored test bands & simulated debris patch shifting slightly by frame_version
    bgr[20:60, 20:100] = (0, 0, 255)      # pure red block
    bgr[20:60, 110:190] = (0, 255, 0)     # pure green block
    bgr[20:60, 200:280] = (255, 0, 0)     # pure blue block
    offset = (frame_version * 12) % 80
    bgr[100:180, 60 + offset : 160 + offset] = (40, 180, 240)
    return encode_bgr_to_rgb565_be(bgr)


class MockCameraState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.frame_version: int = 0
        self.frame_pending: bool = False
        self.frame_bytes: bytes = build_test_rgb565_frame(1)
        self.verdict: str = "PENDING"  # PENDING | PUSH:<n> | SKIP:<n>

    def capture(self) -> int:
        with self.lock:
            self.frame_version += 1
            self.frame_pending = True
            self.frame_bytes = build_test_rgb565_frame(self.frame_version)
            self.verdict = "PENDING"
            return self.frame_version

    def delete(self) -> None:
        with self.lock:
            self.frame_pending = False
            self.verdict = "PENDING"

    def status_text(self) -> str:
        with self.lock:
            if self.frame_pending:
                return f"READY:{self.frame_version}"
            return "IDLE"

    def get_frame(self) -> bytes | None:
        with self.lock:
            if not self.frame_pending:
                return None
            return self.frame_bytes

    def set_verdict(self, version: int, push: int) -> tuple[int, str]:
        with self.lock:
            if not self.frame_pending or version != self.frame_version:
                return 409, f"STALE_OR_NO_FRAME (current={self.frame_version}, pending={self.frame_pending})"
            self.verdict = f"{'PUSH' if push == 1 else 'SKIP'}:{version}"
            return 200, self.verdict

    def get_verdict_status(self) -> str:
        with self.lock:
            return self.verdict


def create_mock_camera_server(
    host: str = "127.0.0.1",
    port: int = 8149,
    state: MockCameraState | None = None,
) -> tuple[ThreadingHTTPServer, MockCameraState]:
    cam = state or MockCameraState()

    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: bytes | str, content_type: str = "text/plain") -> None:
            raw = body.encode("utf-8") if isinstance(body, str) else body
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)

            if parsed.path == "/status":
                self._send(200, cam.status_text())
            elif parsed.path == "/capture":
                v = cam.capture()
                self._send(200, f"CAPTURED:{v}")
            elif parsed.path == "/frame":
                frame = cam.get_frame()
                if frame is None:
                    self._send(404, "NO_FRAME")
                else:
                    self._send(200, frame, "application/octet-stream")
            elif parsed.path == "/delete":
                cam.delete()
                self._send(200, "DELETED")
            elif parsed.path == "/verdict":
                try:
                    v = int((qs.get("v") or [""])[0])
                    push = int((qs.get("push") or [""])[0])
                    if push not in (0, 1):
                        raise ValueError("push must be 0 or 1")
                except ValueError:
                    self._send(400, "BAD_ARGS")
                    return
                code, msg = cam.set_verdict(v, push)
                self._send(code, msg)
            elif parsed.path == "/verdict-status":
                self._send(200, cam.get_verdict_status())
            else:
                self._send(404, "NOT_FOUND")

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer((host, port), Handler)
    return server, cam


def main() -> None:
    parser = argparse.ArgumentParser(description="Mock ESP32-CAM HTTP server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8149)
    parser.add_argument("--ready", action="store_true", help="Pre-trigger one capture at startup")
    args = parser.parse_args()

    server, cam = create_mock_camera_server(args.host, args.port)
    if args.ready:
        cam.capture()
    print(f"[MOCK_CAMERA] Listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("[MOCK_CAMERA] Stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
