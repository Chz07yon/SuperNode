"""Vision helpers: ROI parsing, union mask coverage, rolling-window smoothing, and frame annotation."""

from __future__ import annotations

import json
from collections import Counter, deque
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import numpy as np


@dataclass(frozen=True)
class NormalizedRoi:
    x: float
    y: float
    w: float
    h: float

    def to_pixels(self, width: int, height: int) -> tuple[int, int, int, int]:
        x1 = max(0, min(width - 1, int(round(self.x * width))))
        y1 = max(0, min(height - 1, int(round(self.y * height))))
        x2 = max(x1 + 1, min(width, int(round((self.x + self.w) * width))))
        y2 = max(y1 + 1, min(height, int(round((self.y + self.h) * height))))
        return x1, y1, x2, y2


@dataclass
class AiThresholds:
    moderate_coverage_pct: float = 10.0
    high_coverage_pct: float = 25.0
    overloading_coverage_pct: float = 45.0
    moderate_count: int = 2
    high_count: int = 5
    overloading_count: int = 9
    smoothing_window_frames: int = 6


@dataclass
class DetectedBox:
    category: str
    confidence: float
    x1: int
    y1: int
    x2: int
    y2: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "category": self.category,
            "confidence": round(self.confidence, 4),
            "x1": self.x1,
            "y1": self.y1,
            "x2": self.x2,
            "y2": self.y2,
        }


def parse_roi(raw_value: str | None) -> NormalizedRoi | None:
    if not raw_value or not raw_value.strip():
        return None
    try:
        data = json.loads(raw_value)
        x = float(data["x"])
        y = float(data["y"])
        w = float(data["w"])
        h = float(data["h"])
    except (ValueError, KeyError, TypeError):
        return None
    if w <= 0.01 or h <= 0.01:
        return None
    x = max(0.0, min(0.99, x))
    y = max(0.0, min(0.99, y))
    w = max(0.01, min(1.0 - x, w))
    h = max(0.01, min(1.0 - y, h))
    return NormalizedRoi(x=x, y=y, w=w, h=h)


def parse_thresholds(settings_map: dict[str, str | None]) -> AiThresholds:
    t = AiThresholds()

    def _f(key: str, default: float, lo: float = 0.0, hi: float = 100.0) -> float:
        raw = settings_map.get(key)
        if not raw or not raw.strip():
            return default
        try:
            v = float(raw.strip())
            return v if lo <= v <= hi else default
        except ValueError:
            return default

    def _i(key: str, default: int, lo: int = 1, hi: int = 100) -> int:
        raw = settings_map.get(key)
        if not raw or not raw.strip():
            return default
        try:
            v = int(float(raw.strip()))
            return v if lo <= v <= hi else default
        except ValueError:
            return default

    t.moderate_coverage_pct = _f("ai_moderate_coverage_pct", t.moderate_coverage_pct)
    t.high_coverage_pct = _f("ai_high_coverage_pct", t.high_coverage_pct)
    t.overloading_coverage_pct = _f("ai_overloading_coverage_pct", t.overloading_coverage_pct)
    t.moderate_count = _i("ai_moderate_count", t.moderate_count, 1, 500)
    t.high_count = _i("ai_high_count", t.high_count, 1, 500)
    t.overloading_count = _i("ai_overloading_count", t.overloading_count, 1, 500)
    t.smoothing_window_frames = _i("ai_smoothing_window_frames", t.smoothing_window_frames, 3, 60)
    return t


def compute_coverage(
    boxes: list[DetectedBox],
    frame_width: int,
    frame_height: int,
    primary_roi: NormalizedRoi | None,
    secondary_roi: NormalizedRoi | None,
) -> tuple[float, float | None, float | None]:
    """Compute union bounding-box area % overall and inside each ROI using a downsampled mask."""
    if frame_width <= 0 or frame_height <= 0:
        return 0.0, (0.0 if primary_roi else None), (0.0 if secondary_roi else None)

    grid_w, grid_h = 160, 90
    sx = grid_w / float(frame_width)
    sy = grid_h / float(frame_height)

    try:
        import math
        import numpy as np

        mask = np.zeros((grid_h, grid_w), dtype=np.uint8)
        for b in boxes:
            gx1 = max(0, min(grid_w - 1, int(b.x1 * sx)))
            gy1 = max(0, min(grid_h - 1, int(b.y1 * sy)))
            gx2 = max(gx1 + 1, min(grid_w, int(math.ceil(b.x2 * sx))))
            gy2 = max(gy1 + 1, min(grid_h, int(math.ceil(b.y2 * sy))))
            mask[gy1:gy2, gx1:gx2] = 1

        overall_pct = round(float(mask.mean()) * 100.0, 2)

        def _zone_pct(roi: NormalizedRoi | None) -> float | None:
            if roi is None:
                return None
            rx1, ry1, rx2, ry2 = roi.to_pixels(grid_w, grid_h)
            sub = mask[ry1:ry2, rx1:rx2]
            if sub.size == 0:
                return 0.0
            return round(float(sub.mean()) * 100.0, 2)

        return overall_pct, _zone_pct(primary_roi), _zone_pct(secondary_roi)
    except ImportError:
        import math

        grid = [bytearray(grid_w) for _ in range(grid_h)]
        for b in boxes:
            gx1 = max(0, min(grid_w - 1, int(b.x1 * sx)))
            gy1 = max(0, min(grid_h - 1, int(b.y1 * sy)))
            gx2 = max(gx1 + 1, min(grid_w, int(math.ceil(b.x2 * sx))))
            gy2 = max(gy1 + 1, min(grid_h, int(math.ceil(b.y2 * sy))))
            for y in range(gy1, gy2):
                row = grid[y]
                for x in range(gx1, gx2):
                    row[x] = 1

        total_covered = sum(sum(row) for row in grid)
        overall_pct = round((total_covered / float(grid_w * grid_h)) * 100.0, 2)

        def _zone_pct_py(roi: NormalizedRoi | None) -> float | None:
            if roi is None:
                return None
            rx1, ry1, rx2, ry2 = roi.to_pixels(grid_w, grid_h)
            area = max(1, (rx2 - rx1) * (ry2 - ry1))
            covered = sum(sum(grid[y][rx1:rx2]) for y in range(ry1, ry2))
            return round((covered / float(area)) * 100.0, 2)

        return overall_pct, _zone_pct_py(primary_roi), _zone_pct_py(secondary_roi)


def classify_single_frame(coverage_pct: float, object_count: int, thresholds: AiThresholds) -> str:
    if coverage_pct >= thresholds.overloading_coverage_pct or object_count >= thresholds.overloading_count:
        return "OVERLOADING"
    if coverage_pct >= thresholds.high_coverage_pct or object_count >= thresholds.high_count:
        return "HIGH"
    if coverage_pct >= thresholds.moderate_coverage_pct or object_count >= thresholds.moderate_count:
        return "MODERATE"
    return "NORMAL"


class AccumulationSmoother:
    """Rolling-window smoother so a single frame cannot flip the accumulation level."""

    def __init__(self, window_size: int = 6) -> None:
        self._window_size = max(3, window_size)
        self._levels: deque[str] = deque(maxlen=self._window_size)
        self._current_level: str = "NORMAL"

    def update(self, raw_level: str, window_size: int) -> str:
        target = max(3, window_size)
        if target != self._window_size:
            self._window_size = target
            self._levels = deque(self._levels, maxlen=target)

        self._levels.append(raw_level)
        if len(self._levels) < min(3, self._window_size):
            return self._current_level

        counts = Counter(self._levels)
        top_level, top_votes = counts.most_common(1)[0]
        # Require at least strict majority across the active rolling window
        if top_votes > (len(self._levels) / 2.0):
            self._current_level = top_level
        return self._current_level


LEVEL_BGR = {
    "NORMAL": (129, 185, 16),      # emerald
    "MODERATE": (36, 191, 251),    # amber
    "HIGH": (22, 115, 249),        # orange
    "OVERLOADING": (68, 68, 239),  # red
}


def annotate_frame(
    frame: "np.ndarray",
    boxes: list[DetectedBox],
    model_connected: bool,
    primary_roi: NormalizedRoi | None,
    secondary_roi: NormalizedRoi | None,
    accumulation_level: str,
    overall_cov: float,
    primary_cov: float | None,
    secondary_cov: float | None,
    fps: float,
) -> "np.ndarray":
    import cv2

    canvas = frame.copy()
    h, w = canvas.shape[:2]

    # Draw configured ROI rectangles
    if primary_roi is not None:
        x1, y1, x2, y2 = primary_roi.to_pixels(w, h)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), (248, 189, 56), 2)
        p_label = f"PRIMARY ZONE ({primary_cov:.1f}%)" if primary_cov is not None else "PRIMARY ZONE"
        cv2.putText(canvas, p_label, (x1 + 4, max(16, y1 + 16)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (248, 189, 56), 2)

    if secondary_roi is not None:
        x1, y1, x2, y2 = secondary_roi.to_pixels(w, h)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), (212, 182, 6), 2)
        s_label = f"SECONDARY ZONE ({secondary_cov:.1f}%)" if secondary_cov is not None else "SECONDARY ZONE"
        cv2.putText(canvas, s_label, (x1 + 4, max(16, y1 + 16)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (212, 182, 6), 2)

    # Top status header bar
    cv2.rectangle(canvas, (0, 0), (w, 34), (18, 11, 7), -1)

    if not model_connected:
        cv2.putText(
            canvas,
            f"No AI  |  AI MODEL NOT CONNECTED  |  {fps:.1f} FPS",
            (10, 23),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (113, 191, 251),
            2,
        )
        return canvas

    # Draw detection boxes
    for b in boxes:
        cv2.rectangle(canvas, (b.x1, b.y1), (b.x2, b.y2), (56, 189, 248), 2)
        label = f"{b.category} {b.confidence * 100:.0f}%"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
        ty = max(th + 6, b.y1)
        cv2.rectangle(canvas, (b.x1, ty - th - 6), (b.x1 + tw + 8, ty), (18, 11, 7), -1)
        cv2.putText(canvas, label, (b.x1 + 4, ty - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (248, 250, 252), 1)

    level_color = LEVEL_BGR.get(accumulation_level, (226, 232, 240))
    header = f"LIVE AI  |  {accumulation_level}  |  COV {overall_cov:.1f}%  |  OBJ {len(boxes)}  |  {fps:.1f} FPS"
    cv2.putText(canvas, header, (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.55, level_color, 2)
    return canvas
