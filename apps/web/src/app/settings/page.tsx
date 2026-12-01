"use client";

import React, { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { formatAge, formatRssiQuality, formatUptime } from "@/lib/telemetry";
import { StatusBadge } from "@/components/ui/StatusBadge";

const SETTING_FIELDS = [
  {
    key: "rearm_distance_cm",
    label: "Rearm / Stuck-Waste Distance (cm)",
    placeholder: "7",
    hint: "Seeded 7 cm. Readings <= this threshold after push increment STUCK_WASTE; rising above re-arms.",
  },
  {
    key: "detect_distance_cm",
    label: "Capture Trigger Distance (cm)",
    placeholder: "5",
    hint: "Seeded 5 cm. Main ESP32 triggers camera capture when ultrasonic <= this distance.",
  },
  {
    key: "chamber_empty_cm",
    label: "Chamber Empty Distance (cm — Optional)",
    placeholder: "Unset — only if ultrasonic faces chamber",
    hint: "Leave empty unless ultrasonic mounting measures the removable collection chamber.",
  },
  {
    key: "chamber_full_cm",
    label: "Chamber Full Distance (cm — Optional)",
    placeholder: "Unset — must be smaller than Empty Distance",
    hint: "Leave empty unless ultrasonic mounting measures the collection chamber.",
  },
  {
    key: "chamber_nearly_full_pct",
    label: "Nearly Full Alert Threshold (%)",
    placeholder: "Unset (e.g. 80)",
    hint: "Fill % threshold that raises chamber_nearly_full warning when chamber distances are configured.",
  },
  {
    key: "stale_timeout_s",
    label: "Telemetry Stale Timeout (seconds)",
    placeholder: "30",
    hint: "Marks ESP32 OFFLINE / STALE when no readings arrive within this window.",
  },
  {
    key: "high_accumulation_consecutive_captures",
    label: "High Accumulation Consecutive Captures (N)",
    placeholder: "Unset (code default 2)",
    hint: "Consecutive HIGH/OVERLOADING captures required for HIGH_ACCUMULATION.",
  },
  {
    key: "stuck_waste_consecutive_readings",
    label: "Stuck Waste Consecutive Readings (M)",
    placeholder: "Unset (code default 3)",
    hint: "Consecutive readings <= rearm_distance_cm after push/fallback for STUCK_WASTE.",
  },
  {
    key: "push_cycles_per_hour_limit",
    label: "Max Push Cycles Per Hour",
    placeholder: "Unset (code default 6)",
    hint: "Triggers repeated_pushes_without_clearing (CONFIRMED_OVERLOADING) when exceeded.",
  },
  {
    key: "clear_hysteresis_captures",
    label: "Clear Hysteresis Captures / Readings",
    placeholder: "Unset (code default 2)",
    hint: "Consecutive clean captures/readings needed to clear CONFIRMED_OVERLOADING.",
  },
  {
    key: "min_object_count",
    label: "Verdict Min Object Count",
    placeholder: "Unset (or model.yaml)",
    hint: "Minimum detected waste objects required for PUSH verdict.",
  },
  {
    key: "min_coverage_pct",
    label: "Verdict Min Coverage (%)",
    placeholder: "Unset (or model.yaml)",
    hint: "Minimum waste area coverage % required for PUSH verdict.",
  },
  {
    key: "min_confidence",
    label: "Verdict Min Confidence (0–1)",
    placeholder: "Unset (or model.yaml)",
    hint: "Minimum YOLO confidence threshold used for AI detections and verdicts.",
  },
  {
    key: "janitor_ttl_seconds",
    label: "Ephemeral Image Janitor TTL (seconds)",
    placeholder: "Unset (safe default 60)",
    hint: "Max age before the bridge janitor deletes any unpurged transient frame.",
  },
  {
    key: "retention_days",
    label: "Data Retention (days)",
    placeholder: "Empty = keep everything",
    hint: "Documented retention preference; empty keeps all historical records.",
  },
  {
    key: "roi_primary_zone",
    label: "Primary Filter Zone ROI JSON",
    placeholder: '{"x":0.1,"y":0.2,"w":0.35,"h":0.6}',
    hint: "Normalized {x,y,w,h} (0–1). Can also be saved via local scripts/roi_setup.py.",
  },
  {
    key: "roi_secondary_zone",
    label: "Secondary Filter Zone ROI JSON",
    placeholder: '{"x":0.55,"y":0.2,"w":0.35,"h":0.6}',
    hint: "Normalized {x,y,w,h} (0–1). Can also be saved via local scripts/roi_setup.py.",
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
    bridgeOnline,
    cameraOnline,
    modelConnected,
    aiStatus,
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
      const valuesPayload: Record<string, string> = {};
      for (const field of SETTING_FIELDS) {
        valuesPayload[field.key] = formValues[field.key] ?? "";
      }

      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          values: valuesPayload,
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
          text: "Settings saved to Supabase.",
        });
        await refetchSettings();
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Network error while saving settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Devices & Settings
          </h2>
          <p className="text-xs text-slate-400">
            Configure ultrasonic bounds, decision thresholds, ROI coordinates, and retention. Writes go strictly through{" "}
            <code className="font-mono">/api/settings</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            tone={bridgeOnline ? "normal" : "critical"}
            label={bridgeOnline ? "Bridge Online" : "BRIDGE OFFLINE"}
          />
          <StatusBadge
            tone={!latestReading ? "neutral" : isOnline ? "normal" : "offline"}
            label={!latestReading ? "ESP32 Awaiting" : isOnline ? "ESP32 Online" : "ESP32 OFFLINE"}
          />
          <StatusBadge
            tone={cameraOnline ? "normal" : "warning"}
            label={cameraOnline ? "Camera Online" : "CAMERA OFFLINE"}
          />
        </div>
      </div>

      {/* Hardware & Bridge Diagnostics */}
      <section className="grid grid-cols-2 gap-3 rounded border border-navy-700 bg-navy-900 p-4 text-xs sm:grid-cols-5">
        <div>
          <div className="text-[10px] uppercase text-slate-500">Node ID</div>
          <div className="font-mono text-slate-100">{nodeId}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Last Telemetry</div>
          <div className="font-mono text-slate-100">
            {latestReading ? formatAge(ageSeconds) : "Never"}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Wi-Fi RSSI / Uptime</div>
          <div className="font-mono text-slate-100">
            {formatRssiQuality(latestReading?.wifi_rssi)} · {formatUptime(latestReading?.uptime_s)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Model Slot</div>
          <div className="font-mono text-slate-100">
            {modelConnected ? aiStatus.modelVersion : "NO MODEL (NullDetector)"}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Collect Mode (Read-Only)</div>
          <div className="font-mono text-slate-100">
            {aiStatus.collectMode ? "ON (local /dataset/raw)" : "OFF (deployment safe)"}
          </div>
        </div>
      </section>

      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-4 rounded border border-navy-700 bg-navy-900 p-4"
      >
        <div className="border-b border-navy-700 pb-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Thresholds, Chamber Bounds & ROI Coordinates
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            No flow sensor and no pressure sensor are present. Leave optional fields empty to use documented safe code defaults or omit chamber fill %.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {SETTING_FIELDS.map((field) => (
            <div key={field.key} className="space-y-1">
              <label
                htmlFor={`setting-${field.key}`}
                className="block text-xs font-medium text-slate-200"
              >
                {field.label}
              </label>
              <input
                id={`setting-${field.key}`}
                type="text"
                value={formValues[field.key] ?? ""}
                onChange={(e) =>
                  setFormValues((prev) => ({
                    ...prev,
                    [field.key]: e.target.value,
                  }))
                }
                placeholder={field.placeholder}
                className="w-full rounded border border-navy-700 bg-navy-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">{field.hint}</p>
            </div>
          ))}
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

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-4 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-900 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </form>
    </div>
  );
}
