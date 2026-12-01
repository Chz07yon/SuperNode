"""Decision engine runner: loops every 5 s, reads Supabase state, writes deduplicated alerts, events, and heartbeat."""

from __future__ import annotations

import json
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import httpx
from dotenv import load_dotenv

try:
    from .decision_engine import (
        AiSnapshot,
        CycleSnapshot,
        EngineEvaluation,
        EngineMemory,
        ReadingSample,
        evaluate_node,
        parse_engine_config,
    )
except ImportError:
    from decision_engine import (
        AiSnapshot,
        CycleSnapshot,
        EngineEvaluation,
        EngineMemory,
        ReadingSample,
        evaluate_node,
        parse_engine_config,
    )


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        normalized = ts.replace("Z", "+00:00")
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


class DecisionEngineRunner:
    def __init__(
        self,
        supabase_url: str,
        secret_key: str,
        node_id: str,
        interval_s: float = 5.0,
        ai_status_provider: Callable[[], dict[str, Any]] | None = None,
    ) -> None:
        self.url = supabase_url.rstrip("/")
        self.secret_key = secret_key
        self.node_id = node_id
        self.interval_s = interval_s
        self.ai_status_provider = ai_status_provider
        self.configured = bool(self.url and self.secret_key)

        self._client = httpx.Client(timeout=10.0)
        self._memory = EngineMemory()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def _headers(self) -> dict[str, str]:
        return {
            "apikey": self.secret_key,
            "Authorization": f"Bearer {self.secret_key}",
            "Content-Type": "application/json",
        }

    def _get(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        resp = self._client.get(
            f"{self.url}/rest/v1/{table}",
            params=params,
            headers=self._headers(),
        )
        if resp.status_code >= 300:
            return []
        data = resp.json()
        return data if isinstance(data, list) else []

    def step(self) -> EngineEvaluation | None:
        if not self.configured:
            return None

        now = datetime.now(timezone.utc)

        settings_rows = self._get(
            "settings",
            {"node_id": f"eq.{self.node_id}", "select": "key,value"},
        )
        settings_map = {r["key"]: r.get("value") for r in settings_rows if "key" in r}
        config = parse_engine_config(settings_map)

        raw_readings = self._get(
            "readings",
            {
                "node_id": f"eq.{self.node_id}",
                "order": "created_at.desc",
                "limit": "20",
            },
        )
        readings: list[ReadingSample] = []
        for r in raw_readings:
            dt = _parse_iso(r.get("created_at"))
            if dt is None:
                continue
            readings.append(
                ReadingSample(
                    id=int(r["id"]),
                    created_at=dt,
                    ultrasonic_cm=(
                        float(r["ultrasonic_cm"])
                        if r.get("ultrasonic_cm") is not None
                        else None
                    ),
                    reading_seq=(
                        int(r["reading_seq"])
                        if r.get("reading_seq") is not None
                        else None
                    ),
                    boot_id=r.get("boot_id"),
                    cycle_id=r.get("cycle_id"),
                    device_uptime_ms=(
                        int(r["device_uptime_ms"])
                        if r.get("device_uptime_ms") is not None
                        else None
                    ),
                    source="simulated" if r.get("source") == "simulated" else "hardware",
                )
            )

        raw_ai = self._get(
            "ai_detections",
            {
                "node_id": f"eq.{self.node_id}",
                "order": "created_at.desc",
                "limit": "10",
            },
        )
        live_status = self.ai_status_provider() if self.ai_status_provider else None
        model_connected = bool(live_status.get("model_connected")) if live_status else False
        camera_online = live_status.get("camera_online") if live_status else None
        bridge_online = bool(live_status.get("bridge_online", True)) if live_status else True
        purge_failures = (
            list(live_status.get("purge_failures") or []) if live_status else []
        )

        ai_captures: list[AiSnapshot] = []
        for row in raw_ai:
            meta = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
            mv = str(row.get("model_version") or "none")
            row_model_connected = mv != "none"
            ai_captures.append(
                AiSnapshot(
                    created_at=_parse_iso(row.get("created_at")),
                    accumulation_level=meta.get("accumulation_level"),
                    overall_coverage_pct=(
                        float(meta["coverage_pct"])
                        if meta.get("coverage_pct") is not None
                        else None
                    ),
                    top_label=row.get("label"),
                    top_confidence=(
                        float(row["confidence"])
                        if row.get("confidence") is not None
                        else None
                    ),
                    object_count=int(meta.get("total_count") or 0),
                    model_version=mv,
                    verdict=row.get("verdict"),
                    verdict_reason=row.get("verdict_reason"),
                    cycle_id=row.get("cycle_id"),
                    camera_online=camera_online,
                    model_connected=row_model_connected,
                    source="simulated" if row.get("source") == "simulated" else "hardware",
                )
            )

        one_hour_ago_iso = (now - timedelta(hours=1)).isoformat()
        raw_cycles = self._get(
            "cycles",
            {
                "node_id": f"eq.{self.node_id}",
                "finished_at": f"gte.{one_hour_ago_iso}",
                "order": "finished_at.desc",
                "limit": "50",
            },
        )
        if not raw_cycles:
            raw_cycles = self._get(
                "cycles",
                {
                    "node_id": f"eq.{self.node_id}",
                    "order": "created_at.desc",
                    "limit": "10",
                },
            )
        cycles: list[CycleSnapshot] = []
        for c in raw_cycles:
            fin = _parse_iso(c.get("finished_at")) or _parse_iso(c.get("created_at"))
            if fin is None:
                continue
            outcome = str(c.get("outcome") or "push")
            if outcome not in ("push", "skip", "fallback", "forced_after_skips"):
                outcome = "push"
            cycles.append(
                CycleSnapshot(
                    cycle_id=str(c["cycle_id"]),
                    outcome=outcome,  # type: ignore[arg-type]
                    skip_count=int(c.get("skip_count") or 0),
                    finished_at=fin,
                    source="simulated" if c.get("source") == "simulated" else "hardware",
                )
            )

        raw_maint = self._get(
            "maintenance_records",
            {
                "node_id": f"eq.{self.node_id}",
                "action": "ilike.*filter*",
                "order": "created_at.desc",
                "limit": "1",
            },
        )
        last_filter_at = _parse_iso(raw_maint[0].get("created_at")) if raw_maint else None

        evaluation = evaluate_node(
            now=now,
            readings_desc=readings,
            ai_captures_desc=ai_captures,
            cycles_desc=cycles,
            config=config,
            memory=self._memory,
            camera_online=camera_online,
            model_connected=model_connected,
            bridge_online=bridge_online,
            purge_failures_recent=purge_failures,
            last_filter_maintenance_at=last_filter_at,
        )

        self._sync_alerts(evaluation, last_filter_at, now)
        self._emit_state_transition(evaluation)
        self._publish_engine_state(evaluation, now)
        return evaluation

    def _sync_alerts(
        self,
        evaluation: EngineEvaluation,
        last_filter_at: datetime | None,
        now: datetime,
    ) -> None:
        open_alerts = self._get(
            "alerts",
            {
                "node_id": f"eq.{self.node_id}",
                "status": "in.(active,acknowledged)",
                "order": "created_at.desc",
            },
        )

        by_type: dict[str, list[dict[str, Any]]] = {}
        for a in open_alerts:
            by_type.setdefault(str(a["alert_type"]), []).append(a)

        desired_types = set()
        for desired in evaluation.active_alerts:
            desired_types.add(desired.alert_type)
            existing_list = by_type.get(desired.alert_type, [])
            if existing_list:
                primary = existing_list[0]
                changed = (
                    primary.get("message") != desired.message
                    or primary.get("severity") != desired.severity
                    or primary.get("title") != desired.title
                    or primary.get("source") != desired.source
                )
                if changed:
                    self._client.patch(
                        f"{self.url}/rest/v1/alerts",
                        params={"id": f"eq.{primary['id']}"},
                        json={
                            "severity": desired.severity,
                            "title": desired.title,
                            "message": desired.message,
                            "metadata": desired.metadata,
                            "source": desired.source,
                        },
                        headers=self._headers(),
                    )
                for dup in existing_list[1:]:
                    self._client.patch(
                        f"{self.url}/rest/v1/alerts",
                        params={"id": f"eq.{dup['id']}"},
                        json={
                            "status": "resolved",
                            "resolved_by": "decision-engine-dedup",
                            "resolved_at": now.isoformat(),
                        },
                        headers=self._headers(),
                    )
            else:
                self._client.post(
                    f"{self.url}/rest/v1/alerts",
                    json={
                        "node_id": self.node_id,
                        "alert_type": desired.alert_type,
                        "severity": desired.severity,
                        "title": desired.title,
                        "message": desired.message,
                        "status": "active",
                        "metadata": desired.metadata,
                        "source": desired.source,
                    },
                    headers=self._headers(),
                )
                self._client.post(
                    f"{self.url}/rest/v1/events",
                    json={
                        "node_id": self.node_id,
                        "event_type": "alert_opened",
                        "severity": desired.severity,
                        "message": f"Alert opened: {desired.title} — {desired.message}",
                        "payload": {"alert_type": desired.alert_type, **desired.metadata},
                        "source": desired.source,
                    },
                    headers=self._headers(),
                )

        resolve_candidates = set(evaluation.resolved_alert_types) - desired_types
        if "filter_inspection_required" in by_type and last_filter_at is not None:
            open_created = _parse_iso(by_type["filter_inspection_required"][0].get("created_at"))
            if open_created is not None and last_filter_at > open_created:
                resolve_candidates.add("filter_inspection_required")

        for r_type in resolve_candidates:
            for row in by_type.get(r_type, []):
                self._client.patch(
                    f"{self.url}/rest/v1/alerts",
                    params={"id": f"eq.{row['id']}"},
                    json={
                        "status": "resolved",
                        "resolved_by": "decision-engine",
                        "resolved_at": now.isoformat(),
                    },
                    headers=self._headers(),
                )
                self._client.post(
                    f"{self.url}/rest/v1/events",
                    json={
                        "node_id": self.node_id,
                        "event_type": "alert_auto_resolved",
                        "severity": "info",
                        "message": f"Alert auto-resolved: {row.get('title', r_type)}",
                        "payload": {"alert_type": r_type, "alert_id": row["id"]},
                        "source": row.get("source", "hardware"),
                    },
                    headers=self._headers(),
                )

    def _emit_state_transition(self, evaluation: EngineEvaluation) -> None:
        if not evaluation.state_changed:
            return
        sev = (
            "critical"
            if evaluation.blockage_state == "CONFIRMED_OVERLOADING"
            else "warning"
            if evaluation.blockage_state == "HIGH_ACCUMULATION"
            else "info"
        )
        self._client.post(
            f"{self.url}/rest/v1/events",
            json={
                "node_id": self.node_id,
                "event_type": "decision_state_changed",
                "severity": sev,
                "message": f"System state: {evaluation.previous_state} -> {evaluation.blockage_state}. {evaluation.recommended_action}",
                "payload": {
                    "previous_state": evaluation.previous_state,
                    "blockage_state": evaluation.blockage_state,
                    "stuck_waste": evaluation.stuck_waste,
                    "pushes_last_hour": evaluation.pushes_last_hour,
                    "ai_summary": evaluation.ai_summary,
                },
                "source": evaluation.source,
            },
            headers=self._headers(),
        )

    def _publish_engine_state(self, evaluation: EngineEvaluation, now: datetime) -> None:
        state_payload = json.dumps(
            {
                "last_beat": now.isoformat(),
                "blockage_state": evaluation.blockage_state,
                "waste_detected": evaluation.waste_detected,
                "high_accumulation": evaluation.high_accumulation,
                "stuck_waste": evaluation.stuck_waste,
                "confirmed_overloading": evaluation.confirmed_overloading,
                "telemetry_stale": evaluation.telemetry_stale,
                "ai_stale": evaluation.ai_stale,
                "model_connected": evaluation.model_connected,
                "chamber_fill_pct": evaluation.chamber_fill_pct,
                "pushes_last_hour": evaluation.pushes_last_hour,
                "ai_summary": evaluation.ai_summary,
                "recommended_action": evaluation.recommended_action,
                "source": evaluation.source,
            }
        )
        self._client.post(
            f"{self.url}/rest/v1/settings",
            params={"on_conflict": "node_id,key"},
            json=[
                {
                    "node_id": self.node_id,
                    "key": "decision_engine_state",
                    "value": state_payload,
                    "description": "Live 5s heartbeat and evaluation snapshot from decision engine.",
                    "source": evaluation.source,
                }
            ],
            headers={
                **self._headers(),
                "Prefer": "resolution=merge-duplicates",
            },
        )

    def start_background(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=3.0)
        self._client.close()

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.step()
            except Exception as exc:
                print(f"[ENGINE] Tick error: {exc}")
            self._stop_event.wait(self.interval_s)


def main() -> None:
    service_dir = Path(__file__).resolve().parent
    root_dir = service_dir.parent.parent
    load_dotenv(service_dir / ".env")
    load_dotenv(root_dir / ".env")

    runner = DecisionEngineRunner(
        supabase_url=os.getenv("SUPABASE_URL", ""),
        secret_key=os.getenv("SUPABASE_SECRET_KEY", ""),
        node_id=os.getenv("NODE_ID", "node-01"),
        interval_s=float(os.getenv("DECISION_INTERVAL_S", "5.0")),
    )
    if not runner.configured:
        print("[ENGINE] Missing SUPABASE_URL or SUPABASE_SECRET_KEY. Exiting.")
        return

    print(f"[ENGINE] Running decision loop for node={runner.node_id} every {runner.interval_s}s...")
    try:
        while True:
            ev = runner.step()
            if ev is not None:
                print(
                    f"[ENGINE] state={ev.blockage_state} stuck_waste={ev.stuck_waste} "
                    f"model={ev.model_connected} alerts={[a.alert_type for a in ev.active_alerts]}"
                )
            time.sleep(runner.interval_s)
    except KeyboardInterrupt:
        print("[ENGINE] Stopped.")
    finally:
        runner.stop()


if __name__ == "__main__":
    main()
