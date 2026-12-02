"""Server-side Supabase client for AI detections, settings sync, and OVERLOADING snapshots."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx


class SupabaseAiSink:
    def __init__(self, supabase_url: str, secret_key: str, node_id: str) -> None:
        self.url = supabase_url.rstrip("/")
        self.secret_key = secret_key
        self.node_id = node_id
        self.configured = bool(
            self.url
            and self.secret_key
            and "your-project-ref" not in self.url
            and "your-supabase-" not in self.secret_key
        )
        self._client = httpx.Client(timeout=8.0)

    def _headers(self, content_type: str = "application/json") -> dict[str, str]:
        return {
            "apikey": self.secret_key,
            "Authorization": f"Bearer {self.secret_key}",
            "Content-Type": content_type,
        }

    def fetch_settings(self) -> dict[str, str | None]:
        if not self.configured:
            return {}
        try:
            resp = self._client.get(
                f"{self.url}/rest/v1/settings",
                params={"node_id": f"eq.{self.node_id}", "select": "key,value"},
                headers=self._headers(),
            )
            if resp.status_code >= 300:
                return {}
            rows = resp.json()
            return {row["key"]: row.get("value") for row in rows if "key" in row}
        except Exception:
            return {}

    def upload_snapshot(self, jpeg_bytes: bytes, prefix: str = "overloading") -> str | None:
        if not self.configured or not jpeg_bytes:
            return None
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        object_path = f"{self.node_id}/{prefix}_{ts}.jpg"
        try:
            resp = self._client.post(
                f"{self.url}/storage/v1/object/snapshots/{object_path}",
                content=jpeg_bytes,
                headers={
                    "apikey": self.secret_key,
                    "Authorization": f"Bearer {self.secret_key}",
                    "Content-Type": "image/jpeg",
                    "x-upsert": "true",
                },
            )
            if resp.status_code < 300:
                return object_path
            print(f"[AI][STORAGE] Snapshot upload HTTP {resp.status_code}: {resp.text}")
        except Exception as exc:
            print(f"[AI][STORAGE] Snapshot upload failed: {exc}")
        return None

    def write_detection(
        self,
        *,
        top_label: str,
        top_confidence: float,
        boxes: list[dict[str, Any]],
        counts: dict[str, int],
        total_count: int,
        overall_coverage_pct: float,
        primary_zone_coverage_pct: float | None,
        secondary_zone_coverage_pct: float | None,
        accumulation_level: str,
        snapshot_path: str | None = None,
    ) -> None:
        if not self.configured:
            return

        captured_at = datetime.now(timezone.utc).isoformat()
        payload = {
            "node_id": self.node_id,
            "label": top_label,
            "confidence": max(0.0, min(1.0, float(top_confidence))),
            "bbox": boxes,
            "blockage_score": round(max(0.0, min(1.0, overall_coverage_pct / 100.0)), 4),
            "snapshot_path": snapshot_path,
            "metadata": {
                "counts": counts,
                "total_count": total_count,
                "coverage_pct": overall_coverage_pct,
                "primary_zone_coverage_pct": primary_zone_coverage_pct,
                "secondary_zone_coverage_pct": secondary_zone_coverage_pct,
                "accumulation_level": accumulation_level,
                "timestamp": captured_at,
            },
            "source": "hardware",
        }
        try:
            resp = self._client.post(
                f"{self.url}/rest/v1/ai_detections",
                json=payload,
                headers=self._headers(),
            )
            if resp.status_code >= 300:
                print(f"[AI][DB] ai_detections insert HTTP {resp.status_code}: {resp.text}")
        except Exception as exc:
            print(f"[AI][DB] ai_detections insert failed: {exc}")

    def emit_overloading_event(
        self,
        *,
        snapshot_path: str | None,
        overall_coverage_pct: float,
        primary_zone_coverage_pct: float | None,
        secondary_zone_coverage_pct: float | None,
        counts: dict[str, int],
        total_count: int,
    ) -> None:
        if not self.configured:
            return

        msg = (
            f"Waste OVERLOADING detected: {overall_coverage_pct:.1f}% channel coverage "
            f"({total_count} object(s))"
        )
        event_payload = {
            "node_id": self.node_id,
            "event_type": "waste_overloading",
            "severity": "critical",
            "message": msg,
            "payload": {
                "accumulation_level": "OVERLOADING",
                "snapshot_path": snapshot_path,
                "coverage_pct": overall_coverage_pct,
                "primary_zone_coverage_pct": primary_zone_coverage_pct,
                "secondary_zone_coverage_pct": secondary_zone_coverage_pct,
                "counts": counts,
                "total_count": total_count,
            },
            "source": "hardware",
        }
        alert_payload = {
            "node_id": self.node_id,
            "alert_type": "waste_overloading",
            "severity": "critical",
            "title": "Waste Overloading Detected",
            "message": msg,
            "status": "active",
            "metadata": event_payload["payload"],
            "source": "hardware",
        }
        try:
            self._client.post(
                f"{self.url}/rest/v1/events",
                json=event_payload,
                headers=self._headers(),
            )
            self._client.post(
                f"{self.url}/rest/v1/alerts",
                json=alert_payload,
                headers=self._headers(),
            )
        except Exception as exc:
            print(f"[AI][DB] Overloading event/alert failed: {exc}")

    def close(self) -> None:
        self._client.close()
