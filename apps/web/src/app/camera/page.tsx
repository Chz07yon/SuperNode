"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Download,
  Eye,
  Maximize2,
  RefreshCw,
  SquareDashedMousePointer,
} from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import type { AccumulationLevel } from "@/lib/types";
import { RoiEditorModal } from "@/components/camera/RoiEditorModal";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

interface ParsedDetectionBox {
  category: string;
  confidence: number;
}

const LEVEL_TONE: Record<AccumulationLevel, BadgeTone> = {
  NORMAL: "normal",
  MODERATE: "warning",
  HIGH: "warning",
  OVERLOADING: "critical",
};

export default function CameraAiPage() {
  const {
    nodeId,
    aiStatus,
    refreshAiStatus,
    aiDetections,
    events,
    settingsRows,
    refetchSettings,
  } = useNodeContext();

  const [roiModalOpen, setRoiModalOpen] = useState(false);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [signedSnapshot, setSignedSnapshot] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [signedError, setSignedError] = useState<string | null>(null);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);

  const settingMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const row of settingsRows) m.set(row.key, row.value);
    return m;
  }, [settingsRows]);

  const latestDetection = aiDetections[0] || null;

  // Parse boxes from latest ai_detections row
  const latestBoxes = useMemo<ParsedDetectionBox[]>(() => {
    if (!latestDetection) return [];
    const bbox = latestDetection.bbox;
    if (Array.isArray(bbox)) {
      return bbox
        .map((item) => {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            return {
              category: String(rec.category ?? latestDetection.label),
              confidence: Number(rec.confidence ?? latestDetection.confidence),
            };
          }
          return null;
        })
        .filter((x): x is ParsedDetectionBox => x !== null);
    }
    return [
      {
        category: latestDetection.label,
        confidence: latestDetection.confidence,
      },
    ];
  }, [latestDetection]);

  const latestMeta = (latestDetection?.metadata || {}) as Record<string, unknown>;
  const overloadingEvents = useMemo(
    () =>
      events.filter(
        (ev) =>
          ev.event_type === "waste_overloading" ||
          Boolean((ev.payload as Record<string, unknown>)?.snapshot_path)
      ),
    [events]
  );

  const handleFullscreen = async () => {
    if (!feedContainerRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await feedContainerRef.current.requestFullscreen();
    }
  };

  const handleSnapshotDownload = async () => {
    setSnapshotLoading(true);
    try {
      const res = await fetch(`/api/ai/snapshot?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${nodeId}-snapshot-${Date.now()}.jpg`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setSnapshotLoading(false);
    }
  };

  const openSignedSnapshot = async (path: string, label: string) => {
    setSignedError(null);
    try {
      const res = await fetch(
        `/api/snapshots/signed-url?path=${encodeURIComponent(path)}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as { signedUrl?: string; error?: string };
      if (!res.ok || !data.signedUrl) {
        setSignedError(data.error || "Failed to fetch signed snapshot URL");
        return;
      }
      setSignedSnapshot({ url: data.signedUrl, label });
    } catch {
      setSignedError("Network error fetching signed snapshot URL");
    }
  };

  const displayLevel: AccumulationLevel = aiStatus.modelConnected
    ? aiStatus.accumulationLevel
    : ((String(latestMeta.accumulation_level || "NORMAL").toUpperCase() as AccumulationLevel) ||
        "NORMAL");

  const levelTone = LEVEL_TONE[displayLevel] || "normal";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Camera & AI Waste Detection
          </h2>
          <p className="text-xs text-slate-400">
            MJPEG stream from Python FastAPI + Ultralytics YOLO with two configurable filter-zone ROIs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRoiModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-700 bg-cyan-950 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900"
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            Configure ROI Zones
          </button>
          <button
            type="button"
            onClick={() => void refreshAiStatus()}
            className="inline-flex items-center gap-1.5 rounded border border-navy-700 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Status
          </button>
        </div>
      </div>

      {/* Accumulation Classification Banner */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Smoothed Accumulation Level
            </div>
            <div className="mt-1 flex items-center gap-2">
              <StatusBadge
                tone={aiStatus.modelConnected ? levelTone : "neutral"}
                label={aiStatus.modelConnected ? displayLevel : "AI MODEL NOT CONNECTED"}
              />
              {!aiStatus.cameraOnline && (
                <StatusBadge tone="critical" label="CAMERA OFFLINE" />
              )}
              {aiStatus.cameraOnline && !aiStatus.modelConnected && (
                <StatusBadge tone="warning" label="Raw Feed — No AI" />
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 font-mono text-xs sm:grid-cols-4">
          <div>
            <div className="text-[10px] uppercase text-slate-500">Overall Cov</div>
            <div className="text-slate-100">
              {aiStatus.modelConnected
                ? `${aiStatus.overallCoveragePct.toFixed(1)}%`
                : "—"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Primary Zone</div>
            <div className="text-slate-100">
              {aiStatus.primaryZoneCoveragePct !== null
                ? `${aiStatus.primaryZoneCoveragePct.toFixed(1)}%`
                : "Unset"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Secondary Zone</div>
            <div className="text-slate-100">
              {aiStatus.secondaryZoneCoveragePct !== null
                ? `${aiStatus.secondaryZoneCoveragePct.toFixed(1)}%`
                : "Unset"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Objects / FPS</div>
            <div className="text-slate-100">
              {aiStatus.modelConnected ? aiStatus.objectCount : "—"} ·{" "}
              {aiStatus.cameraOnline ? `${aiStatus.fps.toFixed(1)} fps` : "0 fps"}
            </div>
          </div>
        </div>
      </section>

      {/* Main Layout: Large Live View + Detections List */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div
          ref={feedContainerRef}
          className="rounded border border-navy-700 bg-navy-900 p-3.5 lg:col-span-2"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-cyan-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Drain Channel Camera
              </h3>
              {aiStatus.cameraOnline ? (
                <StatusBadge tone="normal" label="LIVE" />
              ) : (
                <StatusBadge tone="critical" label="CAMERA OFFLINE" />
              )}
              {aiStatus.cameraOnline && !aiStatus.modelConnected && (
                <StatusBadge tone="warning" label="No AI" />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] text-slate-400">
                {aiStatus.lastFrameAt
                  ? new Date(aiStatus.lastFrameAt).toLocaleTimeString()
                  : "No frame"}
              </span>
              <button
                type="button"
                disabled={!aiStatus.cameraOnline || snapshotLoading}
                onClick={() => void handleSnapshotDownload()}
                className="inline-flex items-center gap-1 rounded border border-navy-700 bg-navy-950 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-600 disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
                Snapshot
              </button>
              <button
                type="button"
                onClick={() => void handleFullscreen()}
                className="inline-flex items-center gap-1 rounded border border-navy-700 bg-navy-950 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-600"
              >
                <Maximize2 className="h-3 w-3" />
                Fullscreen
              </button>
            </div>
          </div>

          {aiStatus.cameraOnline && aiStatus.streamUrl ? (
            <div className="overflow-hidden rounded border border-navy-700 bg-black">
              {/* Plain <img> MJPEG feed (no WebRTC) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={aiStatus.streamUrl}
                alt="Drain channel MJPEG stream"
                className="aspect-video w-full object-contain"
              />
            </div>
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center rounded border border-dashed border-red-900/70 bg-navy-950 p-6 text-center">
              <CameraOff className="mb-2 h-8 w-8 text-red-400" />
              <div className="font-mono text-sm font-bold uppercase tracking-wider text-red-300">
                CAMERA OFFLINE
              </div>
              {!aiStatus.modelConnected && (
                <div className="mt-1 font-mono text-xs text-amber-300">
                  AI MODEL NOT CONNECTED
                </div>
              )}
              <p className="mt-2 max-w-md text-xs text-slate-400">
                {aiStatus.detail}. Start the Python AI service in{" "}
                <code className="font-mono text-slate-300">/services/ai</code>{" "}
                with a connected camera (<code className="font-mono">CAMERA_SOURCE</code>).
              </p>
            </div>
          )}

          {!aiStatus.modelConnected && aiStatus.cameraOnline && (
            <div className="mt-2 rounded border border-amber-700 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
              <span className="font-mono font-bold">AI MODEL NOT CONNECTED:</span>{" "}
              Serving raw feed labelled &ldquo;No AI&rdquo;. Drop trained weights at{" "}
              <code className="font-mono">/services/ai/models/best.pt</code> to enable bounding boxes and accumulation scoring.
            </div>
          )}
        </div>

        {/* Live Detections List */}
        <div className="space-y-3">
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Latest Frame Detections
              </h3>
              <DemoBadge source={latestDetection?.source} />
            </div>

            {latestBoxes.length === 0 || latestDetection?.label === "no_waste" ? (
              <p className="text-xs text-slate-500">
                No waste objects detected in latest persisted sample.
              </p>
            ) : (
              <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                {latestBoxes.map((b, idx) => (
                  <li
                    key={`${b.category}-${idx}`}
                    className="flex items-center justify-between rounded border border-navy-700 bg-navy-950 px-2.5 py-1.5"
                  >
                    <span className="font-medium text-slate-100">
                      {b.category}
                    </span>
                    <span className="font-mono text-cyan-300">
                      {(b.confidence * 100).toFixed(1)}%
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Persisted Detection Feed ({aiDetections.length})
            </h3>
            {aiDetections.length === 0 ? (
              <p className="text-xs text-slate-500">
                No rows in <code className="font-mono">ai_detections</code> yet.
              </p>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {aiDetections.slice(0, 15).map((det) => {
                  const meta = (det.metadata || {}) as Record<string, unknown>;
                  const cov =
                    typeof meta.coverage_pct === "number"
                      ? `${meta.coverage_pct.toFixed(1)}%`
                      : det.blockage_score !== null
                      ? `${(det.blockage_score * 100).toFixed(0)}%`
                      : "—";
                  const lvl = String(meta.accumulation_level || "");
                  return (
                    <div
                      key={det.id}
                      className="rounded border border-navy-700 bg-navy-950 p-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">
                          {det.label}
                        </span>
                        <div className="flex items-center gap-1">
                          <DemoBadge source={det.source} />
                          <span className="font-mono text-cyan-300">
                            {(det.confidence * 100).toFixed(0)}%
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                        <span>
                          {lvl ? `${lvl} · ` : ""}Cov {cov}
                        </span>
                        <span>
                          {new Date(det.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* OVERLOADING Snapshot Events (Private Bucket via Signed URL) */}
      <section className="rounded border border-navy-700 bg-navy-900 p-3.5">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          OVERLOADING Snapshots ({overloadingEvents.length})
        </h3>
        {signedError && (
          <div className="mb-2 rounded border border-red-700 bg-red-950/60 px-3 py-1.5 text-xs text-red-200">
            {signedError}
          </div>
        )}
        {overloadingEvents.length === 0 ? (
          <p className="text-xs text-slate-500">
            No OVERLOADING snapshot events logged yet. Snapshots are automatically uploaded to the private{" "}
            <code className="font-mono">snapshots</code> bucket when smoothed accumulation reaches OVERLOADING.
          </p>
        ) : (
          <div className="space-y-2">
            {overloadingEvents.map((ev) => {
              const payload = (ev.payload || {}) as Record<string, unknown>;
              const snapPath =
                typeof payload.snapshot_path === "string"
                  ? payload.snapshot_path
                  : null;
              return (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-navy-700 bg-navy-950 p-2.5 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone="critical" label="OVERLOADING" />
                      <DemoBadge source={ev.source} />
                      <span className="font-medium text-slate-100">
                        {ev.message}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-slate-400">
                      {new Date(ev.created_at).toLocaleString()}
                      {snapPath ? ` · ${snapPath}` : ""}
                    </div>
                  </div>
                  {snapPath && (
                    <button
                      type="button"
                      onClick={() =>
                        void openSignedSnapshot(
                          snapPath,
                          `Overloading (${new Date(ev.created_at).toLocaleString()})`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-cyan-700 bg-cyan-950 px-2.5 py-1 text-xs text-cyan-200 hover:bg-cyan-900"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      View Signed Snapshot
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {roiModalOpen && (
        <RoiEditorModal
          nodeId={nodeId}
          initialPrimaryRaw={settingMap.get("roi_primary_zone")}
          initialSecondaryRaw={settingMap.get("roi_secondary_zone")}
          onClose={() => setRoiModalOpen(false)}
          onSaved={refetchSettings}
        />
      )}

      {signedSnapshot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setSignedSnapshot(null)}
        >
          <div
            className="w-full max-w-3xl rounded border border-navy-600 bg-navy-900 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                {signedSnapshot.label}
              </span>
              <button
                type="button"
                onClick={() => setSignedSnapshot(null)}
                className="rounded border border-navy-700 px-2 py-0.5 text-xs text-slate-300"
              >
                Close
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={signedSnapshot.url}
              alt={signedSnapshot.label}
              className="w-full rounded border border-navy-700"
            />
          </div>
        </div>
      )}
    </div>
  );
}
