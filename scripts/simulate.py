"""Tech Nova Smart Drainage - Hardware-Contract Simulator.

Calls the exact same Supabase SECURITY DEFINER RPC functions that the ESP32 calls:
  - device_ingest_reading (always tagged p_source = 'simulated')
  - device_next_command
  - device_ack_command

Optionally (when SUPABASE_SECRET_KEY is configured and --with-ai or blockage/escalation
scenarios run), also inserts simulated rows into `ai_detections` (source='simulated')
so Phase 5 decision-engine states can be exercised end-to-end without a webcam.

Scenarios:
  - normal              Steady waste level and healthy pulse counts
  - dry_drain           Zero flow pulses (verifies dry drain does NOT alert)
  - rising_waste        Ultrasonic distance steadily drops (chamber filling up)
  - waste_detected      Healthy flow + HIGH waste on simulated AI
  - flow_drop_blockage  Sharp flow pulse drop + HIGH/OVERLOADING simulated AI
  - escalation_cycle    Full end-to-end: normal -> waste -> blockage -> confirmed -> recovery
  - sensor_dropout      Intermittent NULL ultrasonic / flow readings
  - device_offline      Emits a few readings then goes silent to trigger STALE/OFFLINE
  - commands            Command-consumer only mode (polls & acks pending commands)
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


SCENARIO_ALIASES = {
    "normal": "normal",
    "dry_drain": "dry_drain",
    "dry-drain": "dry_drain",
    "rising_waste": "rising_waste",
    "rising-waste": "rising_waste",
    "waste_detected": "waste_detected",
    "waste-detected": "waste_detected",
    "flow_drop_blockage": "flow_drop_blockage",
    "flow-drop-blockage": "flow_drop_blockage",
    "flow_drop": "flow_drop_blockage",
    "flow-drop": "flow_drop_blockage",
    "blockage": "flow_drop_blockage",
    "escalation_cycle": "escalation_cycle",
    "escalation-cycle": "escalation_cycle",
    "sensor_dropout": "sensor_dropout",
    "sensor-dropout": "sensor_dropout",
    "device_offline": "device_offline",
    "device-offline": "device_offline",
    "commands": "commands",
    "commands-only": "commands",
    "commands_only": "commands",
}


def load_dotenv(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        os.environ.setdefault(key, val)


def call_rpc(
    supabase_url: str,
    publishable_key: str,
    fn_name: str,
    payload: dict[str, Any],
) -> Any:
    endpoint = f"{supabase_url}/rest/v1/rpc/{fn_name}"
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={
            "apikey": publishable_key,
            "Authorization": f"Bearer {publishable_key}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8").strip()
        return json.loads(raw) if raw else None


def post_simulated_ai(
    supabase_url: str,
    secret_key: str,
    node_id: str,
    level: str,
    count: int,
    coverage_pct: float,
    label: str = "plastic_bag",
) -> None:
    if not secret_key:
        return
    endpoint = f"{supabase_url}/rest/v1/ai_detections"
    conf = 0.87 if count > 0 else 0.0
    boxes = (
        [{"category": label, "confidence": conf, "x1": 100, "y1": 100, "x2": 220, "y2": 200}]
        if count > 0
        else []
    )
    payload = json.dumps(
        {
            "node_id": node_id,
            "label": label if count > 0 else "no_waste",
            "confidence": conf,
            "bbox": boxes,
            "blockage_score": round(min(1.0, coverage_pct / 100.0), 4),
            "metadata": {
                "counts": {label: count} if count > 0 else {},
                "total_count": count,
                "coverage_pct": coverage_pct,
                "accumulation_level": level,
            },
            "source": "simulated",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "apikey": secret_key,
            "Authorization": f"Bearer {secret_key}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=10):
        pass


def build_tick_data(
    scenario: str,
    tick: int,
    interval_ms: int,
    uptime_s: int,
    fw: str,
    node_id: str,
    token: str,
) -> tuple[dict[str, Any] | None, tuple[str, int, float] | None]:
    """Returns (reading_payload, optional (ai_level, obj_count, cov_pct))."""
    base: dict[str, Any] = {
        "p_node_id": node_id,
        "p_device_token": token,
        "p_uptime_s": uptime_s,
        "p_wifi_rssi": random.randint(-64, -52),
        "p_fw": fw,
        "p_source": "simulated",
    }

    if scenario == "normal":
        base["p_ultrasonic_cm"] = round(random.uniform(28.5, 31.0), 2)
        base["p_flow_pulses"] = random.randint(42, 54)
        base["p_flow_interval_ms"] = interval_ms
        return base, ("NORMAL", 0, 0.0)

    if scenario == "dry_drain":
        base["p_ultrasonic_cm"] = round(random.uniform(29.0, 30.5), 2)
        base["p_flow_pulses"] = 0
        base["p_flow_interval_ms"] = interval_ms
        return base, ("NORMAL", 0, 0.0)

    if scenario == "rising_waste":
        distance = max(4.5, 31.0 - (tick * 1.5) + random.uniform(-0.3, 0.3))
        base["p_ultrasonic_cm"] = round(distance, 2)
        base["p_flow_pulses"] = random.randint(38, 48)
        base["p_flow_interval_ms"] = interval_ms
        return base, ("MODERATE", 2, 14.0)

    if scenario == "waste_detected":
        base["p_ultrasonic_cm"] = round(random.uniform(22.0, 24.0), 2)
        base["p_flow_pulses"] = random.randint(40, 48)
        base["p_flow_interval_ms"] = interval_ms
        return base, ("HIGH", 5, 29.0)

    if scenario == "flow_drop_blockage":
        if tick < 3:
            pulses = random.randint(42, 50)
            distance = random.uniform(24.0, 26.0)
            ai_state = ("NORMAL", 0, 0.0) if tick < 2 else ("HIGH", 4, 26.0)
        else:
            pulses = random.randint(1, 4)
            distance = max(8.0, 22.0 - (tick - 3) * 0.9 + random.uniform(-0.2, 0.2))
            ai_state = ("OVERLOADING", 9, 48.0) if tick >= 5 else ("HIGH", 6, 33.0)
        base["p_ultrasonic_cm"] = round(distance, 2)
        base["p_flow_pulses"] = pulses
        base["p_flow_interval_ms"] = interval_ms
        return base, ai_state

    if scenario == "escalation_cycle":
        # Cycles every 16 ticks: normal -> waste_detected -> blockage -> confirmed -> recovery
        phase = tick % 16
        if phase < 3:
            pulses, dist = random.randint(42, 50), 28.0
            ai_state = ("NORMAL", 0, 0.0)
        elif phase < 5:
            pulses, dist = random.randint(40, 46), 23.0
            ai_state = ("HIGH", 4, 28.0)
        elif phase < 11:
            pulses, dist = random.randint(1, 3), max(10.0, 21.0 - (phase - 5) * 1.5)
            ai_state = ("OVERLOADING", 9, 50.0) if phase >= 7 else ("HIGH", 6, 34.0)
        else:
            pulses, dist = random.randint(42, 50), 27.0
            ai_state = ("NORMAL", 0, 0.0)
        base["p_ultrasonic_cm"] = round(dist, 2)
        base["p_flow_pulses"] = pulses
        base["p_flow_interval_ms"] = interval_ms
        return base, ai_state

    if scenario == "sensor_dropout":
        mod = tick % 4
        if mod == 0:
            base["p_ultrasonic_cm"] = round(random.uniform(25.0, 27.0), 2)
            base["p_flow_pulses"] = random.randint(40, 48)
            base["p_flow_interval_ms"] = interval_ms
        elif mod == 1:
            base["p_ultrasonic_cm"] = None
            base["p_flow_pulses"] = random.randint(40, 48)
            base["p_flow_interval_ms"] = interval_ms
        elif mod == 2:
            base["p_ultrasonic_cm"] = round(random.uniform(25.0, 27.0), 2)
            base["p_flow_pulses"] = None
            base["p_flow_interval_ms"] = None
        else:
            base["p_ultrasonic_cm"] = None
            base["p_flow_pulses"] = None
            base["p_flow_interval_ms"] = None
        return base, None

    if scenario == "device_offline":
        if tick < 3:
            base["p_ultrasonic_cm"] = round(random.uniform(26.0, 28.0), 2)
            base["p_flow_pulses"] = random.randint(38, 46)
            base["p_flow_interval_ms"] = interval_ms
            return base, None
        return None, None

    return None, None


def poll_and_ack_command(
    supabase_url: str,
    publishable_key: str,
    node_id: str,
    token: str,
    ack_status: str,
    servo_delay_s: float,
) -> bool:
    cmds = call_rpc(
        supabase_url,
        publishable_key,
        "device_next_command",
        {"p_node_id": node_id, "p_device_token": token},
    )
    if not cmds:
        return False

    cmd = cmds[0] if isinstance(cmds, list) else cmds
    cmd_id = cmd["id"]
    action = cmd["action"]
    servo = cmd["servo"]
    print(f"[DEMO][CMD] Picked up command id={cmd_id} action={action} servo={servo} (status=sent)")

    time.sleep(servo_delay_s)
    duration_ms = int(servo_delay_s * 1000)
    result_msg = (
        f"[DEMO] Simulated {servo} completed {action}"
        if ack_status == "done"
        else f"[DEMO] Simulated {servo} failed during {action}"
    )

    acked = call_rpc(
        supabase_url,
        publishable_key,
        "device_ack_command",
        {
            "p_node_id": node_id,
            "p_device_token": token,
            "p_command_id": cmd_id,
            "p_status": ack_status,
            "p_result": result_msg,
            "p_duration_ms": duration_ms,
        },
    )
    print(f"[DEMO][CMD] Acked command id={acked['id']} status={acked['status']} result={acked['result']}")
    return True


def main() -> int:
    root_dir = Path(__file__).resolve().parent.parent
    load_dotenv(root_dir / ".env")

    parser = argparse.ArgumentParser(description="Simulate ESP32 readings, AI detections, and command acks.")
    parser.add_argument(
        "--scenario",
        default="normal",
        help="normal | dry_drain | rising_waste | waste_detected | flow_drop_blockage | escalation_cycle | sensor_dropout | device_offline | commands",
    )
    parser.add_argument("--node-id", default=os.getenv("DEVICE_NODE_ID", "node-01"))
    parser.add_argument("--token", default=os.getenv("DEVICE_TOKEN", ""))
    parser.add_argument("--interval", type=float, default=2.0, help="Seconds between ticks (default: 2.0)")
    parser.add_argument("--count", type=int, default=0, help="Number of ticks (0 = run until Ctrl+C)")
    parser.add_argument("--consume-commands", action="store_true", help="Also poll device_next_command and fake servo acks")
    parser.add_argument("--with-ai", action="store_true", help="Emit simulated ai_detections rows (requires SUPABASE_SECRET_KEY in .env)")
    parser.add_argument("--ack-status", choices=["done", "failed"], default="done", help="Status to send in simulated command acks")
    parser.add_argument("--servo-delay", type=float, default=0.8, help="Simulated servo actuation duration in seconds")
    parser.add_argument("--fw", default="sim-1.0.0", help="Firmware version tag sent in readings")
    args = parser.parse_args()

    scenario_key = SCENARIO_ALIASES.get(args.scenario.lower())
    if not scenario_key:
        print(f"Unknown scenario '{args.scenario}'. Valid options: {', '.join(sorted(set(SCENARIO_ALIASES.values())))}", file=sys.stderr)
        return 1

    supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
    publishable_key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    secret_key = os.getenv("SUPABASE_SECRET_KEY", "")

    if not supabase_url or not publishable_key:
        print("Error: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set in environment or .env", file=sys.stderr)
        return 1
    if not args.token:
        print("Error: DEVICE_TOKEN must be set in environment/.env or passed via --token", file=sys.stderr)
        return 1

    interval_ms = max(100, int(args.interval * 1000))
    consume_commands = args.consume_commands or scenario_key == "commands"
    emit_ai = args.with_ai or scenario_key in ("waste_detected", "flow_drop_blockage", "escalation_cycle")

    print(
        f"[DEMO][SIMULATOR] node_id={args.node_id} scenario={scenario_key} "
        f"interval={args.interval}s consume_commands={consume_commands} emit_ai={emit_ai and bool(secret_key)}"
    )

    tick = 0
    uptime_s = 1
    offline_announced = False

    try:
        while args.count == 0 or tick < args.count:
            if scenario_key != "commands":
                reading_payload, ai_tuple = build_tick_data(
                    scenario=scenario_key,
                    tick=tick,
                    interval_ms=interval_ms,
                    uptime_s=uptime_s,
                    fw=args.fw,
                    node_id=args.node_id,
                    token=args.token,
                )
                if reading_payload is None:
                    if not offline_announced:
                        print("[DEMO][OFFLINE] Device stopped sending readings; wait > stale_timeout_s to observe STALE/OFFLINE.")
                        offline_announced = True
                else:
                    try:
                        row = call_rpc(supabase_url, publishable_key, "device_ingest_reading", reading_payload)
                        print(
                            f"[DEMO][READING] id={row['id']} node={row['node_id']} "
                            f"ultrasonic_cm={row['ultrasonic_cm']} pulses={row['flow_pulses']} "
                            f"interval_ms={row['flow_interval_ms']} source={row['source']}"
                        )
                    except urllib.error.HTTPError as exc:
                        err = exc.read().decode("utf-8", errors="replace")
                        print(f"[SIMULATOR] RPC device_ingest_reading failed HTTP {exc.code}: {err}", file=sys.stderr)
                        return 1

                    if emit_ai and ai_tuple is not None and secret_key:
                        lvl, cnt, cov = ai_tuple
                        try:
                            post_simulated_ai(supabase_url, secret_key, args.node_id, lvl, cnt, cov)
                            print(f"[DEMO][AI] level={lvl} count={cnt} coverage={cov}%")
                        except urllib.error.HTTPError as exc:
                            err = exc.read().decode("utf-8", errors="replace")
                            print(f"[SIMULATOR] ai_detections insert failed HTTP {exc.code}: {err}", file=sys.stderr)

            if consume_commands:
                try:
                    poll_and_ack_command(
                        supabase_url=supabase_url,
                        publishable_key=publishable_key,
                        node_id=args.node_id,
                        token=args.token,
                        ack_status=args.ack_status,
                        servo_delay_s=args.servo_delay,
                    )
                except urllib.error.HTTPError as exc:
                    err = exc.read().decode("utf-8", errors="replace")
                    print(f"[SIMULATOR] Command RPC failed HTTP {exc.code}: {err}", file=sys.stderr)
                    return 1

            tick += 1
            uptime_s += max(1, int(round(args.interval)))
            if args.count == 0 or tick < args.count:
                time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\n[DEMO][SIMULATOR] Stopped by user.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
