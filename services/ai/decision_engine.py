"""Pure, side-effect-free decision engine for Tech Nova Smart Drainage.

All inputs are immutable snapshots/records and all outputs are explicit
state transitions + desired open/resolved system and blockage alerts.
Designed to be unit-tested cleanly and portable to an Edge Function later.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

BlockageState = Literal[
    "NORMAL",
    "WASTE_DETECTED",
    "FLOW_DROP",
    "POTENTIAL_BLOCKAGE",
    "CONFIRMED_OVERLOADING",
]

DataSource = Literal["hardware", "simulated"]


@dataclass(frozen=True)
class ReadingSample:
    id: int
    created_at: datetime
    ultrasonic_cm: float | None
    flow_pulses: int | None
    flow_interval_ms: int | None
    pulses_per_sec: float | None
    flow_l_min: float | None
    source: DataSource = "hardware"


@dataclass(frozen=True)
class AiSnapshot:
    created_at: datetime | None
    accumulation_level: str  # NORMAL | MODERATE | HIGH | OVERLOADING
    overall_coverage_pct: float | None
    top_label: str | None
    top_confidence: float | None
    object_count: int
    camera_online: bool | None = None
    model_connected: bool | None = None
    source: DataSource = "hardware"


@dataclass(frozen=True)
class CommandSnapshot:
    id: str
    action: str
    servo: str
    status: str
    result: str | None
    created_at: datetime
    source: DataSource = "hardware"


@dataclass(frozen=True)
class EngineConfig:
    stale_timeout_s: float = 15.0
    ai_stale_timeout_s: float = 30.0
    # Flow drop parameters
    flow_drop_pct: float = 50.0  # Fires if flow drops by >= drop_pct% from active baseline
    flow_recovery_margin_pct: float = 15.0  # Hysteresis margin to clear flow drop
    active_min_l_min: float = 0.8
    active_min_pulses_per_sec: float = 2.5
    baseline_window_size: int = 12
    # Persistence & hysteresis
    confirm_windows: int = 3
    clear_windows: int = 2
    # Chamber calibration (None = uncalibrated)
    chamber_empty_cm: float | None = None
    chamber_full_cm: float | None = None
    chamber_nearly_full_pct: float | None = 80.0
    # Filter maintenance reminder threshold (hours; None = disabled)
    filter_inspection_hours: float | None = None


@dataclass
class EngineMemory:
    """Mutable state carried between 5 s evaluation ticks."""

    blockage_state: BlockageState = "NORMAL"
    potential_streak: int = 0
    clear_streak: int = 0
    ultrasonic_dropout_streak: int = 0
    flow_dropout_streak: int = 0
    last_failed_command_id: str | None = None
    active_flow_baseline: list[float] = field(default_factory=list)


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
    flow_drop: bool
    potential_blockage: bool
    confirmed_overloading: bool
    telemetry_stale: bool
    ai_stale: bool
    current_flow: float | None
    previous_flow: float | None
    baseline_flow: float | None
    flow_change_pct: float | None
    flow_unit: str
    chamber_fill_pct: float | None
    ai_summary: str
    recommended_action: str
    active_alerts: list[DesiredAlert]
    resolved_alert_types: list[str]
    state_changed: bool
    previous_state: BlockageState
    source: DataSource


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

    stale_s = _pos_float("stale_timeout_s", 15.0)
    return EngineConfig(
        stale_timeout_s=stale_s,
        ai_stale_timeout_s=max(30.0, stale_s * 2.0),
        flow_drop_pct=min(95.0, max(5.0, _pos_float("blockage_flow_drop_pct", 50.0))),
        active_min_l_min=_pos_float("flow_active_min_l_min", 0.8),
        active_min_pulses_per_sec=_pos_float("flow_active_min_pulses_per_sec", 2.5),
        confirm_windows=_pos_int("blockage_persistence_window_s", 3)
        if _opt_float("blockage_persistence_window_s") and _opt_float("blockage_persistence_window_s") <= 10
        else max(2, int(round(_pos_float("blockage_persistence_window_s", 15.0) / 5.0))),
        clear_windows=_pos_int("blockage_clear_windows", 2),
        chamber_empty_cm=_opt_float("chamber_empty_cm"),
        chamber_full_cm=_opt_float("chamber_full_cm"),
        chamber_nearly_full_pct=_opt_float("chamber_nearly_full_pct"),
    )


def compute_chamber_fill_pct(
    ultrasonic_cm: float | None,
    empty_cm: float | None,
    full_cm: float | None,
) -> float | None:
    if ultrasonic_cm is None or empty_cm is None or full_cm is None:
        return None
    span = empty_cm - full_cm
    if span <= 0:
        return None
    pct = ((empty_cm - ultrasonic_cm) / span) * 100.0
    return round(max(0.0, min(100.0, pct)), 1)


def _select_flow_metric(
    reading: ReadingSample, use_l_min: bool
) -> float | None:
    if reading.flow_pulses is None or reading.flow_interval_ms is None or reading.flow_interval_ms <= 0:
        return None
    if use_l_min and reading.flow_l_min is not None:
        return float(reading.flow_l_min)
    if reading.pulses_per_sec is not None:
        return float(reading.pulses_per_sec)
    return float(reading.flow_pulses) / (float(reading.flow_interval_ms) / 1000.0)


def evaluate_node(
    *,
    now: datetime,
    readings_desc: list[ReadingSample],
    ai_state: AiSnapshot | None,
    recent_commands_desc: list[CommandSnapshot],
    last_filter_maintenance_at: datetime | None,
    config: EngineConfig,
    memory: EngineMemory,
) -> EngineEvaluation:
    """Pure evaluation function returning blockage state, diagnostics, and desired alerts."""
    previous_state = memory.blockage_state
    latest = readings_desc[0] if readings_desc else None
    prev_reading = readings_desc[1] if len(readings_desc) > 1 else None
    source: DataSource = latest.source if latest else (ai_state.source if ai_state else "hardware")

    desired_alerts: list[DesiredAlert] = []
    resolved_types: list[str] = []

    # 1. Telemetry freshness (ESP32 offline / stale check)
    telemetry_stale = True
    reading_age_s: float | None = None
    if latest is not None:
        reading_age_s = max(0.0, (now - latest.created_at).total_seconds())
        telemetry_stale = reading_age_s > config.stale_timeout_s

    if latest is None or telemetry_stale:
        msg = (
            "No telemetry readings received yet."
            if latest is None
            else f"ESP32 offline: last reading was {int(reading_age_s or 0)}s ago (timeout {int(config.stale_timeout_s)}s)."
        )
        if latest is not None:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="esp32_offline",
                    severity="critical",
                    title="ESP32 Controller Offline",
                    message=msg,
                    source=source,
                    metadata={"age_s": reading_age_s, "timeout_s": config.stale_timeout_s},
                )
            )
    else:
        resolved_types.append("esp32_offline")

    # 2. Individual sensor dropout checks (only when ESP32 is online)
    if not telemetry_stale and latest is not None:
        if latest.ultrasonic_cm is None:
            memory.ultrasonic_dropout_streak += 1
        else:
            memory.ultrasonic_dropout_streak = 0
            resolved_types.append("sensor_ultrasonic_stale")

        if latest.flow_pulses is None or latest.flow_interval_ms is None:
            memory.flow_dropout_streak += 1
        else:
            memory.flow_dropout_streak = 0
            resolved_types.append("sensor_flow_stale")

        if memory.ultrasonic_dropout_streak >= 2:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="sensor_ultrasonic_stale",
                    severity="warning",
                    title="Ultrasonic Sensor Stale / Dropout",
                    message="ESP32 is online but ultrasonic distance readings are missing.",
                    source=source,
                    metadata={"streak": memory.ultrasonic_dropout_streak},
                )
            )

        if memory.flow_dropout_streak >= 2:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="sensor_flow_stale",
                    severity="warning",
                    title="Flow Sensor Stale / Dropout",
                    message="ESP32 is online but flow pulse readings are missing.",
                    source=source,
                    metadata={"streak": memory.flow_dropout_streak},
                )
            )

    # 3. Chamber capacity alerts
    chamber_fill_pct = (
        compute_chamber_fill_pct(
            latest.ultrasonic_cm,
            config.chamber_empty_cm,
            config.chamber_full_cm,
        )
        if (latest is not None and not telemetry_stale)
        else None
    )

    if chamber_fill_pct is not None:
        if chamber_fill_pct >= 95.0:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="chamber_full",
                    severity="critical",
                    title="Collection Chamber Full",
                    message=f"Collection chamber reached {chamber_fill_pct}% capacity.",
                    source=source,
                    metadata={"fill_pct": chamber_fill_pct},
                )
            )
            resolved_types.append("chamber_nearly_full")
        else:
            resolved_types.append("chamber_full")
            if (
                config.chamber_nearly_full_pct is not None
                and chamber_fill_pct >= config.chamber_nearly_full_pct
            ):
                desired_alerts.append(
                    DesiredAlert(
                        alert_type="chamber_nearly_full",
                        severity="warning",
                        title="Collection Chamber Nearly Full",
                        message=f"Collection chamber at {chamber_fill_pct}% (threshold {config.chamber_nearly_full_pct}%).",
                        source=source,
                        metadata={"fill_pct": chamber_fill_pct},
                    )
                )
            elif (
                config.chamber_nearly_full_pct is None
                or chamber_fill_pct <= max(0.0, config.chamber_nearly_full_pct - 5.0)
            ):
                resolved_types.append("chamber_nearly_full")

    # 4. Camera / AI availability alerts
    ai_stale = True
    if ai_state is not None:
        if ai_state.camera_online is False:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="camera_offline",
                    severity="warning",
                    title="Camera Offline",
                    message="Drain channel camera feed is unavailable (CAMERA OFFLINE).",
                    source="hardware",
                )
            )
        elif ai_state.camera_online is True:
            resolved_types.append("camera_offline")

        if ai_state.model_connected is False:
            desired_alerts.append(
                DesiredAlert(
                    alert_type="ai_model_unavailable",
                    severity="warning",
                    title="AI Model Unavailable",
                    message="YOLO model weights are not loaded (AI MODEL NOT CONNECTED).",
                    source="hardware",
                )
            )
        elif ai_state.model_connected is True:
            resolved_types.append("ai_model_unavailable")

        if ai_state.created_at is not None:
            ai_age_s = max(0.0, (now - ai_state.created_at).total_seconds())
            ai_stale = ai_age_s > config.ai_stale_timeout_s

    # 5. Mechanical / servo failure alerts (from failed commands)
    latest_cmd = recent_commands_desc[0] if recent_commands_desc else None
    if latest_cmd is not None:
        if latest_cmd.status == "failed":
            desired_alerts.append(
                DesiredAlert(
                    alert_type="mechanical_failure",
                    severity="critical",
                    title="Servo / Mechanical Failure",
                    message=f"Command {latest_cmd.action} on {latest_cmd.servo} failed: {latest_cmd.result or 'no details'}.",
                    source=latest_cmd.source,
                    metadata={"command_id": latest_cmd.id, "servo": latest_cmd.servo},
                )
            )
        elif latest_cmd.status == "done":
            resolved_types.append("mechanical_failure")

    # 6. Flow drop analysis (rolling baseline of ACTIVE flow; dry drain 0 flow != fault)
    use_l_min = latest is not None and latest.flow_l_min is not None
    flow_unit = "L/min" if use_l_min else "pulses/sec"
    active_min = config.active_min_l_min if use_l_min else config.active_min_pulses_per_sec

    current_flow = _select_flow_metric(latest, use_l_min) if latest is not None else None
    previous_flow = _select_flow_metric(prev_reading, use_l_min) if prev_reading is not None else None

    # Build baseline from recent active readings in memory + readings_desc (excluding current)
    active_samples: list[float] = []
    for r in readings_desc[1 : config.baseline_window_size + 1]:
        val = _select_flow_metric(r, use_l_min)
        if val is not None and val >= active_min:
            active_samples.append(val)

    baseline_flow: float | None = None
    if len(active_samples) >= 2:
        baseline_flow = round(sum(active_samples) / len(active_samples), 3)

    flow_change_pct: float | None = None
    if current_flow is not None and baseline_flow is not None and baseline_flow > 0:
        flow_change_pct = round(((current_flow - baseline_flow) / baseline_flow) * 100.0, 1)
    elif current_flow is not None and previous_flow is not None and previous_flow > 0:
        flow_change_pct = round(((current_flow - previous_flow) / previous_flow) * 100.0, 1)

    drop_ratio = max(0.05, (100.0 - config.flow_drop_pct) / 100.0)
    recovery_ratio = min(0.95, drop_ratio + (config.flow_recovery_margin_pct / 100.0))

    flow_drop = False
    if not telemetry_stale and current_flow is not None and baseline_flow is not None and baseline_flow >= active_min:
        drop_threshold = baseline_flow * drop_ratio
        recovery_threshold = baseline_flow * recovery_ratio

        # Check if channel has settled into a normal dry drain (4 consecutive zero readings with no high waste)
        recent_four = [
            _select_flow_metric(r, use_l_min) for r in readings_desc[:4]
        ]
        settled_dry_drain = (
            len(recent_four) >= 4
            and all(v == 0.0 for v in recent_four)
            and not (ai_state is not None and not ai_stale and ai_state.accumulation_level.upper() in ("HIGH", "OVERLOADING"))
        )

        if settled_dry_drain:
            flow_drop = False
        elif previous_state in ("FLOW_DROP", "POTENTIAL_BLOCKAGE", "CONFIRMED_OVERLOADING"):
            # Hysteresis: remain in drop until flow rises above recovery_threshold
            flow_drop = current_flow < recovery_threshold
        else:
            flow_drop = current_flow < drop_threshold

    # 7. AI Waste state (ignored if AI state is stale)
    waste_detected = False
    waste_high_or_over = False
    ai_summary = "AI offline / stale"
    if ai_state is not None and not ai_stale:
        lvl = ai_state.accumulation_level.upper()
        ai_summary = f"{lvl} ({ai_state.object_count} obj, {ai_state.overall_coverage_pct or 0.0:.1f}% cov)"
        waste_detected = lvl in ("MODERATE", "HIGH", "OVERLOADING") or ai_state.object_count > 0
        waste_high_or_over = lvl in ("HIGH", "OVERLOADING")

    # 8. Blockage state machine (ignore blockage decisions if telemetry is stale)
    potential_blockage = False
    confirmed_overloading = False

    if telemetry_stale:
        # Freeze escalation without false alerting when data source is stale
        next_state = previous_state
        recommended_action = (
            "Telemetry is STALE. Restore ESP32 connection before evaluating blockage."
        )
    else:
        potential_blockage = waste_high_or_over and flow_drop

        if potential_blockage:
            memory.potential_streak += 1
            memory.clear_streak = 0
        else:
            memory.potential_streak = 0

        if previous_state == "CONFIRMED_OVERLOADING":
            # Hysteresis clearing: require clear_windows consecutive ticks without blockage
            is_healthy_clear = not potential_blockage and not (
                ai_state is not None and not ai_stale and ai_state.accumulation_level.upper() == "OVERLOADING"
            )
            if is_healthy_clear:
                memory.clear_streak += 1
            else:
                memory.clear_streak = 0

            if memory.clear_streak >= config.clear_windows:
                if flow_drop:
                    next_state = "FLOW_DROP"
                elif waste_detected:
                    next_state = "WASTE_DETECTED"
                else:
                    next_state = "NORMAL"
                memory.clear_streak = 0
            else:
                next_state = "CONFIRMED_OVERLOADING"
        else:
            if potential_blockage and memory.potential_streak >= config.confirm_windows:
                next_state = "CONFIRMED_OVERLOADING"
            elif potential_blockage:
                next_state = "POTENTIAL_BLOCKAGE"
            elif flow_drop:
                next_state = "FLOW_DROP"
            elif waste_detected:
                next_state = "WASTE_DETECTED"
            else:
                next_state = "NORMAL"

        confirmed_overloading = next_state == "CONFIRMED_OVERLOADING"

        if next_state == "CONFIRMED_OVERLOADING":
            recommended_action = (
                "Confirmed blockage/overloading: open bypass gate if needed, run debris push cycle, and inspect primary/secondary filters."
            )
            desired_alerts.append(
                DesiredAlert(
                    alert_type="confirmed_overloading",
                    severity="critical",
                    title="Confirmed Blockage / Overloading",
                    message=(
                        f"AI waste {ai_summary} and flow drop ({flow_change_pct or 0:.1f}%) persisted "
                        f"for {memory.potential_streak} windows."
                    ),
                    source=source,
                    metadata={
                        "state": next_state,
                        "flow_change_pct": flow_change_pct,
                        "baseline_flow": baseline_flow,
                        "current_flow": current_flow,
                    },
                )
            )
            desired_alerts.append(
                DesiredAlert(
                    alert_type="filter_inspection_required",
                    severity="warning",
                    title="Filter Inspection Required",
                    message="Inspect and clean stationary primary/secondary filters following confirmed overloading.",
                    source=source,
                )
            )
            resolved_types.extend(["potential_blockage", "flow_drop", "waste_detected"])
        elif next_state == "POTENTIAL_BLOCKAGE":
            recommended_action = (
                "Potential blockage forming: monitor channel closely and prepare bypass/push cycle."
            )
            desired_alerts.append(
                DesiredAlert(
                    alert_type="potential_blockage",
                    severity="warning",
                    title="Potential Channel Blockage",
                    message=f"High waste ({ai_summary}) coinciding with flow drop ({flow_change_pct or 0:.1f}%).",
                    source=source,
                    metadata={
                        "state": next_state,
                        "streak": memory.potential_streak,
                        "confirm_windows": config.confirm_windows,
                    },
                )
            )
            resolved_types.extend(["confirmed_overloading", "flow_drop", "waste_detected"])
        elif next_state == "FLOW_DROP":
            recommended_action = (
                "Active flow dropped significantly without high camera waste. Verify upstream inlet and flow sensor."
            )
            desired_alerts.append(
                DesiredAlert(
                    alert_type="flow_drop",
                    severity="warning",
                    title="Flow Drop Detected",
                    message=f"Flow fell {abs(flow_change_pct or 0):.1f}% below active baseline ({baseline_flow} {flow_unit}).",
                    source=source,
                    metadata={"baseline_flow": baseline_flow, "current_flow": current_flow},
                )
            )
            resolved_types.extend(["confirmed_overloading", "potential_blockage", "waste_detected"])
        elif next_state == "WASTE_DETECTED":
            recommended_action = (
                "Waste detected on camera while flow remains normal. Run push cycle if accumulation increases."
            )
            desired_alerts.append(
                DesiredAlert(
                    alert_type="waste_detected",
                    severity="info",
                    title="Waste Detected in Channel",
                    message=f"Camera detected waste ({ai_summary}) with normal flow.",
                    source=source,
                    metadata={"state": next_state, "ai_summary": ai_summary},
                )
            )
            resolved_types.extend(["confirmed_overloading", "potential_blockage", "flow_drop"])
        else:
            if current_flow == 0:
                recommended_action = "Drain channel is dry (No flow). Sensors nominal; no action needed."
            else:
                recommended_action = "Flow and waste accumulation nominal. Continue routine monitoring."
            resolved_types.extend(["confirmed_overloading", "potential_blockage", "flow_drop", "waste_detected"])

    # Filter inspection reminder by maintenance age (if configured)
    if config.filter_inspection_hours is not None:
        if last_filter_maintenance_at is None or (
            (now - last_filter_maintenance_at).total_seconds() / 3600.0
            >= config.filter_inspection_hours
        ):
            desired_alerts.append(
                DesiredAlert(
                    alert_type="filter_inspection_required",
                    severity="warning",
                    title="Filter Inspection Required",
                    message="Scheduled stationary filter inspection interval exceeded.",
                    source="hardware",
                )
            )

    memory.blockage_state = next_state

    return EngineEvaluation(
        blockage_state=next_state,
        waste_detected=waste_detected,
        flow_drop=flow_drop,
        potential_blockage=potential_blockage,
        confirmed_overloading=confirmed_overloading,
        telemetry_stale=telemetry_stale,
        ai_stale=ai_stale,
        current_flow=current_flow,
        previous_flow=previous_flow,
        baseline_flow=baseline_flow,
        flow_change_pct=flow_change_pct,
        flow_unit=flow_unit,
        chamber_fill_pct=chamber_fill_pct,
        ai_summary=ai_summary,
        recommended_action=recommended_action,
        active_alerts=desired_alerts,
        resolved_alert_types=resolved_types,
        state_changed=(next_state != previous_state),
        previous_state=previous_state,
        source=source,
    )
