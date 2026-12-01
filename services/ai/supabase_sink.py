"""Server-side Supabase client for the local bridge service.

Uses SUPABASE_SECRET_KEY exclusively (never exposed to browser or ESP32s).
Never stores or uploads images to Supabase Storage.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx


class SupabaseBridgeSink:
    def __init__(self, supabase_url: str, secret_key: str, node_id: str) -> None:
        self.url = supabase_url.rstrip("/")
        self.secret_key = secret_key
        self.node_id = node_id
        self.configured = bool(self.url and self.secret_key)
        self._client = httpx.Client(timeout=8.0)

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        h = {
            "apikey": self.secret_key,
            "Authorization": f"Bearer {self.secret_key}",
            "Content-Type": "application/json",
        }
        if extra:
            h.update(extra)
        return h

    def check_legacy_storage_buckets(self) -> list[str]:
        """Startup check: log an error if legacy `snapshots` or `review` Storage buckets still exist."""
        if not self.configured:
            return []
        found: list[str] = []
        try:
            resp = self._client.get(
                f"{self.url}/storage/v1/bucket",
                headers=self._headers(),
            )
            if resp.status_code < 300:
                buckets = resp.json()
                if isinstance(buckets, list):
                    for b in buckets:
                        name = str(b.get("name") or b.get("id") or "")
                        if name in ("snapshots", "review"):
                            found.append(name)
                            print(
                                f"[BRIDGE][ERROR] Legacy Supabase Storage bucket '{name}' still exists. "
                                "SQL migrations cannot delete buckets; please empty and delete it manually in Supabase Dashboard -> Storage."
                            )
        except Exception as exc:
            print(f"[BRIDGE][WARN] Could not check Storage buckets at startup: {exc}")
        return found

    def get_rows(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        if not self.configured:
            return []
        try:
            resp = self._client.get(
                f"{self.url}/rest/v1/{table}",
                params=params,
                headers=self._headers(),
            )
            if resp.status_code >= 300:
                return []
            data = resp.json()
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def fetch_settings(self) -> dict[str, str | None]:
        rows = self.get_rows(
            "settings",
            {"node_id": f"eq.{self.node_id}", "select": "key,value"},
        )
        return {r["key"]: r.get("value") for r in rows if "key" in r}

    def insert_readings(self, rows: list[dict[str, Any]]) -> bool:
        """Idempotently insert readings keyed by (node_id, boot_id, reading_seq)."""
        if not self.configured or not rows:
            return True
        try:
            resp = self._client.post(
                f"{self.url}/rest/v1/readings",
                params={"on_conflict": "node_id,boot_id,reading_seq"},
                json=rows,
                headers=self._headers({"Prefer": "resolution=ignore-duplicates"}),
            )
            if resp.status_code >= 300:
                print(f"[BRIDGE][DB] readings insert HTTP {resp.status_code}: {resp.text}")
                return False
            return True
        except Exception as exc:
            print(f"[BRIDGE][DB] readings insert failed: {exc}")
            return False

    def write_detection(
        self,
        *,
        cycle_id: str,
        frame_version: int,
        model_version: str,
        top_label: str,
        top_confidence: float,
        boxes: list[dict[str, Any]],
        counts: dict[str, int],
        total_count: int,
        overall_coverage_pct: float | None,
        primary_zone_coverage_pct: float | None,
        secondary_zone_coverage_pct: float | None,
        accumulation_level: str | None,
        verdict: str | None,
        verdict_reason: str,
        latency_ms: int,
        source: str = "hardware",
    ) -> bool:
        if not self.configured:
            return False
        captured_at = datetime.now(timezone.utc).isoformat()
        payload = {
            "node_id": self.node_id,
            "cycle_id": cycle_id,
            "frame_version": frame_version,
            "model_version": model_version,
            "verdict": verdict,
            "verdict_reason": verdict_reason,
            "latency_ms": max(0, int(latency_ms)),
            "image_purged_at": None,
            "label": top_label,
            "confidence": max(0.0, min(1.0, float(top_confidence))),
            "bbox": boxes,
            "blockage_score": (
                round(max(0.0, min(1.0, overall_coverage_pct / 100.0)), 4)
                if overall_coverage_pct is not None
                else None
            ),
            "metadata": {
                "counts": counts,
                "total_count": total_count,
                "coverage_pct": overall_coverage_pct,
                "primary_zone_coverage_pct": primary_zone_coverage_pct,
                "secondary_zone_coverage_pct": secondary_zone_coverage_pct,
                "accumulation_level": accumulation_level,
                "timestamp": captured_at,
            },
            "source": source,
        }
        try:
            resp = self._client.post(
                f"{self.url}/rest/v1/ai_detections",
                json=payload,
                headers=self._headers(),
            )
            if resp.status_code >= 300:
                print(f"[BRIDGE][DB] ai_detections insert HTTP {resp.status_code}: {resp.text}")
                return False
            return True
        except Exception as exc:
            print(f"[BRIDGE][DB] ai_detections insert failed: {exc}")
            return False

    def mark_detection_purged(self, cycle_id: str, purged_at_iso: str) -> bool:
        if not self.configured:
            return True
        try:
            resp = self._client.patch(
                f"{self.url}/rest/v1/ai_detections",
                params={"node_id": f"eq.{self.node_id}", "cycle_id": f"eq.{cycle_id}"},
                json={"image_purged_at": purged_at_iso},
                headers=self._headers(),
            )
            if resp.status_code >= 300:
                print(f"[BRIDGE][DB] image_purged_at update HTTP {resp.status_code}: {resp.text}")
                return False
            return True
        except Exception as exc:
            print(f"[BRIDGE][DB] image_purged_at update failed: {exc}")
            return False

    def upsert_cycle(
        self,
        *,
        cycle_id: str,
        boot_id: str | None,
        outcome: str,
        skip_count: int,
        started_at: str | None,
        finished_at: str | None,
        source: str = "hardware",
    ) -> bool:
        if not self.configured:
            return False
        try:
            resp = self._client.post(
                f"{self.url}/rest/v1/cycles",
                params={"on_conflict": "node_id,cycle_id"},
                json=[
                    {
                        "node_id": self.node_id,
                        "cycle_id": cycle_id,
                        "boot_id": boot_id,
                        "outcome": outcome,
                        "skip_count": max(0, int(skip_count)),
                        "started_at": started_at,
                        "finished_at": finished_at,
                        "source": source,
                    }
                ],
                headers=self._headers({"Prefer": "resolution=merge-duplicates"}),
            )
            if resp.status_code >= 300:
                print(f"[BRIDGE][DB] cycles upsert HTTP {resp.status_code}: {resp.text}")
                return False
            return True
        except Exception as exc:
            print(f"[BRIDGE][DB] cycles upsert failed: {exc}")
            return False

    def upsert_setting(self, key: str, value: str, description: str, source: str = "hardware") -> bool:
        if not self.configured:
            return False
        try:
            resp = self._client.post(
                f"{self.url}/rest/v1/settings",
                params={"on_conflict": "node_id,key"},
                json=[
                    {
                        "node_id": self.node_id,
                        "key": key,
                        "value": value,
                        "description": description,
                        "source": source,
                    }
                ],
                headers=self._headers({"Prefer": "resolution=merge-duplicates"}),
            )
            return resp.status_code < 300
        except Exception:
            return False

    def emit_event(
        self,
        *,
        event_type: str,
        severity: str,
        message: str,
        payload: dict[str, Any] | None = None,
        source: str = "hardware",
    ) -> None:
        if not self.configured:
            return
        try:
            self._client.post(
                f"{self.url}/rest/v1/events",
                json={
                    "node_id": self.node_id,
                    "event_type": event_type,
                    "severity": severity,
                    "message": message,
                    "payload": payload or {},
                    "source": source,
                },
                headers=self._headers(),
            )
        except Exception:
            pass

    def close(self) -> None:
        self._client.close()


# Backward-compatible alias if any internal caller imports SupabaseAiSink
SupabaseAiSink = SupabaseBridgeSink
