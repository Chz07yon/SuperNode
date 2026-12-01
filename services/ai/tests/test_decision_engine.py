"""Unit tests for the no-flow Decision Engine (ultrasonic, cycle outcomes, camera AI, alerts)."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

AI_DIR = Path(__file__).resolve().parent.parent
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

from decision_engine import (  # noqa: E402
    AiSnapshot,
    CycleSnapshot,
    EngineConfig,
    EngineMemory,
    ReadingSample,
    evaluate_node,
    parse_engine_config,
)

T0 = datetime(2026, 12, 2, 12, 0, 0, tzinfo=timezone.utc)


def make_reading(
    rid: int,
    age_s: float = 0.0,
    ultrasonic_cm: float | None = 18.0,
    seq: int | None = None,
    boot_id: str = "boot1",
) -> ReadingSample:
    return ReadingSample(
        id=rid,
        created_at=T0 - timedelta(seconds=age_s),
        ultrasonic_cm=ultrasonic_cm,
        reading_seq=seq or rid,
        boot_id=boot_id,
        source="hardware",
    )


def make_capture(
    age_s: float = 0.0,
    level: str | None = "NORMAL",
    cov: float | None = 5.0,
    count: int = 0,
    model_connected: bool = True,
) -> AiSnapshot:
    return AiSnapshot(
        created_at=T0 - timedelta(seconds=age_s),
        accumulation_level=level,
        overall_coverage_pct=cov,
        top_label="waste" if count > 0 else "no_waste",
        top_confidence=0.85 if count > 0 else 0.0,
        object_count=count,
        model_version="v1.0.0" if model_connected else "none",
        model_connected=model_connected,
        camera_online=True,
    )


class DecisionEngineTests(unittest.TestCase):
    def test_waste_detected_and_high_accumulation_with_model(self) -> None:
        cfg = EngineConfig(high_accumulation_consecutive_captures=2, clear_hysteresis_captures=2)
        mem = EngineMemory()

        ev1 = evaluate_node(
            now=T0,
            readings_desc=[make_reading(1, 0, 15.0)],
            ai_captures_desc=[make_capture(0, "MODERATE", 14.0, 2)],
            cycles_desc=[],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=True,
        )
        self.assertEqual(ev1.blockage_state, "WASTE_DETECTED")
        self.assertTrue(ev1.waste_detected)
        self.assertFalse(ev1.high_accumulation)

        ev2 = evaluate_node(
            now=T0,
            readings_desc=[make_reading(2, 0, 14.0)],
            ai_captures_desc=[
                make_capture(0, "HIGH", 30.0, 5),
                make_capture(10, "HIGH", 28.0, 4),
            ],
            cycles_desc=[],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=True,
        )
        self.assertEqual(ev2.blockage_state, "HIGH_ACCUMULATION")
        self.assertTrue(ev2.high_accumulation)
        self.assertIn("high_accumulation", {a.alert_type for a in ev2.active_alerts})

    def test_stuck_waste_after_push_and_hysteresis_clear(self) -> None:
        cfg = EngineConfig(
            rearm_distance_cm=7.0,
            stuck_waste_consecutive_readings=3,
            clear_hysteresis_captures=2,
        )
        mem = EngineMemory()
        push_cycle = CycleSnapshot(
            cycle_id="boot1-1",
            outcome="push",
            skip_count=0,
            finished_at=T0 - timedelta(seconds=30),
        )

        # 2 readings <= 7 cm: not yet confirmed
        for i in range(2):
            ev = evaluate_node(
                now=T0,
                readings_desc=[make_reading(i + 1, 20 - i * 10, ultrasonic_cm=5.5)],
                ai_captures_desc=[],
                cycles_desc=[push_cycle],
                config=cfg,
                memory=mem,
                camera_online=True,
                model_connected=False,
            )
            self.assertNotEqual(ev.blockage_state, "CONFIRMED_OVERLOADING")

        # 3rd consecutive reading <= 7 cm after push -> CONFIRMED_OVERLOADING (STUCK_WASTE)
        ev3 = evaluate_node(
            now=T0,
            readings_desc=[make_reading(3, 0, ultrasonic_cm=5.0)],
            ai_captures_desc=[],
            cycles_desc=[push_cycle],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertEqual(ev3.blockage_state, "CONFIRMED_OVERLOADING")
        self.assertTrue(ev3.stuck_waste)
        types = {a.alert_type for a in ev3.active_alerts}
        self.assertIn("stuck_waste", types)
        self.assertIn("confirmed_overloading", types)

        # 1 reading above 7 cm is NOT enough (hysteresis = 2)
        ev4 = evaluate_node(
            now=T0,
            readings_desc=[make_reading(4, 0, ultrasonic_cm=15.0)],
            ai_captures_desc=[],
            cycles_desc=[push_cycle],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertEqual(ev4.blockage_state, "CONFIRMED_OVERLOADING")

        # 2nd consecutive reading above 7 cm clears via hysteresis
        ev5 = evaluate_node(
            now=T0,
            readings_desc=[make_reading(5, 0, ultrasonic_cm=16.0)],
            ai_captures_desc=[],
            cycles_desc=[push_cycle],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertEqual(ev5.blockage_state, "NORMAL")
        self.assertFalse(ev5.stuck_waste)
        self.assertIn("stuck_waste", ev5.resolved_alert_types)

    def test_camera_rules_skipped_when_no_detector_loaded(self) -> None:
        cfg = EngineConfig(clear_hysteresis_captures=1)
        mem = EngineMemory(blockage_state="WASTE_DETECTED")

        # No detector loaded -> must NOT clear WASTE_DETECTED or report NORMAL/0%
        ev = evaluate_node(
            now=T0,
            readings_desc=[make_reading(1, 0, ultrasonic_cm=14.0)],
            ai_captures_desc=[make_capture(0, level=None, cov=None, count=0, model_connected=False)],
            cycles_desc=[],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertEqual(ev.blockage_state, "WASTE_DETECTED")
        self.assertIn("Not available", ev.ai_summary)
        self.assertIn("ai_model_not_connected", {a.alert_type for a in ev.active_alerts})

    def test_stale_telemetry_ignores_decisions(self) -> None:
        cfg = EngineConfig(stale_timeout_s=15.0, rearm_distance_cm=7.0, stuck_waste_consecutive_readings=1)
        mem = EngineMemory(blockage_state="NORMAL")
        push_cycle = CycleSnapshot("boot1-1", "push", 0, T0 - timedelta(seconds=60))

        ev = evaluate_node(
            now=T0,
            readings_desc=[make_reading(1, age_s=45.0, ultrasonic_cm=3.0)],
            ai_captures_desc=[],
            cycles_desc=[push_cycle],
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertTrue(ev.telemetry_stale)
        self.assertEqual(ev.blockage_state, "NORMAL")
        self.assertIn("esp32_offline", {a.alert_type for a in ev.active_alerts})

    def test_repeated_push_rate_and_repeated_skips_alerts(self) -> None:
        cfg = EngineConfig(push_cycles_per_hour_limit=2, max_skips_alert_threshold=3)
        mem = EngineMemory()
        cycles = [
            CycleSnapshot("b-3", "forced_after_skips", 3, T0 - timedelta(minutes=5)),
            CycleSnapshot("b-2", "push", 0, T0 - timedelta(minutes=15)),
            CycleSnapshot("b-1", "fallback", 0, T0 - timedelta(minutes=25)),
        ]
        ev = evaluate_node(
            now=T0,
            readings_desc=[make_reading(1, 0, ultrasonic_cm=12.0)],
            ai_captures_desc=[],
            cycles_desc=cycles,
            config=cfg,
            memory=mem,
            camera_online=True,
            model_connected=False,
        )
        self.assertEqual(ev.blockage_state, "CONFIRMED_OVERLOADING")
        types = {a.alert_type for a in ev.active_alerts}
        self.assertIn("repeated_pushes_without_clearing", types)
        self.assertIn("repeated_skips", types)

    def test_chamber_full_and_health_alerts(self) -> None:
        cfg = parse_engine_config(
            {
                "chamber_empty_cm": "32",
                "chamber_full_cm": "6",
                "chamber_nearly_full_pct": "80",
            }
        )
        mem = EngineMemory()
        ev = evaluate_node(
            now=T0,
            readings_desc=[make_reading(1, 0, ultrasonic_cm=5.5)],
            ai_captures_desc=[],
            cycles_desc=[],
            config=cfg,
            memory=mem,
            camera_online=False,
            model_connected=False,
            bridge_online=False,
            purge_failures_recent=["b-1: unlink permission denied"],
        )
        self.assertEqual(ev.blockage_state, "CONFIRMED_OVERLOADING")
        types = {a.alert_type for a in ev.active_alerts}
        self.assertIn("chamber_full", types)
        self.assertIn("camera_offline", types)
        self.assertIn("bridge_offline", types)
        self.assertIn("purge_failure", types)
        # Recommended action contains no flow wording
        self.assertNotIn("flow", ev.recommended_action.lower())


if __name__ == "__main__":
    unittest.main()
