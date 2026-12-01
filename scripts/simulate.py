"""Tech Nova Smart Drainage - Hardware-Contract & Bridge Simulator (No Flow Sensor).

Writes `source = 'simulated'` rows into Supabase so every dashboard view, alert, and
decision-engine state can be tested end-to-end without hardware.

Scenarios:
  - normal                       Steady ultrasonic distance above re-arm threshold (7 cm)
  - rising_waste                 Ultrasonic drops toward 5 cm trigger and chamber fills
  - waste_persisting_after_push  Push cycle runs, ultrasonic stays <= 7 cm (STUCK_WASTE)
  - chamber_filling_to_full      Ultrasonic steadily drops to chamber_full_cm
  - camera_offline               Simulates camera offline in bridge_heartbeat
  - device_offline               Emits readings then stops to trigger ESP32 OFFLINE
  - bridge_offline               Marks bridge_heartbeat stale/offline in settings
  - esp32_reboot                 Simulates boot_id change where reading_seq restarts at 1
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCENARIO_ALIASES = {
    "normal": "normal",
    "rising_waste": "rising_waste",
    "rising-waste": "rising_waste",
    "waste_persisting_after_push": "waste_persisting_after_push",
    "waste-persisting-after-push": "waste_persisting_after_push",
    "stuck_waste": "waste_persisting_after_push",
    "chamber_filling_to_full": "chamber_filling_to_full",
    "chamber-filling-to-full": "chamber_filling_to_full",
    "chamber_full": "chamber_filling_to_full",
    "camera_offline": "camera_offline",
    "camera-offline": "camera_offline",
    "device_offline": "device_offline",
    "device-offline": "device_offline",
    "bridge_offline": "bridge_offline",
    "bridge-offline": "bridge_offline",
    "esp32_reboot": "esp32_reboot",
    "esp32-reboot": "esp32_reboot",
}


def load_dotenv(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))


def rest_post(
    supabase_url: str,
    secret_key: str,
    path: str,
    payload: Any,
    *,
    params: str = "",
    prefer: str | None = None,
) -> Any:
    url = f"{supabase_url.rstrip('/')}/rest/v1/{path}"
    if params:
        url = f"{url}?{params}"
    headers = {
        "apikey": secret_key,
        "Authorization": f"Bearer {secret_key}",
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers=headers,
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8").strip()
        return json.loads(raw) if raw else None


def upsert_heartbeat(
    supabase_url: str,
    secret_key: str,
    node_id: str,
    *,
    bridge_online: bool = True,
    main_esp_online: bool = True,
    camera_online: bool = True,
    model_connected: bool = False,
    last_beat: datetime | None = None,
) -> None:
    beat_iso = (last_beat or datetime.now(timezone.utc)).isoformat()
    payload = {
        "node_id": node_id,
        "bridge_online": bridge_online,
        "last_beat": beat_iso,
        "main_esp_online": main_esp_online,
        "camera_online": camera_online,
        "model_connected": model_connected,
        "model_version": "none" if not model_connected else "sim-v1",
        "collect_mode": False,
        "source": "simulated",
    }
    rest_post(
        supabase_url,
        secret_key,
        "settings",
        [
            {
                "node_id": node_id,
                "key": "bridge_heartbeat",
                "value": json.dumps(payload),
                "description": "Simulated bridge heartbeat.",
                "source": "simulated",
            }
        ],
        params="on_conflict=node_id,key",
        prefer="resolution=merge-duplicates",
    )


def emit_simulated_reading(
    supabase_url: str,
    secret_key: str,
    *,
    node_id: str,
    boot_id: str,
    seq: int,
    ultrasonic_cm: float | None,
    uptime_ms: int,
    cycle_id: str | None = None,
) -> None:
    rest_post(
        supabase_url,
        secret_key,
        "readings",
        [
            {
                "node_id": node_id,
                "reading_seq": seq,
                "boot_id": boot_id,
                "cycle_id": cycle_id,
                "device_uptime_ms": uptime_ms,
                "ultrasonic_cm": ultrasonic_cm,
                "uptime_s": uptime_ms // 1000,
                "wifi_rssi": -57,
                "fw": "sim-1.1.0",
                "source": "simulated",
            }
        ],
        params="on_conflict=node_id,boot_id,reading_seq",
        prefer="resolution=ignore-duplicates",
    )


def emit_simulated_cycle(
    supabase_url: str,
    secret_key: str,
    *,
    node_id: str,
    boot_id: str,
    cycle_id: str,
    outcome: str,
    skip_count: int = 0,
    with_ai_row: bool = True,
    level: str | None = None,
    verdict: str | None = None,
    verdict_reason: str = "no-ai",
    model_version: str = "none",
) -> None:
    now = datetime.now(timezone.utc)
    if with_ai_row:
        rest_post(
            supabase_url,
            secret_key,
            "ai_detections",
            {
                "node_id": node_id,
                "cycle_id": cycle_id,
                "frame_version": 1,
                "model_version": model_version,
                "verdict": verdict,
                "verdict_reason": verdict_reason,
                "latency_ms": 180,
                "image_purged_at": now.isoformat(),
                "label": "no_model" if model_version == "none" else "waste",
                "confidence": 0.0 if model_version == "none" else 0.88,
                "bbox": [],
                "blockage_score": None if level is None else 0.5,
                "metadata": {
                    "counts": {} if model_version == "none" else {"waste": 3},
                    "total_count": 0 if model_version == "none" else 3,
                    "coverage_pct": None if level is None else 35.0,
                    "accumulation_level": level,
                    "timestamp": now.isoformat(),
                },
                "source": "simulated",
            },
        )

    rest_post(
        supabase_url,
        secret_key,
        "cycles",
        [
            {
                "node_id": node_id,
                "cycle_id": cycle_id,
                "boot_id": boot_id,
                "outcome": outcome,
                "skip_count": skip_count,
                "started_at": (now - timedelta(seconds=3)).isoformat(),
                "finished_at": now.isoformat(),
                "source": "simulated",
            }
        ],
        params="on_conflict=node_id,cycle_id",
        prefer="resolution=merge-duplicates",
    )


def main() -> None:
    root_dir = Path(__file__).resolve().parent.parent
    load_dotenv(root_dir / ".env")
    load_dotenv(root_dir / "services" / "ai" / ".env")

    parser = argparse.ArgumentParser(description="Tech Nova Smart Drainage Simulator (No Flow Sensor)")
    parser.add_argument(
        "--scenario",
        default="normal",
        help="normal | rising_waste | waste_persisting_after_push | chamber_filling_to_full | camera_offline | device_offline | bridge_offline | esp32_reboot",
    )
    parser.add_argument("--node-id", default=os.getenv("NODE_ID", "node-01"))
    parser.add_argument("--interval", type=float, default=2.0)
    parser.add_argument("--count", type=int, default=12)
    args = parser.parse_args()

    scenario = SCENARIO_ALIASES.get(args.scenario.strip().lower())
    if not scenario:
        print(f"[SIM] Unknown scenario: {args.scenario}", file=sys.stderr)
        sys.exit(1)

    supa_url = os.getenv("SUPABASE_URL", "").strip()
    secret_key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    if not supa_url or not secret_key:
        print("[SIM] Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env", file=sys.stderr)
        sys.exit(1)

    boot_id = secrets.token_hex(4)
    seq = 0
    print(f"[SIM] Scenario={scenario} node={args.node_id} boot_id={boot_id}")

    if scenario == "bridge_offline":
        stale_time = datetime.now(timezone.utc) - timedelta(minutes=5)
        upsert_heartbeat(
            supa_url,
            secret_key,
            args.node_id,
            bridge_online=False,
            main_esp_online=False,
            camera_online=False,
            last_beat=stale_time,
        )
        print("[SIM] Published stale bridge_heartbeat (5 min old) -> BRIDGE OFFLINE")
        return

    for step in range(args.count):
        seq += 1
        uptime_ms = (step + 1) * int(args.interval * 1000)

        if scenario == "normal":
            dist = 24.0
            upsert_heartbeat(supa_url, secret_key, args.node_id)
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=dist, uptime_ms=uptime_ms
            )
            print(f"[SIM] step={step+1} normal ultrasonic_cm={dist}")

        elif scenario == "rising_waste":
            dist = max(4.5, 22.0 - step * 2.0)
            upsert_heartbeat(supa_url, secret_key, args.node_id, model_connected=True)
            cid = f"{boot_id}-{step+1}" if dist <= 5.0 else None
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=dist, uptime_ms=uptime_ms, cycle_id=cid
            )
            if cid:
                emit_simulated_cycle(
                    supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, cycle_id=cid, outcome="push",
                    level="HIGH", verdict="PUSH", verdict_reason="waste_detected:count>=1", model_version="sim-v1"
                )
            print(f"[SIM] step={step+1} rising_waste ultrasonic_cm={dist} cycle={cid}")

        elif scenario == "waste_persisting_after_push":
            upsert_heartbeat(supa_url, secret_key, args.node_id, model_connected=False)
            cid = f"{boot_id}-1"
            if step == 0:
                emit_simulated_cycle(
                    supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, cycle_id=cid, outcome="push",
                    with_ai_row=True, level=None, verdict=None, verdict_reason="no-ai", model_version="none"
                )
            dist = 4.8 if step < 6 else 18.0
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=dist, uptime_ms=uptime_ms, cycle_id=cid if step == 0 else None
            )
            print(f"[SIM] step={step+1} stuck_waste ultrasonic_cm={dist}")

        elif scenario == "chamber_filling_to_full":
            dist = max(5.5, 30.0 - step * 2.5)
            upsert_heartbeat(supa_url, secret_key, args.node_id)
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=dist, uptime_ms=uptime_ms
            )
            print(f"[SIM] step={step+1} chamber_filling ultrasonic_cm={dist}")

        elif scenario == "camera_offline":
            upsert_heartbeat(supa_url, secret_key, args.node_id, camera_online=False)
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=15.0, uptime_ms=uptime_ms
            )
            if step == 1:
                emit_simulated_cycle(
                    supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, cycle_id=f"{boot_id}-camfail",
                    outcome="fallback", with_ai_row=False
                )
            print(f"[SIM] step={step+1} camera_offline")

        elif scenario == "device_offline":
            if step < 2:
                upsert_heartbeat(supa_url, secret_key, args.node_id, main_esp_online=True)
                emit_simulated_reading(
                    supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=16.0, uptime_ms=uptime_ms
                )
                print(f"[SIM] step={step+1} device_offline warmup")
            else:
                upsert_heartbeat(supa_url, secret_key, args.node_id, main_esp_online=False)
                print(f"[SIM] step={step+1} ESP32 silent (wait for stale_timeout_s)")

        elif scenario == "esp32_reboot":
            if step == 3:
                boot_id = secrets.token_hex(4)
                seq = 1
                print(f"[SIM] REBOOT! New boot_id={boot_id}, seq reset to 1")
            upsert_heartbeat(supa_url, secret_key, args.node_id)
            emit_simulated_reading(
                supa_url, secret_key, node_id=args.node_id, boot_id=boot_id, seq=seq, ultrasonic_cm=19.0, uptime_ms=uptime_ms
            )
            print(f"[SIM] step={step+1} boot_id={boot_id} seq={seq}")

        if step < args.count - 1:
            time.sleep(args.interval)

    print("[SIM] Completed.")


if __name__ == "__main__":
    main()
