"""Detector interface, NullDetector (empty model slot), YoloDetector, and verdict evaluation."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import numpy as np
import yaml

try:
    from .vision import (
        AiThresholds,
        DetectedBox,
        NormalizedRoi,
        classify_single_frame,
        compute_coverage,
    )
except ImportError:
    from vision import (
        AiThresholds,
        DetectedBox,
        NormalizedRoi,
        classify_single_frame,
        compute_coverage,
    )

EspVerdict = Literal["PUSH", "SKIP"]


@dataclass(frozen=True)
class ModelSpec:
    path: str
    version: str
    class_names: list[str] = field(default_factory=list)
    class_map: dict[str, str] = field(default_factory=dict)
    confidence_threshold: float | None = None
    imgsz: int = 320
    min_object_count: int | None = None
    min_coverage_pct: float | None = None


@dataclass(frozen=True)
class VerdictConfig:
    min_object_count: int | None = None
    min_coverage_pct: float | None = None
    min_confidence: float | None = None


@dataclass(frozen=True)
class DetectionOutput:
    model_connected: bool
    model_version: str
    boxes: list[DetectedBox]
    counts: dict[str, int]
    object_count: int
    overall_coverage_pct: float | None
    primary_zone_coverage_pct: float | None
    secondary_zone_coverage_pct: float | None
    accumulation_level: str | None  # None when no detector is loaded (never fake NORMAL)
    top_label: str
    top_confidence: float
    verdict_for_esp: EspVerdict
    db_verdict: EspVerdict | None  # NULL in ai_detections when no detector is loaded
    verdict_reason: str


def evaluate_verdict(
    *,
    boxes: list[DetectedBox],
    overall_coverage_pct: float,
    cfg: VerdictConfig,
) -> tuple[EspVerdict, str]:
    """Configurable verdict rule:
    PUSH if object count >= min_object_count OR coverage >= min_coverage_pct
    with detections >= min_confidence; otherwise SKIP.
    """
    min_conf = cfg.min_confidence if cfg.min_confidence is not None else 0.0
    qualified = [b for b in boxes if b.confidence >= min_conf]
    count_ok = (
        cfg.min_object_count is not None and len(qualified) >= cfg.min_object_count
    )
    cov_ok = (
        cfg.min_coverage_pct is not None
        and len(qualified) > 0
        and overall_coverage_pct >= cfg.min_coverage_pct
    )

    if count_ok and cov_ok:
        return "PUSH", f"waste_detected:count>={cfg.min_object_count}&coverage>={cfg.min_coverage_pct}%"
    if count_ok:
        return "PUSH", f"waste_detected:count>={cfg.min_object_count}"
    if cov_ok:
        return "PUSH", f"waste_detected:coverage>={cfg.min_coverage_pct}%"
    if cfg.min_object_count is None and cfg.min_coverage_pct is None:
        return "SKIP", "verdict_thresholds_unset"
    return "SKIP", "below_push_thresholds"


class BaseDetector(ABC):
    model_connected: bool = False
    model_version: str = "none"

    @abstractmethod
    def detect(
        self,
        bgr_frame: np.ndarray,
        *,
        primary_roi: NormalizedRoi | None,
        secondary_roi: NormalizedRoi | None,
        thresholds: AiThresholds,
        verdict_cfg: VerdictConfig,
    ) -> DetectionOutput:
        raise NotImplementedError


class NullDetector(BaseDetector):
    """Empty model slot: returns PUSH ('no-ai') to ESP32 so ultrasonic-only cleaning continues."""

    model_connected = False
    model_version = "none"

    def detect(
        self,
        bgr_frame: np.ndarray,
        *,
        primary_roi: NormalizedRoi | None,
        secondary_roi: NormalizedRoi | None,
        thresholds: AiThresholds,
        verdict_cfg: VerdictConfig,
    ) -> DetectionOutput:
        return DetectionOutput(
            model_connected=False,
            model_version="none",
            boxes=[],
            counts={},
            object_count=0,
            overall_coverage_pct=None,
            primary_zone_coverage_pct=None,
            secondary_zone_coverage_pct=None,
            accumulation_level=None,
            top_label="no_model",
            top_confidence=0.0,
            verdict_for_esp="PUSH",
            db_verdict=None,
            verdict_reason="no-ai",
        )


class YoloDetector(BaseDetector):
    """Ultralytics YOLO implementation driven by model.yaml."""

    def __init__(self, spec: ModelSpec, weights_path: Path) -> None:
        from ultralytics import YOLO

        self.spec = spec
        self.weights_path = weights_path
        self._model = YOLO(str(weights_path))
        self.model_connected = True
        self.model_version = spec.version

    def _map_class(self, raw_name: str) -> str:
        if raw_name in self.spec.class_map:
            return self.spec.class_map[raw_name]
        if "*" in self.spec.class_map:
            return self.spec.class_map["*"]
        return "waste" if not self.spec.class_map else raw_name

    def detect(
        self,
        bgr_frame: np.ndarray,
        *,
        primary_roi: NormalizedRoi | None,
        secondary_roi: NormalizedRoi | None,
        thresholds: AiThresholds,
        verdict_cfg: VerdictConfig,
    ) -> DetectionOutput:
        h, w = bgr_frame.shape[:2]
        effective_conf = (
            verdict_cfg.min_confidence
            if verdict_cfg.min_confidence is not None
            else (self.spec.confidence_threshold if self.spec.confidence_threshold is not None else 0.25)
        )
        effective_verdict_cfg = VerdictConfig(
            min_object_count=(
                verdict_cfg.min_object_count
                if verdict_cfg.min_object_count is not None
                else self.spec.min_object_count
            ),
            min_coverage_pct=(
                verdict_cfg.min_coverage_pct
                if verdict_cfg.min_coverage_pct is not None
                else self.spec.min_coverage_pct
            ),
            min_confidence=effective_conf,
        )

        results = self._model.predict(
            bgr_frame,
            conf=effective_conf,
            imgsz=self.spec.imgsz,
            verbose=False,
        )

        boxes: list[DetectedBox] = []
        counts: dict[str, int] = {}
        if results:
            res = results[0]
            names = res.names or {}
            for box in res.boxes:
                cls_id = int(box.cls[0].item())
                conf = float(box.conf[0].item())
                xyxy = box.xyxy[0].tolist()
                if cls_id < len(self.spec.class_names):
                    raw_name = self.spec.class_names[cls_id]
                else:
                    raw_name = str(names.get(cls_id, f"class_{cls_id}"))
                mapped = self._map_class(raw_name)
                boxes.append(
                    DetectedBox(
                        category=mapped,
                        confidence=conf,
                        x1=int(xyxy[0]),
                        y1=int(xyxy[1]),
                        x2=int(xyxy[2]),
                        y2=int(xyxy[3]),
                    )
                )
                counts[mapped] = counts.get(mapped, 0) + 1

        overall_cov, primary_cov, secondary_cov = compute_coverage(
            boxes, w, h, primary_roi, secondary_roi
        )
        level = classify_single_frame(overall_cov, len(boxes), thresholds)
        verdict, reason = evaluate_verdict(
            boxes=boxes,
            overall_coverage_pct=overall_cov,
            cfg=effective_verdict_cfg,
        )
        top_box = max(boxes, key=lambda b: b.confidence) if boxes else None

        return DetectionOutput(
            model_connected=True,
            model_version=self.model_version,
            boxes=boxes,
            counts=counts,
            object_count=len(boxes),
            overall_coverage_pct=overall_cov,
            primary_zone_coverage_pct=primary_cov,
            secondary_zone_coverage_pct=secondary_cov,
            accumulation_level=level,
            top_label=top_box.category if top_box else "no_waste",
            top_confidence=top_box.confidence if top_box else 0.0,
            verdict_for_esp=verdict,
            db_verdict=verdict,
            verdict_reason=reason,
        )


def parse_model_yaml(yaml_path: Path) -> ModelSpec | None:
    if not yaml_path.exists():
        return None
    raw = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        return None

    path_val = str(raw.get("path") or "").strip()
    version_val = str(raw.get("version") or "v1").strip()
    if not path_val:
        return None

    raw_names = raw.get("class_names") or raw.get("names") or []
    class_names: list[str] = []
    if isinstance(raw_names, list):
        class_names = [str(n) for n in raw_names]
    elif isinstance(raw_names, dict):
        class_names = [str(v) for _, v in sorted(raw_names.items(), key=lambda kv: int(kv[0]))]

    raw_map = raw.get("class_map") or {}
    class_map: dict[str, str] = {}
    if isinstance(raw_map, dict):
        class_map = {str(k): str(v) for k, v in raw_map.items()}
    else:
        class_map = {n: "waste" for n in class_names}

    def _opt_float(key: str) -> float | None:
        v = raw.get(key)
        if v is None or str(v).strip() == "":
            return None
        return float(v)

    def _opt_int(key: str) -> int | None:
        v = raw.get(key)
        if v is None or str(v).strip() == "":
            return None
        return int(v)

    return ModelSpec(
        path=path_val,
        version=version_val,
        class_names=class_names,
        class_map=class_map,
        confidence_threshold=_opt_float("confidence_threshold"),
        imgsz=_opt_int("imgsz") or 320,
        min_object_count=_opt_int("min_object_count"),
        min_coverage_pct=_opt_float("min_coverage_pct"),
    )


def load_active_detector(active_dir: Path) -> tuple[BaseDetector, str]:
    """Load YoloDetector from models/active/model.yaml + weights, or fall back to NullDetector."""
    yaml_path = active_dir / "model.yaml"
    spec = parse_model_yaml(yaml_path)
    if spec is None:
        return NullDetector(), "AI MODEL NOT CONNECTED (no active model.yaml)"

    weights_path = Path(spec.path)
    if not weights_path.is_absolute():
        weights_path = active_dir / weights_path

    if not weights_path.exists():
        return (
            NullDetector(),
            f"AI MODEL NOT CONNECTED (weights missing at {weights_path})",
        )

    try:
        detector = YoloDetector(spec, weights_path)
        return detector, f"Model loaded: {spec.version}"
    except Exception as exc:
        return (
            NullDetector(),
            f"AI MODEL NOT CONNECTED (load error: {exc})",
        )
