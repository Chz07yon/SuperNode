"""Pure, side-effect-free decision engine for Tech Nova Smart Drainage.

No flow sensor logic and no pressure sensor logic.
Evaluates ultrasonic readings, cycle outcomes, camera AI captures (when a detector
is connected), and device health into explicit states and deduplicated alerts.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal

BlockageState = Literal[
    "NORMAL",
    "WASTE_DETECTED",
    "HIGH_ACCUMULATION",
    "CONFIRMED_OVERLOADING",
]

DataSource = Literal["hardware", "simulated"]


@dataclass(frozen=True)
class ReadingSample:
    id: int
    created_at: datetime
    ultrasonic_cm: float | None
    reading_seq: int | None = None
    boot_id: str | None = None
    cycle_id: str | None = None
    device_uptime_ms: int | None = None
    source: DataSource = "hardware"


@dataclass(frozen=True)
class AiSnapshot:
    created_at: datetime | None
    accumulation_level: str | None  # NORMAL | MODERATE | HIGH | OVERLOADING | None (no model)
    overall_coverage_pct: float | None
    top_label: str | None
    top_confidence: float | None
    object_count: int
    model_version: str = "none"
    verdict: str | None = None
    verdict_reason: str | None = None
    cycle_id: str | None = None
    camera_online: bool | None = None
    model_connected: bool | None = None
    source: DataSource = "hardware"


@dataclass(frozen=True)
class CycleSnapshot:
    cycle_id: str
    outcome: Literal["push", "skip", "fallback", "forced_after_skips"]
    skip_count: int
    finished_at: datetime
    source: DataSource = "hardware"


@dataclass(frozen=True)
class EngineConfig:
    stale_timeout_s: float = 30.0
    ai_stale_timeout_s: float = 60.0
    # Ultrasonic thresholds (seeded 7 and 5 in migration 005)
    rearm_distance_cm: float = 7.0
    detect_distance_cm: float = 5.0
    # Configurable rule thresholds (documented editable defaults when settings empty)
    high_accumulation_consecutive_captures: int = 2
    stuck_waste_consecutive_readings: int = 3
    push_cycles_per_hour_limit: int = 6
    clear_hysteresis_captures: int = 2
    waste_detected_min_level: str = "MODERATE"
    max_skips_alert_threshold: int = 3
    # Chamber calibration (None = uncalibrated; never invented)
    chamber_empty_cm: float | None = None
    chamber_full_cm: float | None = None
    chamber_nearly_full_pct: float | None = 80.0
    # Filter maintenance reminder threshold (hours; None = disabled)
    filter_inspection_hours: float | None = None


@dataclass
class EngineMemory:
    """Mutable state carried between evaluation ticks."""

    blockage_state: BlockageState = "NORMAL"
    high_acc_streak: int = 0
    clear_streak: int = 0
    stuck_clear_streak: int = 0
    ultrasonic_dropout_streak: int = 0
    stuck_waste_streak: int = 0
    last_evaluated_capture_ts: datetime | None = None
    last_push_cycle_id: str | None = None
    last_push_finished_at: datetime | None = None
    stuck_waste_active: bool = False


@dataclass(frozen=True)
class DesiredAlert:
    alert_type: str
    severity: Literal["info", "warning", "critical"]
    title: str
    message: str
    source: DataSource
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class EngineEvaluation:
    blockage_state: BlockageState
    waste_detected: bool
    high_accumulation: bool
    stuck_waste: bool
    confirmed_overloading: bool
    telemetry_stale: bool
    ai_stale: bool
    model_connected: bool
    chamber_fill_pct: float | None
    pushes_last_hour: int
    ai_summary: str
    recommended_action: str
    active_alerts: list[DesiredAlert]
    resolved_alert_types: list[str]
    state_changed: bool
    previous_state: BlockageState
    source: DataSource


_LEVEL_RANK = {
    "NORMAL": 0,
    "MODERATE": 1,
    "HIGH": 2,
    "OVERLOADING": 3,
}


def parse_engine_config(settings_map: dict[str, str | None]) -> EngineConfig:
    def _opt_float(key: str) -> float | None:
        raw = settings_map.get(key)
        if not raw or not raw.strip():
            return None
        try:
            return float(raw.strip())
        except ValueError:
            return None

    def _pos_float(key: str, default: float) -> float:
        v = _opt_float(key)
        return v if v is not None and v > 0 else default

    def _pos_int(key: str, default: int) -> int:
        v = _opt_float(key)
        return max(1, int(round(v))) if v is not None and v >= 1 else default

    stale_s = _pos_float("stale_timeout_s", 30.0)
    return EngineConfig(
        stale_timeout_s=stale_s,
        ai_stale_timeout_s=max(60.0, stale_s * 2.0),
        rearm_distance_cm=_pos_float("rearm_distance_cm", 7.0),
        detect_distance_cm=_pos_float("detect_distance_cm", 5.0),
        high_accumulation_consecutive_captures=_pos_int(
            "high_accumulation_consecutive_captures", 2
        ),
        stuck_waste_consecutive_readings=_pos_int("stuck_waste_consecutive_readings", 3),
        push_cycles_per_hour_limit=_pos_int("push_cycles_per_hour_limit", 6),
        clear_hysteresis_captures=_pos_int("clear_hysteresis_captures", 2),
        max_skips_alert_threshold=_pos_int("max_skips_before_push", 3),
        chamber_empty_cm=_opt_float("chamber_empty_cm"),
        chamber_full_cm=_opt_float("chamber_full_cm"),
        chamber_nearly_full_pct=_opt_float("chamber_nearly_full_pct") or 80.0,
        filter_inspection_hours=_opt_float("filter_inspection_hours"),
    )


def compute_chamber_fill_pct(ultrasonic_cm: float | None, cfg: EngineConfig) -> float | None:
    if ultrasonic_cm is None or cfg.chamber_empty_cm is None or cfg.chamber_full_cm is None:
        return None
    span = cfg.chamber_empty_cm - cfg.chamber_full_cm
    if span <= 0:
        return None
    pct = ((cfg.chamber_empty_cm - ultrasonic_cm) / span) * 100.0
    return round(max(0.0, min(100.0, pct)), 1)


def evaluate_node(
    *,
    now: datetime,
    readings_desc: list[ReadingSample],
    ai_captures_desc: list[AiSnapshot],
    cycles_desc: list[CycleSnapshot],
    config: EngineConfig,
    memory: EngineMemory,
    camera_online: bool | None = None,
    model_connected: bool = False,
    bridge_online: bool = True,
    purge_failures_recent: list[str] | None = None,
    last_filter_maintenance_at: datetime | None = None,
    mechanical_failure_msg: str | None = None,
) -> EngineEvaluation:
    """Evaluate current node telemetry, ultrasonic persistence, cycle history, and camera captures."""
    previous_state = memory.blockage_state
    latest = readings_desc[0] if readings_desc else None
    latest_ai = ai_captures_desc[0] if ai_captures_desc else None

    source: DataSource = "hardware"
    if latest and latest.source == "simulated":
        source = "simulated"
    elif latest_ai and latest_ai.source == "simulated":
        source = "simulated"
    elif cycles_desc and cycles_desc[0].source == "simulated":
        source = "simulated"

    active_alerts: list[DesiredAlert] = []
    resolved_types: list[str] = []

    # 1. Health & Connectivity checks
    telemetry_age_s = (now - latest.created_at).total_seconds() if latest else float("inf")
    telemetry_stale = latest is None or telemetry_age_s > config.stale_timeout_s

    if not bridge_online:
        active_alerts.append(
            DesiredAlert(
                alert_type="bridge_offline",
                severity="critical",
                title="Bridge Service Offline",
                message="Local laptop bridge heartbeat has stopped.",
                source=source,
            )
        )
    else:
        resolved_types.append("bridge_offline")

    if telemetry_stale:
        active_alerts.append(
            DesiredAlert(
                alert_type="esp32_offline",
                severity="critical",
                title="ESP32 Controller Offline",
                message=(
                    "No readings received yet from main ESP32."
                    if latest is None
                    else f"Main ESP32 telemetry stale ({int(telemetry_age_s)}s > {int(config.stale_timeout_s)}s)."
                ),
                source=source,
                metadata={"age_seconds": None if latest is None else round(telemetry_age_s, 1)},
            )
        )
    else:
        resolved_types.append("esp32_offline")

    if camera_online is False:
        active_alerts.append(
            DesiredAlert(
                alert_type="camera_offline",
                severity="warning",
                title="ESP32-CAM Offline",
                message="Bridge cannot reach ESP32-CAM /status endpoint.",
                source=source,
            )
        )
    elif camera_online is True:
        resolved_types.append("camera_offline")

    if not model_connected:
        active_alerts.append(
            DesiredAlert(
                alert_type="ai_model_not_connected",
                severity="warning",
                title="AI Model Not Connected",
                message="Empty model slot active (NullDetector). Returning PUSH ('no-ai') so ultrasonic cleaning continues.",
                source=source,
            )
        )
    else:
        resolved_types.append("ai_model_not_connected")

    if purge_failures_recent:
        active_alerts.append(
            DesiredAlert(
                alert_type="purge_failure",
                severity="warning",
                title="Ephemeral Image Purge Failure",
                message=f"Failed to purge transient image copy: {purge_failures_recent[-1]}",
                source=source,
                metadata={"failures": purge_failures_recent[-5:]},
            )
        )
    else:
        resolved_types.append("purge_failure")

    if mechanical_failure_msg:
        active_alerts.append(
            DesiredAlert(
                alert_type="mechanical_failure",
                severity="critical",
                title="Mechanical / Pusher Failure",
                message=mechanical_failure_msg,
                source=source,
            )
        )
    else:
        resolved_types.append("mechanical_failure")

    # 2. Ultrasonic dropout check
    if not telemetry_stale and latest is not None:
        if latest.ultrasonic_cm is None:
            memory.ultrasonic_dropout_streak += 1
        else:
            memory.ultrasonic_dropout_streak = 0
            resolved_types.append("ultrasonic_sensor_stale")

        if memory.ultrasonic_dropout_streak >= 2:
            active_alerts.append(
                DesiredAlert(
                    alert_type="ultrasonic_sensor_stale",
                    severity="warning",
                    title="Ultrasonic Sensor Stale / Dropout",
                    message="ESP32 is online but ultrasonic distance readings are NULL.",
                    source=source,
                    metadata={"streak": memory.ultrasonic_dropout_streak},
                )
            )

    # 3. Chamber calibration thresholds (live even without AI model)
    chamber_fill_pct = (
        compute_chamber_fill_pct(latest.ultrasonic_cm, config)
        if (latest is not None and not telemetry_stale)
        else None
    )
    chamber_full = False
    if chamber_fill_pct is not None:
        if chamber_fill_pct >= 95.0 or (
            latest is not None
            and latest.ultrasonic_cm is not None
            and config.chamber_full_cm is not None
            and latest.ultrasonic_cm <= config.chamber_full_cm
        ):
            chamber_full = True
            active_alerts.append(
                DesiredAlert(
                    alert_type="chamber_full",
                    severity="critical",
                    title="Collection Chamber Full",
                    message=f"Collection chamber reached {chamber_fill_pct}% capacity. Empty chamber immediately.",
                    source=source,
                    metadata={"fill_pct": chamber_fill_pct},
                )
            )
        else:
            resolved_types.append("chamber_full")
            if (
                config.chamber_nearly_full_pct is not None
                and chamber_fill_pct >= config.chamber_nearly_full_pct
            ):
                active_alerts.append(
                    DesiredAlert(
                        alert_type="chamber_nearly_full",
                        severity="warning",
                        title="Collection Chamber Nearly Full",
                        message=f"Collection chamber is at {chamber_fill_pct}% (threshold {config.chamber_nearly_full_pct}%).",
                        source=source,
                        metadata={"fill_pct": chamber_fill_pct},
                    )
                )
            else:
                resolved_types.append("chamber_nearly_full")

    # 4. Push rate & Repeated Skips rules (live even without AI model)
    one_hour_ago = now - timedelta(hours=1)
    push_cycles_1h = [
        c
        for c in cycles_desc
        if c.outcome in ("push", "fallback", "forced_after_skips")
        and c.finished_at >= one_hour_ago
    ]
    pushes_last_hour = len(push_cycles_1h)
    repeated_pushes_excess = pushes_last_hour > config.push_cycles_per_hour_limit

    if repeated_pushes_excess:
        active_alerts.append(
            DesiredAlert(
                alert_type="repeated_pushes_without_clearing",
                severity="critical",
                title="Repeated Pushes Without Clearing",
                message=(
                    f"{pushes_last_hour} push cycles in the last hour exceeded limit "
                    f"({config.push_cycles_per_hour_limit}/hr). Inspect filters and check pusher."
                ),
                source=source,
                metadata={
                    "pushes_last_hour": pushes_last_hour,
                    "limit": config.push_cycles_per_hour_limit,
                },
            )
        )
    else:
        resolved_types.append("repeated_pushes_without_clearing")

    latest_cycle = cycles_desc[0] if cycles_desc else None
    if latest_cycle and (
        latest_cycle.outcome == "forced_after_skips"
        or latest_cycle.skip_count >= config.max_skips_alert_threshold
    ):
        active_alerts.append(
            DesiredAlert(
                alert_type="repeated_skips",
                severity="warning",
                title="Repeated Skips Triggered Forced Push",
                message=(
                    f"Cycle {latest_cycle.cycle_id} reached {latest_cycle.skip_count} skip(s) "
                    f"({latest_cycle.outcome}). Check camera and inspect filters."
                ),
                source=source,
                metadata={
                    "cycle_id": latest_cycle.cycle_id,
                    "skip_count": latest_cycle.skip_count,
                    "outcome": latest_cycle.outcome,
                },
            )
        )
    elif latest_cycle and latest_cycle.outcome == "push" and latest_cycle.skip_count == 0:
        resolved_types.append("repeated_skips")

    # 5. STUCK_WASTE rule (ultrasonic persistence after push/fallback; live without AI model)
    latest_push = next(
        (c for c in cycles_desc if c.outcome in ("push", "fallback", "forced_after_skips")),
        None,
    )
    if latest_push is not None and latest_push.cycle_id != memory.last_push_cycle_id:
        memory.last_push_cycle_id = latest_push.cycle_id
        memory.last_push_finished_at = latest_push.finished_at
        memory.stuck_waste_streak = 0
        memory.stuck_waste_active = False

    if not telemetry_stale and latest is not None and latest.ultrasonic_cm is not None:
        if memory.last_push_finished_at is not None and latest.created_at >= memory.last_push_finished_at:
            if latest.ultrasonic_cm <= config.rearm_distance_cm:
                memory.stuck_waste_streak += 1
                memory.stuck_clear_streak = 0
                if memory.stuck_waste_streak >= config.stuck_waste_consecutive_readings:
                    memory.stuck_waste_active = True
            else:
                # Ultrasonic cleared above rearm_distance_cm -> reset streak and apply hysteresis
                memory.stuck_waste_streak = 0
                if memory.stuck_waste_active:
                    memory.stuck_clear_streak += 1
                    if memory.stuck_clear_streak >= config.clear_hysteresis_captures:
                        memory.stuck_waste_active = False
                        memory.stuck_clear_streak = 0
                        resolved_types.append("stuck_waste")
                else:
                    resolved_types.append("stuck_waste")
        elif latest.ultrasonic_cm > config.rearm_distance_cm:
            memory.stuck_waste_streak = 0
            if memory.stuck_waste_active:
                memory.stuck_clear_streak += 1
                if memory.stuck_clear_streak >= config.clear_hysteresis_captures:
                    memory.stuck_waste_active = False
                    memory.stuck_clear_streak = 0
                    resolved_types.append("stuck_waste")

    if memory.stuck_waste_active:
        active_alerts.append(
            DesiredAlert(
                alert_type="stuck_waste",
                severity="critical",
                title="Stuck Waste Persisting After Push",
                message=(
                    f"Ultrasonic distance remained <= {config.rearm_distance_cm} cm for "
                    f"{memory.stuck_waste_streak} consecutive reading(s) after push. Check pusher and inspect filters."
                ),
                source=source,
                metadata={
                    "ultrasonic_cm": latest.ultrasonic_cm if latest else None,
                    "rearm_distance_cm": config.rearm_distance_cm,
                    "streak": memory.stuck_waste_streak,
                },
            )
        )
    else:
        resolved_types.append("stuck_waste")

    # 6. Camera AI rules (ONLY evaluated when a real detector is connected and AI source is fresh)
    ai_age_s = (
        (now - latest_ai.created_at).total_seconds()
        if (latest_ai and latest_ai.created_at)
        else float("inf")
    )
    ai_stale = (not model_connected) or latest_ai is None or ai_age_s > config.ai_stale_timeout_s

    waste_detected = False
    high_accumulation = False

    if not model_connected:
        ai_summary = "Not available until a model is connected"
        # CRITICAL: Skip camera rules; never treat no-model as "clear"
    elif ai_stale or latest_ai is None or latest_ai.accumulation_level is None:
        ai_summary = "Camera AI capture unavailable or stale"
    else:
        level = latest_ai.accumulation_level.upper()
        cov_txt = (
            f"{latest_ai.overall_coverage_pct:.1f}%"
            if latest_ai.overall_coverage_pct is not None
            else "—"
        )
        ai_summary = f"{level} ({latest_ai.object_count} obj, {cov_txt})"

        min_rank = _LEVEL_RANK.get(config.waste_detected_min_level.upper(), 1)
        cur_rank = _LEVEL_RANK.get(level, 0)
        waste_detected = cur_rank >= min_rank

        # Count consecutive HIGH/OVERLOADING captures
        consec_high = 0
        for cap in ai_captures_desc:
            if not cap.model_connected or not cap.accumulation_level:
                break
            if cap.accumulation_level.upper() in ("HIGH", "OVERLOADING"):
                consec_high += 1
            else:
                break
        memory.high_acc_streak = consec_high
        high_accumulation = consec_high >= config.high_accumulation_consecutive_captures

        # Hysteresis clear tracking when camera is healthy and ultrasonic is clear
        if level == "NORMAL" and not memory.stuck_waste_active and not chamber_full and not repeated_pushes_excess:
            memory.clear_streak += 1
        elif level in ("HIGH", "OVERLOADING"):
            memory.clear_streak = 0

    # 7. State machine transitions (ignore state changes if primary telemetry is stale)
    confirmed_overloading = memory.stuck_waste_active or chamber_full or repeated_pushes_excess
    next_state: BlockageState = previous_state

    if telemetry_stale:
        # Ignore decision transitions when telemetry is stale
        next_state = previous_state
    else:
        if confirmed_overloading:
            next_state = "CONFIRMED_OVERLOADING"
            memory.clear_streak = 0
        elif previous_state == "CONFIRMED_OVERLOADING":
            # If ultrasonic stuck-waste hysteresis already cleared and no other overload condition holds
            if not model_connected:
                if (
                    latest is not None
                    and latest.ultrasonic_cm is not None
                    and latest.ultrasonic_cm > config.rearm_distance_cm
                ):
                    next_state = "NORMAL"
                    memory.clear_streak = 0
                else:
                    next_state = "CONFIRMED_OVERLOADING"
            elif not ai_stale and latest_ai is not None and latest_ai.accumulation_level == "NORMAL":
                if memory.clear_streak >= config.clear_hysteresis_captures:
                    next_state = "HIGH_ACCUMULATION" if high_accumulation else ("WASTE_DETECTED" if waste_detected else "NORMAL")
                    memory.clear_streak = 0
            else:
                next_state = "CONFIRMED_OVERLOADING"
        elif high_accumulation:
            next_state = "HIGH_ACCUMULATION"
        elif waste_detected:
            next_state = "WASTE_DETECTED"
        else:
            # Never clear camera-driven states when model is disconnected or AI is stale
            if model_connected and not ai_stale:
                next_state = "NORMAL"
            elif previous_state in ("WASTE_DETECTED", "HIGH_ACCUMULATION"):
                next_state = previous_state
            else:
                next_state = "NORMAL"

    memory.blockage_state = next_state
    state_changed = next_state != previous_state

    # 8. State-based alerts & recommended action (only allowed phrases)
    if next_state == "CONFIRMED_OVERLOADING":
        if chamber_full:
            recommended_action = "Empty chamber immediately and inspect filters."
        elif memory.stuck_waste_active or repeated_pushes_excess:
            recommended_action = "Check pusher, inspect filters, and empty chamber if full."
        else:
            recommended_action = "Inspect filters and empty chamber."
        active_alerts.append(
            DesiredAlert(
                alert_type="confirmed_overloading",
                severity="critical",
                title="Confirmed Overloading",
                message=recommended_action,
                source=source,
                metadata={
                    "stuck_waste": memory.stuck_waste_active,
                    "chamber_full": chamber_full,
                    "pushes_last_hour": pushes_last_hour,
                },
            )
        )
        resolved_types.extend(["high_accumulation", "waste_detected"])
    elif next_state == "HIGH_ACCUMULATION":
        recommended_action = "Inspect filters and check pusher readiness."
        active_alerts.append(
            DesiredAlert(
                alert_type="high_accumulation",
                severity="warning",
                title="High Waste Accumulation",
                message=f"High accumulation across {memory.high_acc_streak} consecutive captures ({ai_summary}).",
                source=source,
                metadata={"consecutive_captures": memory.high_acc_streak},
            )
        )
        resolved_types.extend(["confirmed_overloading", "waste_detected"])
    elif next_state == "WASTE_DETECTED":
        recommended_action = "Inspect filters; monitor pusher cycle."
        active_alerts.append(
            DesiredAlert(
                alert_type="waste_detected",
                severity="info",
                title="Waste Detected on Camera",
                message=f"Camera detected waste ({ai_summary}).",
                source=source,
            )
        )
        resolved_types.extend(["confirmed_overloading", "high_accumulation"])
    else:
        if telemetry_stale:
            recommended_action = "Check ESP32 power/Wi-Fi and check camera connection."
        elif camera_online is False:
            recommended_action = "Check camera connection and inspect filters."
        elif not model_connected:
            recommended_action = "Routine ultrasonic monitoring active; inspect filters periodically."
        else:
            recommended_action = "System nominal; inspect filters during routine schedule."
        resolved_types.extend(["confirmed_overloading", "high_accumulation", "waste_detected"])

    # 9. Optional filter maintenance interval reminder
    if (
        config.filter_inspection_hours is not None
        and last_filter_maintenance_at is not None
        and (now - last_filter_maintenance_at).total_seconds() >= config.filter_inspection_hours * 3600.0
    ):
        active_alerts.append(
            DesiredAlert(
                alert_type="filter_inspection_required",
                severity="warning",
                title="Scheduled Filter Inspection Due",
                message="Inspect filters and clean debris screens.",
                source=source,
            )
        )

    return EngineEvaluation(
        blockage_state=next_state,
        waste_detected=waste_detected,
        high_accumulation=high_accumulation,
        stuck_waste=memory.stuck_waste_active,
        confirmed_overloading=next_state == "CONFIRMED_OVERLOADING",
        telemetry_stale=telemetry_stale,
        ai_stale=ai_stale,
        model_connected=model_connected,
        chamber_fill_pct=chamber_fill_pct,
        pushes_last_hour=pushes_last_hour,
        ai_summary=ai_summary,
        recommended_action=recommended_action,
        active_alerts=active_alerts,
        resolved_alert_types=sorted(set(resolved_types)),
        state_changed=state_changed,
        previous_state=previous_state,
        source=source,
    )
