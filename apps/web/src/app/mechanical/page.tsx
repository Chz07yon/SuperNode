"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Lock,
  Play,
  ShieldAlert,
  X,
} from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { formatAge } from "@/lib/telemetry";
import type { CommandAction, ServoModel } from "@/lib/types";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

const ACTION_LABELS: Record<CommandAction, string> = {
  push_cycle: "Debris Pusher Cycle",
  bypass_open: "Open Bypass Gate",
  bypass_close: "Close Bypass Gate",
};

type FilterStatus = "Clear" | "Accumulating" | "Inspect" | "Unmonitored";

function deriveFilterStatus(
  coveragePct: number | null,
  moderateThreshold: number,
  highThreshold: number,
  inspectionFlagged: boolean
): FilterStatus {
  if (inspectionFlagged) return "Inspect";
  if (coveragePct === null) return "Unmonitored";
  if (coveragePct >= highThreshold) return "Inspect";
  if (coveragePct >= moderateThreshold) return "Accumulating";
  return "Clear";
}

const FILTER_TONE: Record<FilterStatus, BadgeTone> = {
  Clear: "normal",
  Accumulating: "warning",
  Inspect: "critical",
  Unmonitored: "neutral",
};

export default function MechanicalFiltersPage() {
  const {
    nodeId,
    isOnline,
    ageSeconds,
    settings,
    settingsRows,
    commands,
    mechanicalOperations,
    maintenanceRecords,
    alerts,
    aiStatus,
    aiDetections,
    refetchCommands,
    refetchMaintenance,
    refetchAlerts,
  } = useNodeContext();

  // Confirmation modal state
  const [pendingConfirm, setPendingConfirm] = useState<{
    action: CommandAction;
    servo: ServoModel;
  } | null>(null);
  const [pin, setPin] = useState("");
  const [cmdSource, setCmdSource] = useState<"hardware" | "simulated">(
    "hardware"
  );
  const [cmdSubmitting, setCmdSubmitting] = useState(false);
  const [cmdFeedback, setCmdFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [filterBusy, setFilterBusy] = useState<string | null>(null);
  const [filterFeedback, setFilterFeedback] = useState<string | null>(null);

  const settingMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const r of settingsRows) m.set(r.key, r.value);
    return m;
  }, [settingsRows]);

  const commandExpiryS = useMemo(() => {
    const raw = Number(settingMap.get("command_expiry_s"));
    return Number.isFinite(raw) && raw >= 5 ? raw : 30;
  }, [settingMap]);

  // Periodically ask server to expire stale pending commands when any pending command exceeds expiry
  useEffect(() => {
    const hasPending = commands.some((c) => c.status === "pending");
    if (!hasPending) return;

    const timer = setInterval(() => {
      const oldestPending = commands.find((c) => c.status === "pending");
      if (!oldestPending) return;
      const ageS = (Date.now() - Date.parse(oldestPending.created_at)) / 1000;
      if (ageS >= commandExpiryS) {
        void fetch("/api/commands/expire", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ node_id: nodeId }),
        }).then(() => refetchCommands());
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [commands, commandExpiryS, nodeId, refetchCommands]);

  const pusherReady = Boolean(settings.servoDebrisPusher);
  const bypassReady = Boolean(settings.servoBypassGate);

  const latestByServo = (servo: ServoModel) => {
    const cmd = commands.find((c) => c.servo === servo) || null;
    const op = mechanicalOperations.find((o) => o.servo === servo) || null;
    return { cmd, op };
  };

  const mg996rInfo = latestByServo("MG996R");
  const sg90Info = latestByServo("SG90");

  const servoRole = (servo: ServoModel) => {
    const roles: string[] = [];
    if (settings.servoDebrisPusher === servo) roles.push("Debris Pusher");
    if (settings.servoBypassGate === servo) roles.push("Bypass Gate");
    return roles.length > 0 ? roles.join(" + ") : "Unassigned";
  };

  // Pusher & Bypass derived statuses
  const activePusherCmd = commands.find(
    (c) =>
      c.action === "push_cycle" &&
      (c.status === "pending" || c.status === "sent")
  );
  const lastPusherOp = mechanicalOperations.find(
    (o) => o.action === "push_cycle"
  );
  const pusherCyclesDone = mechanicalOperations.filter(
    (o) => o.action === "push_cycle" && o.status === "done"
  ).length;

  const activeBypassCmd = commands.find(
    (c) =>
      (c.action === "bypass_open" || c.action === "bypass_close") &&
      (c.status === "pending" || c.status === "sent")
  );
  const lastBypassDone = mechanicalOperations.find(
    (o) =>
      (o.action === "bypass_open" || o.action === "bypass_close") &&
      o.status === "done"
  );
  const bypassStateLabel = activeBypassCmd
    ? activeBypassCmd.action === "bypass_open"
      ? "Opening..."
      : "Closing..."
    : lastBypassDone
    ? lastBypassDone.action === "bypass_open"
      ? "Open"
      : "Closed"
    : "Unknown";

  const lastOperation = mechanicalOperations[0] || null;
  const faultOps = mechanicalOperations
    .filter((o) => o.status === "failed" || o.status === "expired")
    .slice(0, 3);
  const mechAlerts = alerts.filter(
    (a) => a.alert_type === "mechanical_failure" && a.status !== "resolved"
  );

  // Camera-derived Filter Zone coverage (never from filter sensors)
  const latestMeta = (aiDetections[0]?.metadata || {}) as Record<
    string,
    unknown
  >;
  const primaryCov = aiStatus.cameraOnline && aiStatus.modelConnected
    ? aiStatus.primaryZoneCoveragePct
    : typeof latestMeta.primary_zone_coverage_pct === "number"
    ? latestMeta.primary_zone_coverage_pct
    : null;
  const secondaryCov = aiStatus.cameraOnline && aiStatus.modelConnected
    ? aiStatus.secondaryZoneCoveragePct
    : typeof latestMeta.secondary_zone_coverage_pct === "number"
    ? latestMeta.secondary_zone_coverage_pct
    : null;

  const modCovThresh = Number(settingMap.get("ai_moderate_coverage_pct")) || 10;
  const highCovThresh = Number(settingMap.get("ai_high_coverage_pct")) || 25;
  const filterInspectAlertOpen = alerts.some(
    (a) =>
      a.alert_type === "filter_inspection_required" && a.status !== "resolved"
  );

  const primaryStatus = deriveFilterStatus(
    primaryCov,
    modCovThresh,
    highCovThresh,
    filterInspectAlertOpen
  );
  const secondaryStatus = deriveFilterStatus(
    secondaryCov,
    modCovThresh,
    highCovThresh,
    filterInspectAlertOpen
  );

  const openConfirmModal = (action: CommandAction) => {
    setCmdFeedback(null);
    const servo =
      action === "push_cycle"
        ? settings.servoDebrisPusher
        : settings.servoBypassGate;
    if (!servo) {
      setCmdFeedback({
        type: "error",
        text: "Assign the target servo in Devices & Settings first.",
      });
      return;
    }
    setPin("");
    setPendingConfirm({ action, servo });
  };

  const submitConfirmedCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingConfirm) return;
    if (!pin.trim()) {
      setCmdFeedback({
        type: "error",
        text: "Operator PIN is required.",
      });
      return;
    }

    setCmdSubmitting(true);
    setCmdFeedback(null);
    try {
      const res = await fetch("/api/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          action: pendingConfirm.action,
          pin: pin.trim(),
          requested_by: "dashboard-operator",
          source: cmdSource,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        command?: { id: string; servo: string; action: string };
      };
      if (!res.ok) {
        setCmdFeedback({
          type: "error",
          text: data.error || "Command rejected.",
        });
      } else {
        setPendingConfirm(null);
        setPin("");
        setCmdFeedback({
          type: "ok",
          text: `Queued ${data.command?.action} on ${data.command?.servo} (id: ${data.command?.id.slice(0, 8)}…). Tracking live status below.`,
        });
        await refetchCommands();
      }
    } catch {
      setCmdFeedback({
        type: "error",
        text: "Network error submitting command.",
      });
    } finally {
      setCmdSubmitting(false);
    }
  };

  const markFilterCleaned = async (
    action: "primary_filter_cleaned" | "secondary_filter_cleaned",
    label: string
  ) => {
    setFilterBusy(action);
    setFilterFeedback(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          action,
          performed_by: "dashboard-operator",
          notes: `${label} cleaned and verified`,
          source: "hardware",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFilterFeedback(data.error || "Failed to log filter cleaning.");
      } else {
        setFilterFeedback(`${label} marked cleaned in maintenance_records.`);
        await Promise.all([refetchMaintenance(), refetchAlerts()]);
      }
    } finally {
      setFilterBusy(null);
    }
  };

  const liveTrackedCmd = commands[0] || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Mechanical Actuators & Stationary Filters
          </h2>
          <p className="text-xs text-slate-400">
            MG996R / SG90 servo telemetry, PIN-confirmed commands, and camera-derived filter zone visuals.
          </p>
        </div>
        <StatusBadge
          tone={isOnline ? "normal" : "offline"}
          label={
            isOnline
              ? "Cloud Control Active"
              : "Device Offline — Local Fail-Safe Autonomy"
          }
        />
      </div>

      {/* Task 1: Actuator & Servo Status Summary */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded border border-navy-700 bg-navy-900 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Servo MG996R
            </span>
            <StatusBadge
              tone={
                mg996rInfo.cmd?.status === "failed" ||
                mg996rInfo.cmd?.status === "expired"
                  ? "critical"
                  : mg996rInfo.cmd?.status === "pending" ||
                    mg996rInfo.cmd?.status === "sent"
                  ? "info"
                  : "normal"
              }
              label={mg996rInfo.cmd?.status || "Idle"}
            />
          </div>
          <div className="mt-1.5 font-mono text-xs font-semibold text-slate-100">
            Role: {servoRole("MG996R")}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-400">
            {mg996rInfo.op?.result || mg996rInfo.cmd?.result || "No recent command"}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-900 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Servo SG90
            </span>
            <StatusBadge
              tone={
                sg90Info.cmd?.status === "failed" ||
                sg90Info.cmd?.status === "expired"
                  ? "critical"
                  : sg90Info.cmd?.status === "pending" ||
                    sg90Info.cmd?.status === "sent"
                  ? "info"
                  : "normal"
              }
              label={sg90Info.cmd?.status || "Idle"}
            />
          </div>
          <div className="mt-1.5 font-mono text-xs font-semibold text-slate-100">
            Role: {servoRole("SG90")}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-400">
            {sg90Info.op?.result || sg90Info.cmd?.result || "No recent command"}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-900 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Pusher & Cycle Counter
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100">
            {activePusherCmd
              ? `Running (${activePusherCmd.status})`
              : lastPusherOp?.status === "failed"
              ? "Faulted"
              : "Idle"}
          </div>
          <div className="mt-1 font-mono text-[11px] text-cyan-300">
            {pusherCyclesDone} completed cycle(s)
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-900 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Bypass Gate & Auto Mode
          </div>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100">
            Gate: {bypassStateLabel}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Mode: {isOnline ? "Cloud Command" : "Offline Local Autonomy"}
          </div>
        </div>

        <div className="rounded border border-navy-700 bg-navy-900 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Last Operation
          </div>
          <div className="mt-1.5 font-mono text-xs font-semibold text-slate-100">
            {lastOperation
              ? `${lastOperation.action} (${lastOperation.status})`
              : "None"}
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400">
            {lastOperation
              ? new Date(lastOperation.created_at).toLocaleString()
              : "—"}
          </div>
        </div>
      </section>

      {/* Fault Notices */}
      {(mechAlerts.length > 0 || faultOps.length > 0) && (
        <section className="rounded border border-red-700 bg-red-950/60 p-3 text-xs text-red-100">
          <div className="flex items-center gap-2 font-semibold uppercase tracking-wider text-red-200">
            <ShieldAlert className="h-4 w-4 text-red-400" />
            Mechanical Fault Notices
          </div>
          <ul className="mt-1.5 space-y-1 text-red-200">
            {mechAlerts.map((a) => (
              <li key={a.id}>• {a.message}</li>
            ))}
            {faultOps.map((op) => (
              <li key={op.id} className="font-mono text-[11px]">
                • {op.action} ({op.servo}) {op.status}:{" "}
                {op.result || "no details"} (
                {new Date(op.created_at).toLocaleTimeString()})
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Task 2: Manual Controls (Offline blocked, Confirmation + PIN, Live Realtime tracker) */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Manual Servo Controls (PIN + Confirmation Required)
            </h3>
            <p className="text-xs text-slate-400">
              Commands queue in <code className="font-mono">commands</code> via{" "}
              <code className="font-mono">POST /api/commands</code> and expire if uncollected after {commandExpiryS}s.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="cmd-source-tag" className="text-[11px] text-slate-400">
              Tag:
            </label>
            <select
              id="cmd-source-tag"
              value={cmdSource}
              onChange={(e) =>
                setCmdSource(e.target.value as "hardware" | "simulated")
              }
              className="rounded border border-navy-600 bg-navy-950 px-2 py-1 font-mono text-xs text-slate-200"
            >
              <option value="hardware">hardware</option>
              <option value="simulated">simulated (DEMO)</option>
            </select>
          </div>
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 rounded border border-red-800 bg-red-950/60 px-3 py-2 text-xs text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>
              Manual controls are disabled because ESP32 node{" "}
              <code className="font-mono">{nodeId}</code> is OFFLINE (last reading:{" "}
              {ageSeconds !== null ? formatAge(ageSeconds) : "never"}). Restore telemetry to re-enable remote actuation.
            </span>
          </div>
        )}

        {(!pusherReady || !bypassReady) && (
          <div className="rounded border border-amber-700 bg-amber-950/50 px-3 py-2 text-xs text-amber-200">
            Servo role assignment incomplete.{" "}
            <Link href="/settings" className="font-semibold underline">
              Assign MG996R / SG90 in Devices & Settings
            </Link>{" "}
            before dispatching commands.
          </div>
        )}

        {cmdFeedback && (
          <div
            className={`rounded border px-3 py-2 text-xs ${
              cmdFeedback.type === "ok"
                ? "border-emerald-700 bg-emerald-950/60 text-emerald-200"
                : "border-red-700 bg-red-950/60 text-red-200"
            }`}
          >
            {cmdFeedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded border border-navy-700 bg-navy-950 p-3.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-100">
                  Debris Pusher
                </div>
                <div className="font-mono text-xs text-slate-400">
                  Servo: {settings.servoDebrisPusher || "Unassigned"}
                </div>
              </div>
              <button
                type="button"
                disabled={!isOnline || !pusherReady}
                onClick={() => openConfirmModal("push_cycle")}
                className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                Run Push Cycle
              </button>
            </div>
          </div>

          <div className="rounded border border-navy-700 bg-navy-950 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-100">
                  Bypass Gate
                </div>
                <div className="font-mono text-xs text-slate-400">
                  Servo: {settings.servoBypassGate || "Unassigned"}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!isOnline || !bypassReady}
                  onClick={() => openConfirmModal("bypass_open")}
                  className="rounded border border-amber-600 bg-amber-950 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-900 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Open Gate
                </button>
                <button
                  type="button"
                  disabled={!isOnline || !bypassReady}
                  onClick={() => openConfirmModal("bypass_close")}
                  className="rounded border border-navy-600 bg-navy-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Close Gate
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Live Realtime Command Lifecycle Strip */}
        {liveTrackedCmd && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase text-slate-400">
                Latest Command Lifecycle:
              </span>
              <span className="font-mono text-slate-200">
                {liveTrackedCmd.action} ({liveTrackedCmd.servo})
              </span>
              <DemoBadge source={liveTrackedCmd.source} />
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px]">
              {(["pending", "sent", liveTrackedCmd.status === "failed" ? "failed" : liveTrackedCmd.status === "expired" ? "expired" : "done"] as const).map(
                (step, idx) => {
                  const active = liveTrackedCmd.status === step;
                  return (
                    <React.Fragment key={step}>
                      {idx > 0 && <span className="text-slate-600">→</span>}
                      <span
                        className={
                          active
                            ? step === "failed" || step === "expired"
                              ? "font-bold text-red-300"
                              : step === "done"
                              ? "font-bold text-emerald-300"
                              : "font-bold text-cyan-300"
                            : "text-slate-500"
                        }
                      >
                        {step}
                      </span>
                    </React.Fragment>
                  );
                }
              )}
            </div>
          </div>
        )}
      </section>

      {/* Task 3: Stationary Filters fed by Camera ROI Coverage (NOT filter sensors) */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Stationary Filters (Primary & Secondary)
            </h3>
            <p className="text-xs text-slate-400">
              Visual status derived from Phase 4 Camera & AI ROI coverage.{" "}
              <span className="font-semibold text-cyan-300">
                Note: Primary and secondary filters have no physical sensors — readings come solely from camera zones.
              </span>
            </p>
          </div>
          <Link
            href="/camera"
            className="inline-flex items-center gap-1 rounded border border-navy-700 bg-navy-950 px-2.5 py-1 text-xs text-cyan-300 hover:border-cyan-600"
          >
            <Camera className="h-3.5 w-3.5" />
            Configure Camera ROIs
          </Link>
        </div>

        {filterFeedback && (
          <div className="rounded border border-emerald-700 bg-emerald-950/60 px-3 py-1.5 text-xs text-emerald-200">
            {filterFeedback}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[
            {
              key: "primary_filter_cleaned" as const,
              title: "Primary Stationary Filter",
              cov: primaryCov,
              status: primaryStatus,
              roiSet: Boolean(settingMap.get("roi_primary_zone")),
            },
            {
              key: "secondary_filter_cleaned" as const,
              title: "Secondary Stationary Filter",
              cov: secondaryCov,
              status: secondaryStatus,
              roiSet: Boolean(settingMap.get("roi_secondary_zone")),
            },
          ].map((f) => {
            const lastCleaned = maintenanceRecords.find(
              (m) => m.action === f.key
            );
            const pctWidth = f.cov !== null ? Math.min(100, Math.max(0, f.cov)) : 0;
            const barColor =
              f.status === "Inspect"
                ? "bg-red-500"
                : f.status === "Accumulating"
                ? "bg-amber-500"
                : "bg-emerald-500";

            return (
              <div
                key={f.key}
                className="flex flex-col justify-between rounded border border-navy-700 bg-navy-950 p-3.5 text-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {f.title}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(f.status === "Inspect" || filterInspectAlertOpen) && (
                        <StatusBadge tone="critical" label="Inspect Flag" />
                      )}
                      <StatusBadge
                        tone={FILTER_TONE[f.status]}
                        label={f.status}
                      />
                    </div>
                  </div>

                  <div className="mt-2 text-[11px] text-slate-400">
                    Source: Camera ROI Zone ({f.roiSet ? "ROI Configured" : "ROI Unset"} ·{" "}
                    {aiStatus.cameraOnline && aiStatus.modelConnected
                      ? "Live AI"
                      : "AI Offline / Cached"}
                    )
                  </div>

                  {/* Camera Zone Coverage Visual Bar */}
                  <div className="mt-3">
                    <div className="mb-1 flex justify-between font-mono text-[11px]">
                      <span className="text-slate-400">Camera Zone Coverage</span>
                      <span className="text-slate-200">
                        {f.cov !== null ? `${f.cov.toFixed(1)}%` : "Unmonitored"}
                      </span>
                    </div>
                    <div className="h-3 w-full overflow-hidden rounded border border-navy-700 bg-navy-900">
                      <div
                        style={{ width: `${pctWidth}%` }}
                        className={`h-full transition-all duration-300 ${barColor}`}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-navy-800 pt-2.5">
                  <span className="font-mono text-[11px] text-slate-400">
                    Last cleaned:{" "}
                    {lastCleaned
                      ? new Date(lastCleaned.created_at).toLocaleString()
                      : "Never"}
                  </span>
                  <button
                    type="button"
                    disabled={filterBusy === f.key}
                    onClick={() => void markFilterCleaned(f.key, f.title)}
                    className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-950 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {filterBusy === f.key ? "Saving..." : "Mark Cleaned"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Command Queue & Mechanical Operations Audit */}
      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Command Queue ({commands.length})
          </h3>
          {commands.length === 0 ? (
            <p className="text-xs text-slate-500">No commands dispatched yet.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Action</th>
                    <th className="py-1.5 pr-2">Servo</th>
                    <th className="py-1.5 pr-2">Status</th>
                    <th className="py-1.5">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {commands.map((cmd) => (
                    <tr key={cmd.id}>
                      <td className="py-1.5 pr-2 font-mono text-slate-200">
                        <div className="flex items-center gap-1.5">
                          <span>{cmd.action}</span>
                          <DemoBadge source={cmd.source} />
                        </div>
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-300">
                        {cmd.servo}
                      </td>
                      <td className="py-1.5 pr-2">
                        <StatusBadge
                          tone={
                            cmd.status === "done"
                              ? "normal"
                              : cmd.status === "failed" ||
                                cmd.status === "expired"
                              ? "critical"
                              : "info"
                          }
                          label={cmd.status}
                        />
                      </td>
                      <td className="py-1.5 font-mono text-[11px] text-slate-400">
                        {new Date(cmd.created_at).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Mechanical Operations Log ({mechanicalOperations.length})
          </h3>
          {mechanicalOperations.length === 0 ? (
            <p className="text-xs text-slate-500">
              No completed, failed, or expired mechanical operations logged yet.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Action</th>
                    <th className="py-1.5 pr-2">Outcome</th>
                    <th className="py-1.5 pr-2">Result</th>
                    <th className="py-1.5">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {mechanicalOperations.map((op) => (
                    <tr key={op.id}>
                      <td className="py-1.5 pr-2 font-mono text-slate-200">
                        <div className="flex items-center gap-1.5">
                          <span>{op.action}</span>
                          <DemoBadge source={op.source} />
                        </div>
                      </td>
                      <td className="py-1.5 pr-2">
                        <StatusBadge
                          tone={op.status === "done" ? "normal" : "critical"}
                          label={op.status}
                        />
                      </td>
                      <td className="py-1.5 pr-2 text-[11px] text-slate-300">
                        {op.result || "—"}
                      </td>
                      <td className="py-1.5 font-mono text-[11px] text-slate-400">
                        {new Date(op.created_at).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Confirmation + PIN Modal */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <form
            onSubmit={submitConfirmedCommand}
            className="w-full max-w-md rounded border border-navy-600 bg-navy-900 p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-navy-700 pb-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-100">
                  Confirm Mechanical Command
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="rounded border border-navy-700 p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5 rounded border border-navy-700 bg-navy-950 p-3 text-xs">
              <div>
                <span className="text-slate-400">Action:</span>{" "}
                <span className="font-semibold text-slate-100">
                  {ACTION_LABELS[pendingConfirm.action]} ({pendingConfirm.action})
                </span>
              </div>
              <div>
                <span className="text-slate-400">Target Servo:</span>{" "}
                <span className="font-mono text-cyan-300">
                  {pendingConfirm.servo}
                </span>
              </div>
              <div>
                <span className="text-slate-400">Node / Tag:</span>{" "}
                <span className="font-mono text-slate-200">
                  {nodeId} · {cmdSource}
                </span>
              </div>
            </div>

            <div className="mt-3">
              <label
                htmlFor="confirm-pin"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Operator PIN
              </label>
              <input
                id="confirm-pin"
                type="password"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Enter operator PIN"
                className="w-full rounded border border-navy-600 bg-navy-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="rounded border border-navy-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={cmdSubmitting}
                className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {cmdSubmitting ? "Dispatching..." : "Confirm & Dispatch"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
