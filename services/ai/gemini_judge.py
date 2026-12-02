"""Gemini Vision semantic judge for drain water flow & mesh blockage analysis.

Runs asynchronously off the main capture thread so MJPEG streaming never blocks.
Never logs or exposes GEMINI_API_KEY.
"""

from __future__ import annotations

import base64
import json
import threading
import time
from datetime import datetime, timezone
from typing import Any

import httpx

PROMPT_TEMPLATE = """You are inspecting a live drain-channel camera from a Smart Drainage prototype (320x240 image).
The channel has water flowing through stationary primary and secondary filter meshes.
Determine whether water flow looks normal or whether garbage/debris is accumulating or blocking the mesh.
Be conservative and factual: only mark mesh_blocked if solid waste/debris is visibly obstructing the mesh or water passage.

Return ONLY JSON matching the schema:
- condition: "normal_flow" | "debris_present" | "mesh_blocked"
- water_flowing: boolean
- garbage_present: boolean
- estimated_blockage_pct: integer 0 to 100
- confidence: number 0.0 to 1.0
- detected_items: short list of visible waste/object descriptions (empty array if clean)
- reason: 1 concise sentence describing what is visible in the channel and near the mesh
- recommended_action: 1 concise operational instruction
"""

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "condition": {
            "type": "STRING",
            "enum": ["normal_flow", "debris_present", "mesh_blocked"],
        },
        "water_flowing": {"type": "BOOLEAN"},
        "garbage_present": {"type": "BOOLEAN"},
        "estimated_blockage_pct": {"type": "INTEGER"},
        "confidence": {"type": "NUMBER"},
        "detected_items": {"type": "ARRAY", "items": {"type": "STRING"}},
        "reason": {"type": "STRING"},
        "recommended_action": {"type": "STRING"},
    },
    "required": [
        "condition",
        "water_flowing",
        "garbage_present",
        "estimated_blockage_pct",
        "confidence",
        "detected_items",
        "reason",
        "recommended_action",
    ],
}


class GeminiMeshJudge:
    def __init__(
        self,
        api_key: str,
        model: str = "gemini-3.5-flash-lite",
        cooldown_s: float = 5.0,
    ) -> None:
        self.api_key = api_key.strip()
        self.primary_model = model.strip() or "gemini-3.5-flash-lite"
        self.cooldown_s = max(2.0, cooldown_s)
        self.enabled = bool(self.api_key)

        self._lock = threading.Lock()
        self._in_flight = False
        self._last_run_mono = 0.0
        self._last_frame_sig: int | None = None

        self._state: dict[str, Any] = {
            "enabled": self.enabled,
            "model": self.primary_model,
            "analyzing": False,
            "last_analyzed_at": None,
            "condition": None,
            "water_flowing": None,
            "garbage_present": None,
            "estimated_blockage_pct": None,
            "confidence": None,
            "detected_items": [],
            "reason": (
                "Awaiting first captured frame for Gemini inspection."
                if self.enabled
                else "GEMINI_API_KEY not configured."
            ),
            "recommended_action": None,
            "error": None,
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def maybe_analyze_async(
        self, raw_jpeg: bytes, frame_signature: int, force: bool = False
    ) -> bool:
        if not self.enabled or not raw_jpeg:
            return False

        now = time.monotonic()
        with self._lock:
            if self._in_flight:
                return False
            if not force:
                if frame_signature == self._last_frame_sig:
                    return False
                if (now - self._last_run_mono) < self.cooldown_s:
                    return False
            self._in_flight = True
            self._last_run_mono = now
            self._last_frame_sig = frame_signature
            self._state["analyzing"] = True
            self._state["error"] = None

        t = threading.Thread(
            target=self._run_once, args=(raw_jpeg,), daemon=True
        )
        t.start()
        return True

    def _run_once(self, raw_jpeg: bytes) -> None:
        b64 = base64.b64encode(raw_jpeg).decode("ascii")
        models_to_try = []
        for candidate in (
            self.primary_model,
            "gemini-3.5-flash-lite",
            "gemini-3.1-flash-lite",
            "gemini-3-flash-preview",
        ):
            if candidate not in models_to_try:
                models_to_try.append(candidate)

        payload = {
            "contents": [
                {
                    "parts": [
                        {"text": PROMPT_TEMPLATE},
                        {"inlineData": {"mimeType": "image/jpeg", "data": b64}},
                    ]
                }
            ],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseSchema": RESPONSE_SCHEMA,
                "temperature": 0.1,
            },
        }

        last_err = "Gemini request failed"
        parsed: dict[str, Any] | None = None
        used_model = self.primary_model

        try:
            with httpx.Client(timeout=20.0) as client:
                for model_name in models_to_try:
                    url = (
                        f"https://generativelanguage.googleapis.com/v1beta/models/"
                        f"{model_name}:generateContent"
                    )
                    resp = client.post(
                        url,
                        params={"key": self.api_key},
                        json=payload,
                    )
                    if resp.status_code == 200:
                        body = resp.json()
                        text = (
                            body.get("candidates", [{}])[0]
                            .get("content", {})
                            .get("parts", [{}])[0]
                            .get("text", "")
                        )
                        parsed = json.loads(text)
                        used_model = model_name
                        break
                    if resp.status_code in (404, 429, 503):
                        last_err = f"{model_name} HTTP {resp.status_code}"
                        continue
                    last_err = f"{model_name} HTTP {resp.status_code}: {resp.text[:160]}"
                    break
        except Exception as exc:
            last_err = str(exc)

        with self._lock:
            self._in_flight = False
            self._state["analyzing"] = False
            if parsed is not None:
                pct = max(0, min(100, int(parsed.get("estimated_blockage_pct", 0))))
                conf = max(0.0, min(1.0, float(parsed.get("confidence", 0.0))))
                self._state.update(
                    {
                        "model": used_model,
                        "last_analyzed_at": datetime.now(timezone.utc).isoformat(),
                        "condition": parsed.get("condition", "normal_flow"),
                        "water_flowing": bool(parsed.get("water_flowing", False)),
                        "garbage_present": bool(parsed.get("garbage_present", False)),
                        "estimated_blockage_pct": pct,
                        "confidence": round(conf, 3),
                        "detected_items": [
                            str(x) for x in (parsed.get("detected_items") or [])
                        ],
                        "reason": str(parsed.get("reason") or ""),
                        "recommended_action": str(
                            parsed.get("recommended_action") or ""
                        ),
                        "error": None,
                    }
                )
            else:
                self._state["error"] = last_err
