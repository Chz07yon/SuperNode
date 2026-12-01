"use client";

import React, { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { formatAge, formatRssiQuality, formatUptime } from "@/lib/telemetry";
import { StatusBadge } from "@/components/ui/StatusBadge";

const SETTING_FIELDS = [
  {
    key: "flow_pulses_per_litre",
    label: "Flow Calibration (pulses / litre)",
    placeholder: "Unset — enter measured pulses per litre",
    hint: "When empty, readings_with_flow returns NULL and flow displays Uncalibrated + pulses/sec.",
  },
  {
    key: "chamber_empty_cm",
    label: "Chamber Empty Distance (cm)",
    placeholder: "Unset — measure distance when chamber is empty",
    hint: "Ultrasonic distance (cm) from sensor to empty chamber floor.",
  },
  {
    key: "chamber_full_cm",
    label: "Chamber Full Distance (cm)",
    placeholder: "Unset — measure distance when chamber is full",
    hint: "Must be smaller than Chamber Empty Distance.",
  },
  {
    key: "chamber_nearly_full_pct",
    label: "Nearly Full Alert Threshold (%)",
    placeholder: "Unset (e.g. 80)",
    hint: "Fill % threshold that marks chamber status as Nearly Full.",
  },
  {
    key: "stale_timeout_s",
    label: "Telemetry Stale Timeout (seconds)",
    placeholder: "15",
    hint: "Default 15s. Marks telemetry STALE and ESP32 OFFLINE when readings stop.",
  },
  {
    key: "blockage_flow_drop_pct",
    label: "Blockage Flow Drop Threshold (%)",
    placeholder: "Unset",
    hint: "Flow drop % threshold used for blockage detection.",
  },
  {
    key: "blockage_min_ai_confidence",
    label: "Blockage Min AI Confidence (0–1)",
    placeholder: "Unset (e.g. 0.65)",
    hint: "Minimum YOLO confidence required to corroborate blockage.",
  },
  {
    key: "blockage_persistence_window_s",
    label: "Blockage Persistence Window (seconds)",
    placeholder: "Unset",
    hint: "Duration blockage conditions must persist before raising alert.",
  },
  {
    key: "blockage_clear_windows",
    label: "Blockage Hysteresis Clear Windows",
    placeholder: "Unset (default 2)",
    hint: "Consecutive healthy windows required to clear CONFIRMED_OVERLOADING.",
  },
  {
    key: "flow_active_min_l_min",
    label: "Active Flow Minimum (L/min)",
    placeholder: "Unset (default 0.8)",
    hint: "Minimum calibrated flow considered active for the rolling baseline.",
  },
  {
    key: "flow_active_min_pulses_per_sec",
    label: "Active Flow Minimum (pulses/sec)",
    placeholder: "Unset (default 2.5)",
    hint: "Minimum raw pulse rate considered active when uncalibrated.",
  },
  {
    key: "command_expiry_s",
    label: "Command Expiry Timeout (seconds)",
    placeholder: "Unset (default 30)",
    hint: "Pending commands not picked up within this window are marked expired.",
  },
] as const;

export default function DevicesSettingsPage() {
  const {
    nodeId,
    settingsRows,
    refetchSettings,
    latestReading,
    ageSeconds,
    isOnline,
  } = useNodeContext();

  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const row of settingsRows) {
      next[row.key] = row.value ?? "";
    }
    setFormValues(next);
  }, [settingsRows]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          values: {
            flow_pulses_per_litre: formValues.flow_pulses_per_litre ?? "",
            chamber_empty_cm: formValues.chamber_empty_cm ?? "",
            chamber_full_cm: formValues.chamber_full_cm ?? "",
            chamber_nearly_full_pct: formValues.chamber_nearly_full_pct ?? "",
            stale_timeout_s: formValues.stale_timeout_s ?? "",
            blockage_flow_drop_pct: formValues.blockage_flow_drop_pct ?? "",
            blockage_min_ai_confidence:
              formValues.blockage_min_ai_confidence ?? "",
            blockage_persistence_window_s:
              formValues.blockage_persistence_window_s ?? "",
            blockage_clear_windows: formValues.blockage_clear_windows ?? "",
            flow_active_min_l_min: formValues.flow_active_min_l_min ?? "",
            flow_active_min_pulses_per_sec:
              formValues.flow_active_min_pulses_per_sec ?? "",
            command_expiry_s: formValues.command_expiry_s ?? "",
            servo_debris_pusher: formValues.servo_debris_pusher ?? "",
            servo_bypass_gate: formValues.servo_bypass_gate ?? "",
          },
          updated_by: "dashboard-operator",
        }),
      });

      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: data.error || "Failed to save settings.",
        });
      } else {
        setFeedback({
          type: "ok",
          text: "Settings saved via Next.js Route Handler (server secret key).",
        });
        await refetchSettings();
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Network error saving settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="border-b border-navy-700 pb-3">
        <h2 className="text-base font-semibold text-slate-100">
          Devices & Settings
        </h2>
        <p className="text-xs text-slate-400">
          Configure measured calibration, thresholds, and servo assignments. Writes go strictly through{" "}
          <code className="font-mono text-slate-300">POST /api/settings</code>.
        </p>
      </div>

      {/* ESP32 Device Summary */}
      <section className="rounded border border-navy-700 bg-navy-900 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Controller Node: <span className="font-mono text-cyan-300">{nodeId}</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Authenticates via private <code className="font-mono">device_tokens</code> RPCs (token hashes are never exposed to the browser).
            </p>
          </div>
          <StatusBadge
            tone={!latestReading ? "neutral" : isOnline ? "normal" : "offline"}
            label={!latestReading ? "Awaiting" : isOnline ? "Online" : "Offline"}
          />
        </div>

        <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
            <dt className="text-[10px] uppercase text-slate-500">Firmware</dt>
            <dd className="mt-0.5 font-mono text-slate-200">
              {latestReading?.fw || "—"}
            </dd>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
            <dt className="text-[10px] uppercase text-slate-500">Wi-Fi RSSI</dt>
            <dd className="mt-0.5 font-mono text-slate-200">
              {formatRssiQuality(latestReading?.wifi_rssi)}
            </dd>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
            <dt className="text-[10px] uppercase text-slate-500">Uptime</dt>
            <dd className="mt-0.5 font-mono text-slate-200">
              {formatUptime(latestReading?.uptime_s)}
            </dd>
          </div>
          <div className="rounded border border-navy-700 bg-navy-950 p-2.5">
            <dt className="text-[10px] uppercase text-slate-500">Last Seen</dt>
            <dd className="mt-0.5 font-mono text-slate-200">
              {latestReading ? formatAge(ageSeconds) : "Never"}
            </dd>
          </div>
        </dl>
      </section>

      {/* Calibration, Thresholds & Servo Assignment Form */}
      <form
        onSubmit={handleSave}
        className="space-y-4 rounded border border-navy-700 bg-navy-900 p-4"
      >
        <div className="flex items-center justify-between border-b border-navy-700 pb-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Calibration & Thresholds (Empty = Unset)
          </h3>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>

        {feedback && (
          <div
            className={`rounded border px-3 py-2 text-xs ${
              feedback.type === "ok"
                ? "border-emerald-700 bg-emerald-950/60 text-emerald-200"
                : "border-red-700 bg-red-950/60 text-red-200"
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {SETTING_FIELDS.map((field) => (
            <div key={field.key} className="space-y-1">
              <label
                htmlFor={field.key}
                className="block text-xs font-medium text-slate-200"
              >
                {field.label}
              </label>
              <input
                id={field.key}
                type="text"
                inputMode="decimal"
                value={formValues[field.key] ?? ""}
                onChange={(e) =>
                  setFormValues((prev) => ({
                    ...prev,
                    [field.key]: e.target.value,
                  }))
                }
                placeholder={field.placeholder}
                className="w-full rounded border border-navy-600 bg-navy-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">{field.hint}</p>
            </div>
          ))}
        </div>

        <div className="border-t border-navy-700 pt-4">
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Servo Actuator Mapping (Never Assumed)
          </h4>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="servo_debris_pusher"
                className="block text-xs font-medium text-slate-200"
              >
                Debris Pusher Servo
              </label>
              <select
                id="servo_debris_pusher"
                value={formValues.servo_debris_pusher ?? ""}
                onChange={(e) =>
                  setFormValues((prev) => ({
                    ...prev,
                    servo_debris_pusher: e.target.value,
                  }))
                }
                className="w-full rounded border border-navy-600 bg-navy-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="">Unset (Select Servo)</option>
                <option value="MG996R">MG996R</option>
                <option value="SG90">SG90</option>
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="servo_bypass_gate"
                className="block text-xs font-medium text-slate-200"
              >
                Bypass Gate Servo
              </label>
              <select
                id="servo_bypass_gate"
                value={formValues.servo_bypass_gate ?? ""}
                onChange={(e) =>
                  setFormValues((prev) => ({
                    ...prev,
                    servo_bypass_gate: e.target.value,
                  }))
                }
                className="w-full rounded border border-navy-600 bg-navy-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="">Unset (Select Servo)</option>
                <option value="MG996R">MG996R</option>
                <option value="SG90">SG90</option>
              </select>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
