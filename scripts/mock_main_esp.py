"""Mock Main ESP32 HTTP server implementing /status, /readings?since=<seq>, boot_id, and cycle state machine.

Simulates ultrasonic sampling, 50-item RAM ring buffer, reboot sequence reset with new boot_id,
camera /capture -> /verdict-status polling -> push/skip/fallback/forced_after_skips, and /delete.
"""

from __future__ import annotations

import argparse
import json
import secrets
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse


class MockMainEspState:
    def __init__(
        self,
        *,
        node_id: str = "node-01",
        camera_url: str = "http://127.0.0.1:8149",
        verdict_timeout_s: float = 10.0,
        max_skips: int = 3,
        cam_requester: Any | None = None,
    ) -> None:
        self.lock = threading.Lock()
        self.node_id = node_id
        self.camera_url = camera_url.rstrip("/")
        self.verdict_timeout_s = verdict_timeout_s
        self.max_skips = max_skips
        self._cam_requester = cam_requester

        self.boot_id: str = secrets.token_hex(4)
        self.started_mono: float = time.monotonic()
        self.seq: int = 0
        self.ring: deque[dict[str, Any]] = deque(maxlen=50)

        self.ultrasonic_cm: float | None = 18.0
        self.armed: bool = True
        self.detection_started: bool = False
        self.cycle_num: int = 0
        self.cycle_id: str | None = None
        self.cycle_state: str = "idle"  # idle | capturing | awaiting_verdict | servo_moving | done
        self.last_verdict: str = "NONE"
        self.last_outcome: str = "none"
        self.skip_count: int = 0
        self.cycle_started_uptime_ms: int | None = None
        self.cycle_finished_uptime_ms: int | None = None
        self.rssi: int = -56
        self.fw: str = "mock-main-1.1.0"

    def uptime_ms(self) -> int:
        return int((time.monotonic() - self.started_mono) * 1000.0)

    def reboot(self) -> str:
        """Simulate an ESP32 reboot: new random boot_id and RAM seq restarts at 0."""
        with self.lock:
            self.boot_id = secrets.token_hex(4)
            self.started_mono = time.monotonic()
            self.seq = 0
            self.ring.clear()
            self.armed = True
            self.detection_started = False
            self.cycle_num = 0
            self.cycle_id = None
            self.cycle_state = "idle"
            self.skip_count = 0
            return self.boot_id

    def emit_reading(self, ultrasonic_cm: float | None = None) -> dict[str, Any]:
        with self.lock:
            if ultrasonic_cm is not None:
                self.ultrasonic_cm = ultrasonic_cm
            self.seq += 1
            up_ms = self.uptime_ms()
            if self.ultrasonic_cm is not None and self.ultrasonic_cm > 7.0:
                self.armed = True
                self.detection_started = False
            elif self.ultrasonic_cm is not None and self.ultrasonic_cm <= 7.0 and self.armed:
                self.detection_started = True
            item = {
                "seq": self.seq,
                "ultrasonic_cm": self.ultrasonic_cm,
                "device_uptime_ms": up_ms,
                "cycle_id": self.cycle_id,
                "rssi": self.rssi,
            }
            self.ring.append(item)
            return dict(item)

    def _cam_get(self, path: str, timeout: float = 1.5) -> str:
        if self._cam_requester is not None:
            return str(self._cam_requester(path)).strip()
        with urllib.request.urlopen(f"{self.camera_url}{path}", timeout=timeout) as resp:
            return resp.read().decode("utf-8").strip()

    def run_cycle(self, *, poll_interval_s: float = 0.25) -> str:
        """Execute one capture -> waitForVerdict -> servo/skip/fallback -> done cycle."""
        with self.lock:
            self.cycle_num += 1
            cid = f"{self.boot_id}-{self.cycle_num}"
            self.cycle_id = cid
            self.cycle_state = "capturing"
            self.cycle_started_uptime_ms = self.uptime_ms()
            self.cycle_finished_uptime_ms = None

        try:
            self._cam_get("/capture")
        except Exception:
            # Camera unreachable -> fallback push
            with self.lock:
                self.cycle_state = "servo_moving"
                self.last_verdict = "FALLBACK"
                self.last_outcome = "fallback"
                self.skip_count = 0
                self.armed = False
                self.cycle_finished_uptime_ms = self.uptime_ms()
                self.cycle_state = "done"
            return "fallback"

        with self.lock:
            self.cycle_state = "awaiting_verdict"

        deadline = time.monotonic() + self.verdict_timeout_s
        verdict_decision: str | None = None
        while time.monotonic() < deadline:
            try:
                v_status = self._cam_get("/verdict-status")
                if v_status.startswith("PUSH:"):
                    verdict_decision = "PUSH"
                    break
                if v_status.startswith("SKIP:"):
                    verdict_decision = "SKIP"
                    break
            except Exception:
                pass
            time.sleep(poll_interval_s)

        if verdict_decision == "SKIP":
            with self.lock:
                self.skip_count += 1
                forced = self.skip_count >= self.max_skips
                if forced:
                    self.cycle_state = "servo_moving"
                    self.last_verdict = "FORCED"
                    self.last_outcome = "forced_after_skips"
                    self.skip_count = 0
                    self.armed = False
                else:
                    self.last_verdict = "SKIP"
                    self.last_outcome = "skip"
                    self.armed = True
            try:
                self._cam_get("/delete")
            except Exception:
                pass
            with self.lock:
                self.cycle_finished_uptime_ms = self.uptime_ms()
                self.cycle_state = "done"
                return self.last_outcome

        if verdict_decision == "PUSH":
            with self.lock:
                self.cycle_state = "servo_moving"
                self.last_verdict = "PUSH"
                self.last_outcome = "push"
                self.skip_count = 0
                self.armed = False
        else:
            with self.lock:
                self.cycle_state = "servo_moving"
                self.last_verdict = "FALLBACK"
                self.last_outcome = "fallback"
                self.skip_count = 0
                self.armed = False

        try:
            self._cam_get("/delete")
        except Exception:
            pass
        with self.lock:
            self.cycle_finished_uptime_ms = self.uptime_ms()
            self.cycle_state = "done"
            return self.last_outcome

    def status_dict(self) -> dict[str, Any]:
        with self.lock:
            return {
                "node_id": self.node_id,
                "boot_id": self.boot_id,
                "seq": self.seq,
                "ultrasonic_cm": self.ultrasonic_cm,
                "device_uptime_ms": self.uptime_ms(),
                "armed": self.armed,
                "detection_started": self.detection_started,
                "cycle_id": self.cycle_id,
                "cycle_state": self.cycle_state,
                "last_verdict": self.last_verdict,
                "last_outcome": self.last_outcome,
                "skip_count": self.skip_count,
                "cycle_started_uptime_ms": self.cycle_started_uptime_ms,
                "cycle_finished_uptime_ms": self.cycle_finished_uptime_ms,
                "rssi": self.rssi,
                "fw": self.fw,
            }

    def readings_since(self, since_seq: int) -> dict[str, Any]:
        with self.lock:
            return {
                "boot_id": self.boot_id,
                "device_uptime_ms": self.uptime_ms(),
                "readings": [r for r in self.ring if int(r["seq"]) > since_seq],
            }


def create_mock_main_esp_server(
    host: str = "127.0.0.1",
    port: int = 8012,
    state: MockMainEspState | None = None,
) -> tuple[ThreadingHTTPServer, MockMainEspState]:
    esp = state or MockMainEspState()

    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)
            if parsed.path == "/status":
                self._send_json(200, esp.status_dict())
            elif parsed.path == "/readings":
                try:
                    since = int((qs.get("since") or ["0"])[0])
                except ValueError:
                    since = 0
                self._send_json(200, esp.readings_since(since))
            else:
                self._send_json(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/debug/reboot":
                new_boot = esp.reboot()
                self._send_json(200, {"boot_id": new_boot})
            elif parsed.path == "/debug/trigger-cycle":
                threading.Thread(target=esp.run_cycle, daemon=True).start()
                self._send_json(202, {"started": True})
            else:
                self._send_json(404, {"error": "not found"})

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer((host, port), Handler)
    return server, esp


def main() -> None:
    parser = argparse.ArgumentParser(description="Mock Main ESP32 HTTP server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8012)
    parser.add_argument("--camera-url", default="http://127.0.0.1:8149")
    args = parser.parse_args()

    esp = MockMainEspState(camera_url=args.camera_url)
    esp.emit_reading(14.5)
    server, _ = create_mock_main_esp_server(args.host, args.port, esp)
    print(f"[MOCK_ESP] Listening on http://{args.host}:{args.port} (boot_id={esp.boot_id})")

    stop = threading.Event()

    def ticker() -> None:
        while not stop.is_set():
            esp.emit_reading()
            stop.wait(10.0)

    threading.Thread(target=ticker, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        stop.set()
        print("[MOCK_ESP] Stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
