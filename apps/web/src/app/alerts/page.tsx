"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Volume2, VolumeX } from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";

type AlertTab = "all" | "critical" | "warning" | "info" | "resolved";

function playAlertBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    setTimeout(() => {
      void ctx.close();
    }, 300);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export default function AlertsPage() {
  const { alerts, events, refetchAlerts, engineOnline, engineAgeSeconds } =
    useNodeContext();

  const [tab, setTab] = useState<AlertTab>("all");
  const [soundEnabled, setSoundEnabled] = useState(false); // OFF by default
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const openCriticalAlerts = useMemo(
    () =>
      alerts.filter(
        (a) => a.severity === "critical" && a.status !== "resolved"
      ),
    [alerts]
  );

  const prevCriticalCountRef = useRef<number>(openCriticalAlerts.length);

  useEffect(() => {
    if (
      soundEnabled &&
      openCriticalAlerts.length > prevCriticalCountRef.current
    ) {
      playAlertBeep();
    }
    prevCriticalCountRef.current = openCriticalAlerts.length;
  }, [openCriticalAlerts.length, soundEnabled]);

  const filteredAlerts = useMemo(() => {
    switch (tab) {
      case "critical":
        return alerts.filter(
          (a) => a.severity === "critical" && a.status !== "resolved"
        );
      case "warning":
        return alerts.filter(
          (a) => a.severity === "warning" && a.status !== "resolved"
        );
      case "info":
        return alerts.filter(
          (a) => a.severity === "info" && a.status !== "resolved"
        );
      case "resolved":
        return alerts.filter((a) => a.status === "resolved");
      case "all":
      default:
        return alerts;
    }
  }, [alerts, tab]);

  const handleAction = async (
    id: string,
    action: "acknowledge" | "resolve"
  ) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fetch("/api/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, operator: "dashboard-operator" }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback(data.error || "Failed to update alert.");
      } else {
        await refetchAlerts();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Central Alerts & Event Log
          </h2>
          <p className="text-xs text-slate-400">
            Deduplicated alerts managed by the 5 s decision engine. Writes go via Next.js Route Handlers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs ${
              soundEnabled
                ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                : "border-navy-700 bg-navy-900 text-slate-400 hover:text-slate-200"
            }`}
            title="Optional audio chime on new critical alerts (off by default)"
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            Sound: {soundEnabled ? "ON" : "OFF"}
          </button>

          <div className="flex flex-wrap items-center gap-1">
            {(["all", "critical", "warning", "info", "resolved"] as const).map(
              (key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`rounded border px-2.5 py-1 text-xs capitalize ${
                    tab === key
                      ? "border-cyan-600 bg-cyan-950 text-cyan-200"
                      : "border-navy-700 bg-navy-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {key}
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {/* Engine Heartbeat Offline Banner */}
      {!engineOnline && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-700 bg-amber-950/60 px-3.5 py-2.5 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <span className="font-semibold">Detection engine offline</span>
            <span className="text-amber-200">
              {engineAgeSeconds === null
                ? "No decision engine heartbeat received yet."
                : `Last heartbeat was ${engineAgeSeconds}s ago (> 20s timeout).`}
            </span>
          </div>
          <span className="font-mono text-[11px] text-amber-300">
            Run npm run dev:all or npm run engine
          </span>
        </div>
      )}

      {/* Critical Alert Banner */}
      {openCriticalAlerts.length > 0 && (
        <div className="rounded border border-red-700 bg-red-950/70 p-3.5 text-xs text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span className="font-bold uppercase tracking-wider text-red-200">
                {openCriticalAlerts.length} Critical Alert(s) Open
              </span>
              <DemoBadge source={openCriticalAlerts[0].source} />
            </div>
            <span className="font-mono text-[11px] text-red-300">
              {openCriticalAlerts[0].title}
            </span>
          </div>
          <p className="mt-1 text-red-200">{openCriticalAlerts[0].message}</p>
        </div>
      )}

      {feedback && (
        <div className="rounded border border-red-700 bg-red-950/60 px-3 py-2 text-xs text-red-200">
          {feedback}
        </div>
      )}

      {/* Alerts List */}
      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          Alerts ({filteredAlerts.length})
        </h3>

        {filteredAlerts.length === 0 ? (
          <div className="rounded border border-dashed border-navy-700 p-6 text-center text-xs text-slate-500">
            No alerts match the selected filter.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded border border-navy-700 bg-navy-950 p-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-100">
                      {alert.title}
                    </span>
                    <DemoBadge source={alert.source} />
                    <StatusBadge
                      tone={
                        alert.severity === "critical"
                          ? "critical"
                          : alert.severity === "warning"
                          ? "warning"
                          : "info"
                      }
                      label={alert.severity}
                    />
                    <StatusBadge
                      tone={
                        alert.status === "resolved"
                          ? "normal"
                          : alert.status === "acknowledged"
                          ? "info"
                          : "warning"
                      }
                      label={alert.status}
                      showDot={false}
                    />
                  </div>
                  <p className="text-slate-300">{alert.message}</p>
                  <div className="font-mono text-[10px] text-slate-500">
                    Condition: {alert.alert_type} · Source: {alert.source} · Opened:{" "}
                    {new Date(alert.created_at).toLocaleString()}
                    {alert.updated_at
                      ? ` · Updated: ${new Date(alert.updated_at).toLocaleTimeString()}`
                      : ""}
                    {alert.acknowledged_by
                      ? ` · Ack by ${alert.acknowledged_by}`
                      : ""}
                    {alert.resolved_by
                      ? ` · Resolved by ${alert.resolved_by}`
                      : ""}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {alert.status === "active" && (
                    <button
                      type="button"
                      disabled={busyId === alert.id}
                      onClick={() => void handleAction(alert.id, "acknowledge")}
                      className="rounded border border-navy-600 bg-navy-800 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-600 disabled:opacity-50"
                    >
                      Acknowledge
                    </button>
                  )}
                  {alert.status !== "resolved" && (
                    <button
                      type="button"
                      disabled={busyId === alert.id}
                      onClick={() => void handleAction(alert.id, "resolve")}
                      className="rounded border border-emerald-700 bg-emerald-950 px-2.5 py-1 text-xs text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Live Events Stream */}
      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          System Events Stream ({events.length})
        </h3>
        {events.length === 0 ? (
          <p className="text-xs text-slate-500">No events recorded yet.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-navy-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">Severity</th>
                  <th className="py-1.5 pr-2">Event</th>
                  <th className="py-1.5">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="whitespace-nowrap py-1.5 pr-2 font-mono text-[11px] text-slate-400">
                      {new Date(ev.created_at).toLocaleTimeString()}
                    </td>
                    <td className="py-1.5 pr-2">
                      <StatusBadge
                        tone={
                          ev.severity === "critical"
                            ? "critical"
                            : ev.severity === "warning"
                            ? "warning"
                            : "info"
                        }
                        label={ev.severity}
                      />
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-300">
                      <div className="flex items-center gap-1.5">
                        <span>{ev.event_type}</span>
                        <DemoBadge source={ev.source} />
                      </div>
                    </td>
                    <td className="py-1.5 text-slate-200">{ev.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
