"""Unit tests for the pure Phase 5 decision engine."""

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
    CommandSnapshot,
    EngineConfig,
    EngineMemory,
    ReadingSample,
    evaluate_node,
)


NOW = datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc)


def make_reading(
    idx: int,
    age_s: int,
    pulses_per_sec: float | None,
    ultrasonic_cm: float | None = 25.0,
    flow_l_min: float | None = None,
    source: str = "hardware",
) -> ReadingSample:
    pulses = int(round(pulses_per_sec * 2)) if pulses_per_sec is not None else None
    interval_ms = 2000 if pulses is not None else None
    return ReadingSample(
        id=idx,
        created_at=NOW - timedelta(seconds=age_s),
        ultrasonic_cm=ultrasonic_cm,
        flow_pulses=pulses,
        flow_interval_ms=interval_ms,
        pulses_per_sec=pulses_per_sec,
        flow_l_min=flow_l_min,
        source="simulated" if source == "simulated" else "hardware",
    )


def make_ai(
    level: str = "NORMAL",
    age_s: int = 2,
    obj_count: int = 0,
    cov: float = 0.0,
    camera_online: bool = True,
    model_connected: bool = True,
) -> AiSnapshot:
    return AiSnapshot(
        created_at=NOW - timedelta(seconds=age_s),
        accumulation_level=level,
        overall_coverage_pct=cov,
        top_label="plastic_bag" if obj_count > 0 else "no_waste",
        top_confidence=0.88 if obj_count > 0 else 0.0,
        object_count=obj_count,
        camera_online=camera_online,
        model_connected=model_connected,
    )


class DecisionEngineTests(unittest.TestCase):
    def test_dry_drain_zero_flow_must_not_alert(self) -> None:
        """Zero flow in a dry drain is normal and must NEVER raise flow_drop or blockage alerts."""
        readings = [make_reading(i, i * 5, 0.0) for i in range(8)]
        mem = EngineMemory()
        cfg = EngineConfig()

        ev = evaluate_node(
            now=NOW,
            readings_desc=readings,
            ai_state=make_ai("NORMAL", obj_count=0, cov=0.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )

        self.assertEqual(ev.blockage_state, "NORMAL")
        self.assertFalse(ev.flow_drop)
        self.assertFalse(ev.potential_blockage)
        self.assertFalse(ev.confirmed_overloading)
        self.assertEqual(ev.active_alerts, [])

    def test_rain_stops_without_waste_settles_to_normal(self) -> None:
        """Active flow dropping to 0 without AI waste must not escalate to blockage and settles once dry."""
        readings = [
            make_reading(10, 0, 0.0),
            make_reading(9, 5, 0.0),
            make_reading(8, 10, 0.0),
            make_reading(7, 15, 0.0),
            make_reading(6, 20, 12.0),
            make_reading(5, 25, 12.5),
            make_reading(4, 30, 11.8),
        ]
        mem = EngineMemory()
        cfg = EngineConfig()
        ev = evaluate_node(
            now=NOW,
            readings_desc=readings,
            ai_state=make_ai("NORMAL", obj_count=0, cov=0.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev.blockage_state, "NORMAL")
        self.assertFalse(ev.flow_drop)
        self.assertEqual(ev.active_alerts, [])

    def test_escalation_in_order_and_hysteresis_clearing(self) -> None:
        """Verify NORMAL -> WASTE_DETECTED -> POTENTIAL_BLOCKAGE -> CONFIRMED_OVERLOADING -> hysteresis clear."""
        mem = EngineMemory()
        cfg = EngineConfig(confirm_windows=2, clear_windows=2, flow_drop_pct=50.0, flow_recovery_margin_pct=15.0)

        # Baseline active flow ~20 pulses/sec
        baseline = [
            make_reading(3, 5, 20.0),
            make_reading(2, 10, 21.0),
            make_reading(1, 15, 19.5),
        ]

        # Step 1: Waste appears (HIGH), flow still healthy -> WASTE_DETECTED
        ev1 = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(4, 0, 18.0)] + baseline,
            ai_state=make_ai("HIGH", obj_count=4, cov=28.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev1.blockage_state, "WASTE_DETECTED")
        self.assertFalse(ev1.flow_drop)
        self.assertEqual([a.alert_type for a in ev1.active_alerts], ["waste_detected"])
        self.assertEqual(ev1.active_alerts[0].severity, "info")

        # Step 2: Flow drops sharply (2.0 pulses/s) + AI HIGH -> POTENTIAL_BLOCKAGE (window 1)
        ev2 = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(5, 0, 2.0)] + baseline,
            ai_state=make_ai("HIGH", obj_count=5, cov=32.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev2.blockage_state, "POTENTIAL_BLOCKAGE")
        self.assertTrue(ev2.flow_drop)
        self.assertTrue(ev2.potential_blockage)
        self.assertFalse(ev2.confirmed_overloading)

        # Step 3: Persists for confirm_windows=2 -> CONFIRMED_OVERLOADING
        ev3 = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(6, 0, 1.5), make_reading(5, 5, 2.0)] + baseline,
            ai_state=make_ai("OVERLOADING", obj_count=8, cov=48.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev3.blockage_state, "CONFIRMED_OVERLOADING")
        self.assertTrue(ev3.confirmed_overloading)
        alert_types = {a.alert_type for a in ev3.active_alerts}
        self.assertIn("confirmed_overloading", alert_types)
        self.assertIn("filter_inspection_required", alert_types)

        # Step 4: 1st recovered sample -> hysteresis holds CONFIRMED_OVERLOADING
        ev4 = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(7, 0, 18.0)] + baseline,
            ai_state=make_ai("NORMAL", obj_count=0, cov=0.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev4.blockage_state, "CONFIRMED_OVERLOADING")

        # Step 5: 2nd consecutive recovered sample -> clears back to NORMAL
        ev5 = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(8, 0, 19.0), make_reading(7, 5, 18.0)] + baseline,
            ai_state=make_ai("NORMAL", obj_count=0, cov=0.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertEqual(ev5.blockage_state, "NORMAL")
        self.assertIn("confirmed_overloading", ev5.resolved_alert_types)

    def test_stale_telemetry_ignores_blockage_and_alerts_offline(self) -> None:
        """Stale readings must emit esp32_offline and freeze blockage decisions."""
        mem = EngineMemory(blockage_state="NORMAL")
        cfg = EngineConfig(stale_timeout_s=15.0)
        stale_reading = make_reading(1, age_s=30, pulses_per_sec=1.0)

        ev = evaluate_node(
            now=NOW,
            readings_desc=[stale_reading],
            ai_state=make_ai("OVERLOADING", obj_count=10, cov=60.0),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertTrue(ev.telemetry_stale)
        self.assertEqual(ev.blockage_state, "NORMAL")
        self.assertFalse(ev.confirmed_overloading)
        self.assertEqual([a.alert_type for a in ev.active_alerts], ["esp32_offline"])

    def test_stale_ai_prevents_blockage_escalation(self) -> None:
        """Old/stale AI detections must not combine with flow drop to trigger POTENTIAL_BLOCKAGE."""
        mem = EngineMemory()
        cfg = EngineConfig(stale_timeout_s=15.0, ai_stale_timeout_s=30.0)
        readings = [
            make_reading(4, 0, pulses_per_sec=2.0),
            make_reading(3, 5, pulses_per_sec=20.0),
            make_reading(2, 10, pulses_per_sec=20.0),
            make_reading(1, 15, pulses_per_sec=20.0),
        ]
        stale_ai = make_ai("OVERLOADING", age_s=90, obj_count=10, cov=55.0)
        ev = evaluate_node(
            now=NOW,
            readings_desc=readings,
            ai_state=stale_ai,
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertTrue(ev.ai_stale)
        self.assertEqual(ev.blockage_state, "FLOW_DROP")
        self.assertFalse(ev.potential_blockage)

    def test_system_alerts_chamber_sensors_camera_and_mechanical_failure(self) -> None:
        """Verify chamber, sensor dropout, camera offline, AI unavailable, and failed command alerts."""
        mem = EngineMemory()
        cfg = EngineConfig(chamber_empty_cm=30.0, chamber_full_cm=5.0, chamber_nearly_full_pct=80.0)

        # Run twice so sensor dropout streak hits 2
        readings = [
            make_reading(2, 0, pulses_per_sec=None, ultrasonic_cm=None),
            make_reading(1, 5, pulses_per_sec=None, ultrasonic_cm=None),
        ]
        failed_cmd = CommandSnapshot(
            id="cmd-1",
            action="push_cycle",
            servo="MG996R",
            status="failed",
            result="error: servo hard timeout reached",
            created_at=NOW,
        )

        evaluate_node(
            now=NOW,
            readings_desc=readings,
            ai_state=make_ai("NORMAL", camera_online=False, model_connected=False),
            recent_commands_desc=[failed_cmd],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        ev = evaluate_node(
            now=NOW,
            readings_desc=readings,
            ai_state=make_ai("NORMAL", camera_online=False, model_connected=False),
            recent_commands_desc=[failed_cmd],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        types = {a.alert_type for a in ev.active_alerts}
        self.assertIn("sensor_ultrasonic_stale", types)
        self.assertIn("sensor_flow_stale", types)
        self.assertIn("camera_offline", types)
        self.assertIn("ai_model_unavailable", types)
        self.assertIn("mechanical_failure", types)

        # Now ultrasonic reports 5.0 cm (100% full)
        ev_full = evaluate_node(
            now=NOW,
            readings_desc=[make_reading(3, 0, pulses_per_sec=5.0, ultrasonic_cm=5.0)],
            ai_state=make_ai("NORMAL"),
            recent_commands_desc=[],
            last_filter_maintenance_at=NOW,
            config=cfg,
            memory=mem,
        )
        self.assertIn("chamber_full", {a.alert_type for a in ev_full.active_alerts})


if __name__ == "__main__":
    unittest.main()
