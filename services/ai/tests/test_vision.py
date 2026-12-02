"""Unit tests for Phase 4 vision coverage, ROI parsing, and accumulation smoothing."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

AI_DIR = Path(__file__).resolve().parent.parent
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

from vision import (  # noqa: E402
    AccumulationSmoother,
    AiThresholds,
    DetectedBox,
    NormalizedRoi,
    classify_single_frame,
    compute_coverage,
    parse_roi,
)


class VisionTests(unittest.TestCase):
    def test_classify_single_frame_thresholds(self) -> None:
        t = AiThresholds(
            moderate_coverage_pct=10.0,
            high_coverage_pct=25.0,
            overloading_coverage_pct=45.0,
            moderate_count=2,
            high_count=5,
            overloading_count=9,
        )
        self.assertEqual(classify_single_frame(0.0, 0, t), "NORMAL")
        self.assertEqual(classify_single_frame(12.0, 1, t), "MODERATE")
        self.assertEqual(classify_single_frame(4.0, 2, t), "MODERATE")
        self.assertEqual(classify_single_frame(28.0, 1, t), "HIGH")
        self.assertEqual(classify_single_frame(50.0, 2, t), "OVERLOADING")
        self.assertEqual(classify_single_frame(5.0, 9, t), "OVERLOADING")

    def test_rolling_window_prevents_single_frame_flip(self) -> None:
        smoother = AccumulationSmoother(window_size=5)
        for _ in range(4):
            self.assertEqual(smoother.update("NORMAL", 5), "NORMAL")

        # Single noisy OVERLOADING frame must not flip the smoothed level
        self.assertEqual(smoother.update("OVERLOADING", 5), "NORMAL")

        # Sustained OVERLOADING across majority of rolling window flips level
        smoother.update("OVERLOADING", 5)
        level = smoother.update("OVERLOADING", 5)
        self.assertEqual(level, "OVERLOADING")

    def test_roi_and_union_coverage_calculation(self) -> None:
        primary = parse_roi('{"x": 0.0, "y": 0.0, "w": 0.5, "h": 1.0}')
        secondary = NormalizedRoi(x=0.5, y=0.0, w=0.5, h=1.0)
        self.assertIsNotNone(primary)

        # Box covers left half completely (0..500 in 1000x500 frame)
        boxes = [
            DetectedBox("plastic_bag", 0.9, 0, 0, 500, 500),
            # Overlapping box in same region should not double-count above 100%
            DetectedBox("plastic_bottle", 0.85, 50, 50, 400, 450),
        ]
        overall, p_cov, s_cov = compute_coverage(boxes, 1000, 500, primary, secondary)
        self.assertAlmostEqual(overall, 50.0, delta=2.0)
        self.assertIsNotNone(p_cov)
        self.assertIsNotNone(s_cov)
        self.assertAlmostEqual(p_cov or 0.0, 100.0, delta=2.0)
        self.assertAlmostEqual(s_cov or 0.0, 0.0, delta=1.0)

    def test_rhyx_rgb565_decode_pure_red_and_green(self) -> None:
        try:
            from rhyx_camera import EXPECTED_BYTES, decode_rgb565_to_bgr
        except ImportError:
            self.skipTest("numpy not installed in current test python")
            return

        # Big-endian RGB565: pure red = 0xF800, pure green = 0x07E0
        buf = bytearray(EXPECTED_BYTES)
        buf[0] = 0xF8
        buf[1] = 0x00
        buf[2] = 0x07
        buf[3] = 0xE0
        bgr = decode_rgb565_to_bgr(bytes(buf))
        self.assertEqual(bgr.shape, (240, 320, 3))
        # Pixel (0, 0) BGR -> (0, 0, 255)
        self.assertEqual(tuple(int(x) for x in bgr[0, 0]), (0, 0, 255))
        # Pixel (0, 1) BGR -> (0, 255, 0)
        self.assertEqual(tuple(int(x) for x in bgr[0, 1]), (0, 255, 0))


if __name__ == "__main__":
    unittest.main()
