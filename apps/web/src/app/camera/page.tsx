"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  CameraOff,
  CheckSquare,
  Download,
  Eye,
  Maximize2,
  RefreshCw,
  Sliders,
  Sparkles,
  SquareDashedMousePointer,
} from "lucide-react";
import { useNodeContext } from "@/hooks/useNodeContext";
import type {
  AccumulationLevel,
  GeminiVisionVerdict,
  NormalizedRoi,
} from "@/lib/types";
import { RoiEditorModal } from "@/components/camera/RoiEditorModal";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

interface ParsedDetectionBox {
  category: string;
  confidence: number;
}

interface RhyxStatusResponse {
  reachable: boolean;
  statusText: string;
  readyVersion: number | null;
  cameraUrl: string;
}

const RHYX_WIDTH = 320;
const RHYX_HEIGHT = 240;

const LEVEL_TONE: Record<AccumulationLevel, BadgeTone> = {
  NORMAL: "normal",
  MODERATE: "warning",
  HIGH: "warning",
  OVERLOADING: "critical",
};

function parseRoiJson(raw: string | null | undefined): NormalizedRoi | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<NormalizedRoi>;
    if (
      typeof p.x === "number" &&
      typeof p.y === "number" &&
      typeof p.w === "number" &&
      typeof p.h === "number"
    ) {
      return { x: p.x, y: p.y, w: p.w, h: p.h };
    }
  } catch {
    return null;
  }
  return null;
}

export default function CameraAiPage() {
  const {
    nodeId,
    aiStatus,
    refreshAiStatus,
    aiDetections,
    events,
    settingsRows,
    refetchSettings,
    refetchMaintenance,
    flow,
    chamber,
    isStale,
    engineState,
    engineOnline,
  } = useNodeContext();

  const [cameraUrl, setCameraUrl] = useState("http://10.78.165.149");
  const [autoPoll, setAutoPoll] = useState(true);
  const [rhyxReachable, setRhyxReachable] = useState<boolean>(false);
  const [rhyxStatusText, setRhyxStatusText] = useState<string>("Connecting...");
  const [rhyxVersion, setRhyxVersion] = useState<number>(0);
  const [rhyxLastFrameAt, setRhyxLastFrameAt] = useState<string | null>(null);
  const [rhyxHasFrame, setRhyxHasFrame] = useState<boolean>(false);
  const [captureBusy, setCaptureBusy] = useState<boolean>(false);

  const [roiModalOpen, setRoiModalOpen] = useState(false);
  const [roiFallbackUrl, setRoiFallbackUrl] = useState<string | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [signedSnapshot, setSignedSnapshot] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [signedError, setSignedError] = useState<string | null>(null);

  // Visual decision observation log
  const [obsNote, setObsNote] = useState("");
  const [obsSaving, setObsSaving] = useState(false);
  const [obsFeedback, setObsFeedback] = useState<string | null>(null);

  // On-demand Gemini Vision verdict
  const [manualGemini, setManualGemini] = useState<GeminiVisionVerdict | null>(
    null
  );
  const [geminiBusy, setGeminiBusy] = useState(false);
  const [geminiErr, setGeminiErr] = useState<string | null>(null);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pollBusyRef = useRef<boolean>(false);
  const displayedVersionRef = useRef<number>(0);

  const settingMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const row of settingsRows) m.set(row.key, row.value);
    return m;
  }, [settingsRows]);

  const primaryRoi = useMemo(
    () => parseRoiJson(settingMap.get("roi_primary_zone")),
    [settingMap]
  );
  const secondaryRoi = useMemo(
    () => parseRoiJson(settingMap.get("roi_secondary_zone")),
    [settingMap]
  );

  // When Python AI service is actively streaming MJPEG, prefer it; otherwise use direct RHYX RGB565 feed
  const usingPythonStream = Boolean(
    aiStatus.serviceReachable && aiStatus.cameraOnline && aiStatus.streamUrl
  );

  const fetchAndRenderRhyxFrame = useCallback(
    async (version: number, targetUrl: string) => {
      const frameRes = await fetch(
        `/api/camera/device?action=frame&v=${version}&url=${encodeURIComponent(
          targetUrl
        )}`,
        { cache: "no-store" }
      );
      if (!frameRes.ok) {
        setRhyxStatusText("IMAGE RETRIEVAL FAILED");
        return;
      }

      const data = new Uint8Array(await frameRes.arrayBuffer());
      if (data.length !== RHYX_WIDTH * RHYX_HEIGHT * 2) {
        setRhyxStatusText(`INVALID IMAGE SIZE (${data.length} bytes)`);
        return;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const imageData = ctx.createImageData(RHYX_WIDTH, RHYX_HEIGHT);
          const pixels = imageData.data;

          for (let i = 0; i < RHYX_WIDTH * RHYX_HEIGHT; i++) {
            const value = (data[i * 2] << 8) | data[i * 2 + 1];
            const r = (value >> 11) & 0x1f;
            const g = (value >> 5) & 0x3f;
            const b = value & 0x1f;

            pixels[i * 4] = Math.round((r * 255) / 31);
            pixels[i * 4 + 1] = Math.round((g * 255) / 63);
            pixels[i * 4 + 2] = Math.round((b * 255) / 31);
            pixels[i * 4 + 3] = 255;
          }

          ctx.putImageData(imageData, 0, 0);
        }
      }

      displayedVersionRef.current = version;
      setRhyxVersion(version);
      setRhyxHasFrame(true);
      setRhyxLastFrameAt(new Date().toISOString());
      setRhyxStatusText(`IMAGE ACTIVE (v${version})`);

      // Acknowledge receipt back to RHYX camera
      void fetch(
        `/api/camera/device?action=viewed&v=${version}&url=${encodeURIComponent(
          targetUrl
        )}`,
        { cache: "no-store" }
      );
    },
    []
  );

  const pollRhyxOnce = useCallback(async () => {
    if (pollBusyRef.current || usingPythonStream) return;
    pollBusyRef.current = true;
    try {
      const res = await fetch(
        `/api/camera/device?action=status&url=${encodeURIComponent(cameraUrl)}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        setRhyxReachable(false);
        setRhyxStatusText("CAMERA OFFLINE");
        return;
      }
      const data = (await res.json()) as RhyxStatusResponse;
      setRhyxReachable(data.reachable);

      if (!data.reachable) {
        setRhyxStatusText("CAMERA OFFLINE");
        return;
      }

      if (
        data.readyVersion !== null &&
        data.readyVersion !== displayedVersionRef.current
      ) {
        await fetchAndRenderRhyxFrame(data.readyVersion, cameraUrl);
      } else {
        setRhyxStatusText(
          data.statusText === "EMPTY"
            ? "CONNECTED · WAITING FOR NEXT IMAGE (EMPTY)"
            : data.statusText
        );
      }
    } catch {
      setRhyxReachable(false);
      setRhyxStatusText("CAMERA OFFLINE");
    } finally {
      pollBusyRef.current = false;
    }
  }, [cameraUrl, fetchAndRenderRhyxFrame, usingPythonStream]);

  useEffect(() => {
    if (usingPythonStream || !autoPoll) return;
    void pollRhyxOnce();
    const id = setInterval(() => {
      void pollRhyxOnce();
    }, 500);
    return () => clearInterval(id);
  }, [usingPythonStream, autoPoll, pollRhyxOnce]);

  // Keep AI detection verdict & counts fresh every 2s while viewing Camera & AI
  useEffect(() => {
    const id = setInterval(() => {
      void refreshAiStatus();
    }, 2000);
    return () => clearInterval(id);
  }, [refreshAiStatus]);

  const handleManualCapture = async () => {
    setCaptureBusy(true);
    try {
      const res = await fetch(
        `/api/camera/device?action=capture&url=${encodeURIComponent(cameraUrl)}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as { ok?: boolean; message?: string };
      setRhyxStatusText(data.message || (res.ok ? "CAPTURE REQUESTED" : "CAPTURE FAILED"));
      if (res.ok) {
        setTimeout(() => {
          void pollRhyxOnce();
          void refreshAiStatus();
        }, 600);
        setTimeout(() => {
          void refreshAiStatus();
        }, 1600);
      }
    } catch {
      setRhyxStatusText("CAPTURE FAILED");
    } finally {
      setCaptureBusy(false);
    }
  };

  const latestDetection = aiDetections[0] || null;

  // Prefer real-time Python service detections when live, falling back to latest Supabase row
  const latestBoxes = useMemo<ParsedDetectionBox[]>(() => {
    if (aiStatus.serviceReachable && aiStatus.modelConnected && aiStatus.liveBoxes) {
      return aiStatus.liveBoxes;
    }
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
  }, [aiStatus.serviceReachable, aiStatus.modelConnected, aiStatus.liveBoxes, latestDetection]);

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
      if (!usingPythonStream && canvasRef.current && rhyxHasFrame) {
        const dataUrl = canvasRef.current.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${nodeId}-rhyx-v${rhyxVersion}-${Date.now()}.png`;
        a.click();
        return;
      }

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

  const openRoiModal = () => {
    if (!usingPythonStream && canvasRef.current && rhyxHasFrame) {
      setRoiFallbackUrl(canvasRef.current.toDataURL("image/png"));
    } else {
      setRoiFallbackUrl(null);
    }
    setRoiModalOpen(true);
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

  const logVisualDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obsNote.trim()) return;
    setObsSaving(true);
    setObsFeedback(null);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          action: "camera_visual_inspection",
          performed_by: "camera-operator",
          notes: `${obsNote.trim()} (Camera ${cameraUrl}${
            rhyxVersion ? ` frame v${rhyxVersion}` : ""
          })`,
          source: "hardware",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setObsFeedback(data.error || "Failed to save observation.");
      } else {
        setObsNote("");
        setObsFeedback("Visual inspection logged to maintenance_records.");
        await refetchMaintenance();
      }
    } finally {
      setObsSaving(false);
    }
  };

  const analyzeFrameWithGemini = async () => {
    setGeminiBusy(true);
    setGeminiErr(null);
    try {
      let imageDataUrl: string | undefined;
      if (!usingPythonStream && canvasRef.current && rhyxHasFrame) {
        imageDataUrl = canvasRef.current.toDataURL("image/png");
      }
      const res = await fetch("/api/ai/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageDataUrl,
          flowText: isStale ? "STALE" : flow.primaryText,
          chamberText:
            chamber.calibrated && chamber.fillPct !== null
              ? `${chamber.fillPct}%`
              : "Uncalibrated",
        }),
      });
      const data = (await res.json()) as {
        gemini?: GeminiVisionVerdict;
        error?: string;
      };
      if (!res.ok || !data.gemini) {
        setGeminiErr(data.error || "Gemini analysis failed.");
      } else {
        setManualGemini(data.gemini);
      }
    } catch {
      setGeminiErr("Network error calling Gemini analyzer.");
    } finally {
      setGeminiBusy(false);
    }
  };

  const activeGemini = useMemo<GeminiVisionVerdict | null>(() => {
    const serverG = aiStatus.gemini || null;
    if (!manualGemini) return serverG;
    if (!serverG || !serverG.last_analyzed_at) return manualGemini;
    if (!manualGemini.last_analyzed_at) return serverG;
    return Date.parse(manualGemini.last_analyzed_at) >=
      Date.parse(serverG.last_analyzed_at)
      ? manualGemini
      : serverG;
  }, [aiStatus.gemini, manualGemini]);

  const effectiveCameraOnline = usingPythonStream || rhyxReachable;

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
            Live RHYX M21-45 RGB565 feed (<code className="font-mono">{cameraUrl}</code>) and YOLO accumulation analysis for operational decision-making.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openRoiModal}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-700 bg-cyan-950 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900"
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            Configure ROI Zones
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshAiStatus();
              void pollRhyxOnce();
            }}
            className="inline-flex items-center gap-1.5 rounded border border-navy-700 bg-navy-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Status
          </button>
        </div>
      </div>

      {/* Direct Camera Connection Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="rhyx-camera-url"
            className="font-semibold uppercase tracking-wider text-slate-400"
          >
            Camera IP:
          </label>
          <input
            id="rhyx-camera-url"
            type="text"
            value={cameraUrl}
            onChange={(e) => setCameraUrl(e.target.value)}
            className="w-52 rounded border border-navy-600 bg-navy-950 px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
          <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={(e) => setAutoPoll(e.target.checked)}
              className="accent-cyan-500"
            />
            <span>Auto-Poll (500ms)</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-slate-300">
            RHYX M21-45 (320×240 RGB565): {rhyxStatusText}
          </span>
          <button
            type="button"
            disabled={captureBusy || !effectiveCameraOnline}
            onClick={() => void handleManualCapture()}
            className="inline-flex items-center gap-1.5 rounded border border-emerald-700 bg-emerald-950 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-900 disabled:opacity-40"
          >
            <Camera className="h-3.5 w-3.5" />
            {captureBusy ? "Capturing..." : "Manual Capture"}
          </button>
        </div>
      </section>

      {/* Accumulation Classification Banner */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded border border-navy-700 bg-navy-900 p-3.5">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Camera & AI Classification
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <StatusBadge
              tone={aiStatus.modelConnected ? levelTone : "neutral"}
              label={
                aiStatus.modelConnected ? displayLevel : "AI MODEL NOT CONNECTED"
              }
            />
            {!effectiveCameraOnline ? (
              <StatusBadge tone="critical" label="CAMERA OFFLINE" />
            ) : (
              <StatusBadge
                tone="normal"
                label={usingPythonStream ? "AI Stream Live" : "RHYX Camera Connected"}
              />
            )}
            {effectiveCameraOnline && !aiStatus.modelConnected && (
              <StatusBadge tone="warning" label="Raw Feed — No AI" />
            )}
          </div>
          {(aiStatus.modelConnected || activeGemini?.condition) && (() => {
            const geminiGarbage =
              activeGemini?.garbage_present === true ||
              activeGemini?.condition === "mesh_blocked" ||
              activeGemini?.condition === "debris_present";
            const yoloGarbage =
              aiStatus.objectCount > 0 || aiStatus.overallCoveragePct > 0;
            const hasGarbage = geminiGarbage || yoloGarbage;
            const pct =
              activeGemini?.estimated_blockage_pct !== null &&
              activeGemini?.estimated_blockage_pct !== undefined &&
              geminiGarbage
                ? `${activeGemini.estimated_blockage_pct}%`
                : `${aiStatus.overallCoveragePct.toFixed(1)}%`;

            return (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge
                  tone={hasGarbage ? "critical" : "normal"}
                  label={hasGarbage ? "Garbage detected" : "No Garbage Present"}
                />
                <span className="font-mono text-slate-300">
                  {hasGarbage
                    ? `(${pct} coverage${
                        aiStatus.objectCount > 0
                          ? ` · ${aiStatus.objectCount} YOLO object(s)`
                          : ""
                      })`
                    : "(0.0% coverage)"}
                </span>
              </div>
            );
          })()}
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
                : primaryRoi
                ? "ROI Set"
                : "Unset"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Secondary Zone</div>
            <div className="text-slate-100">
              {aiStatus.secondaryZoneCoveragePct !== null
                ? `${aiStatus.secondaryZoneCoveragePct.toFixed(1)}%`
                : secondaryRoi
                ? "ROI Set"
                : "Unset"}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-slate-500">Objects / FPS</div>
            <div className="text-slate-100">
              {aiStatus.modelConnected ? aiStatus.objectCount : "—"} ·{" "}
              {usingPythonStream
                ? `${aiStatus.fps.toFixed(1)} fps`
                : rhyxVersion > 0
                ? `v${rhyxVersion}`
                : "0 fps"}
            </div>
          </div>
        </div>
      </section>

      {/* Main Layout: Live Feed + Decision-Making Side Panel */}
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
              {effectiveCameraOnline ? (
                <StatusBadge tone="normal" label="LIVE" />
              ) : (
                <StatusBadge tone="critical" label="CAMERA OFFLINE" />
              )}
              {effectiveCameraOnline && !aiStatus.modelConnected && (
                <StatusBadge tone="warning" label="No AI" />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] text-slate-400">
                {usingPythonStream && aiStatus.lastFrameAt
                  ? new Date(aiStatus.lastFrameAt).toLocaleTimeString()
                  : rhyxLastFrameAt
                  ? `Received ${new Date(rhyxLastFrameAt).toLocaleTimeString()}`
                  : "Awaiting frame"}
              </span>
              <button
                type="button"
                disabled={
                  snapshotLoading ||
                  (!usingPythonStream && !rhyxHasFrame)
                }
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

          {usingPythonStream && aiStatus.streamUrl ? (
            <div className="overflow-hidden rounded border border-navy-700 bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={aiStatus.streamUrl}
                alt="Drain channel MJPEG stream"
                className="aspect-video w-full object-contain"
              />
            </div>
          ) : effectiveCameraOnline ? (
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded border border-navy-700 bg-black">
              <canvas
                ref={canvasRef}
                width={RHYX_WIDTH}
                height={RHYX_HEIGHT}
                className="h-full w-full object-contain"
              />

              {/* Primary / Secondary ROI overlays on live RHYX frame */}
              {primaryRoi && (
                <div
                  style={{
                    left: `${primaryRoi.x * 100}%`,
                    top: `${primaryRoi.y * 100}%`,
                    width: `${primaryRoi.w * 100}%`,
                    height: `${primaryRoi.h * 100}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-sky-400 bg-sky-500/10"
                >
                  <span className="bg-sky-950/90 px-1 font-mono text-[10px] font-bold text-sky-200">
                    PRIMARY FILTER
                  </span>
                </div>
              )}

              {secondaryRoi && (
                <div
                  style={{
                    left: `${secondaryRoi.x * 100}%`,
                    top: `${secondaryRoi.y * 100}%`,
                    width: `${secondaryRoi.w * 100}%`,
                    height: `${secondaryRoi.h * 100}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-cyan-400 bg-cyan-500/10"
                >
                  <span className="bg-cyan-950/90 px-1 font-mono text-[10px] font-bold text-cyan-200">
                    SECONDARY FILTER
                  </span>
                </div>
              )}

              {!rhyxHasFrame && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-navy-950/85 p-4 text-center">
                  <Camera className="mb-2 h-7 w-7 text-cyan-400" />
                  <div className="font-mono text-xs font-semibold text-slate-200">
                    CONNECTED TO RHYX M21-45 ({cameraUrl})
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {rhyxStatusText} — click{" "}
                    <span className="font-semibold text-emerald-300">
                      Manual Capture
                    </span>{" "}
                    to fetch a live frame immediately.
                  </div>
                </div>
              )}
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
                Could not reach <code className="font-mono">{cameraUrl}</code> or{" "}
                <code className="font-mono">AI_SERVICE_URL</code>. Check camera power and Wi-Fi hotspot connection.
              </p>
            </div>
          )}

          {!aiStatus.modelConnected && effectiveCameraOnline && (
            <div className="mt-2 rounded border border-amber-700 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
              <span className="font-mono font-bold">AI MODEL NOT CONNECTED:</span>{" "}
              Showing raw camera feed labelled &ldquo;No AI&rdquo;. Start{" "}
              <code className="font-mono">services/ai</code> with{" "}
              <code className="font-mono">CAMERA_SOURCE={cameraUrl}</code> and{" "}
              <code className="font-mono">models/best.pt</code> for automated YOLO detection boxes.
            </div>
          )}
        </div>

        {/* Decision-Making Context & Detections Side Panel */}
        <div className="space-y-3">
          {/* Gemini Vision Water-Flow & Mesh Judge */}
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-cyan-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Gemini Vision Judge
                </h3>
              </div>
              <button
                type="button"
                disabled={geminiBusy || !effectiveCameraOnline}
                onClick={() => void analyzeFrameWithGemini()}
                className="rounded border border-cyan-700 bg-cyan-950 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900 disabled:opacity-40"
              >
                {geminiBusy || activeGemini?.analyzing
                  ? "Analyzing..."
                  : "Analyze Frame"}
              </button>
            </div>

            {geminiErr && (
              <div className="rounded border border-red-800 bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-200">
                {geminiErr}
              </div>
            )}

            {activeGemini?.error && !geminiErr && (
              <div className="rounded border border-amber-800 bg-amber-950/50 px-2.5 py-1.5 text-[11px] text-amber-200">
                Gemini note: {activeGemini.error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {activeGemini?.condition ? (
                <>
                  <StatusBadge
                    tone={
                      activeGemini.garbage_present ||
                      activeGemini.condition !== "normal_flow"
                        ? "critical"
                        : "normal"
                    }
                    label={
                      activeGemini.garbage_present ||
                      activeGemini.condition !== "normal_flow"
                        ? "Garbage detected"
                        : "No Garbage Present"
                    }
                  />
                  <StatusBadge
                    tone={
                      activeGemini.condition === "mesh_blocked"
                        ? "critical"
                        : activeGemini.condition === "debris_present"
                        ? "warning"
                        : "normal"
                    }
                    label={
                      activeGemini.condition === "mesh_blocked"
                        ? "GARBAGE BLOCKING MESH"
                        : activeGemini.condition === "debris_present"
                        ? "DEBRIS PRESENT"
                        : "NORMAL WATER FLOW"
                    }
                  />
                </>
              ) : (
                <StatusBadge tone="neutral" label="Awaiting Analysis" />
              )}
              {activeGemini?.model && (
                <span className="font-mono text-[10px] text-slate-400">
                  {activeGemini.model}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
              <div className="rounded border border-navy-700 bg-navy-950 p-1.5">
                <div className="text-[9px] uppercase text-slate-500">Water Flow</div>
                <div className="text-slate-100">
                  {activeGemini?.water_flowing === null ||
                  activeGemini?.water_flowing === undefined
                    ? "—"
                    : activeGemini.water_flowing
                    ? "FLOWING"
                    : "DRY / STOPPED"}
                </div>
              </div>
              <div className="rounded border border-navy-700 bg-navy-950 p-1.5">
                <div className="text-[9px] uppercase text-slate-500">Verdict</div>
                <div
                  className={
                    activeGemini?.garbage_present === true
                      ? "font-semibold text-red-300"
                      : activeGemini?.garbage_present === false
                      ? "font-semibold text-emerald-300"
                      : "text-slate-100"
                  }
                >
                  {activeGemini?.garbage_present === null ||
                  activeGemini?.garbage_present === undefined
                    ? "—"
                    : activeGemini.garbage_present
                    ? "Garbage detected"
                    : "No Garbage Present"}
                </div>
              </div>
              <div className="rounded border border-navy-700 bg-navy-950 p-1.5">
                <div className="text-[9px] uppercase text-slate-500">Mesh Block</div>
                <div className="text-slate-100">
                  {activeGemini?.estimated_blockage_pct !== null &&
                  activeGemini?.estimated_blockage_pct !== undefined
                    ? `${activeGemini.estimated_blockage_pct}%`
                    : "—"}
                </div>
              </div>
            </div>

            {activeGemini?.reason && (
              <p className="text-[11px] text-slate-200">
                <span className="font-semibold text-slate-400">Assessment: </span>
                {activeGemini.reason}
              </p>
            )}
            {activeGemini?.recommended_action && (
              <p className="text-[11px] text-cyan-300">
                <span className="font-semibold">Action: </span>
                {activeGemini.recommended_action}
              </p>
            )}
            {activeGemini?.detected_items &&
              activeGemini.detected_items.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {activeGemini.detected_items.map((item, idx) => (
                    <span
                      key={`${item}-${idx}`}
                      className="rounded border border-navy-700 bg-navy-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-200"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              )}
          </div>

          {/* Decision-Making Context */}
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Decision Context
              </h3>
              <StatusBadge
                tone={engineOnline ? "normal" : "warning"}
                label={engineOnline ? "Engine Live" : "Engine Offline"}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded border border-navy-700 bg-navy-950 p-2">
                <div className="text-[10px] uppercase text-slate-500">Flow</div>
                <div className="font-mono font-semibold text-slate-100">
                  {isStale ? "STALE" : flow.primaryText}
                </div>
              </div>
              <div className="rounded border border-navy-700 bg-navy-950 p-2">
                <div className="text-[10px] uppercase text-slate-500">Chamber</div>
                <div className="font-mono font-semibold text-slate-100">
                  {isStale
                    ? "STALE"
                    : chamber.calibrated && chamber.fillPct !== null
                    ? `${chamber.fillPct}%`
                    : "Uncalibrated"}
                </div>
              </div>
            </div>

            <div className="rounded border border-navy-700 bg-navy-950 p-2 text-xs">
              <div className="text-[10px] uppercase text-slate-500">
                Blockage State
              </div>
              <div className="mt-0.5 font-mono font-semibold text-cyan-300">
                {engineState?.blockage_state || "NORMAL"}
              </div>
              <p className="mt-1 text-[11px] text-slate-300">
                {engineState?.recommended_action ||
                  "Inspect live camera frame alongside flow & chamber telemetry before dispatching actuation."}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link
                href="/mechanical"
                className="inline-flex items-center gap-1 rounded border border-cyan-700 bg-cyan-950 px-2.5 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-900"
              >
                <Sliders className="h-3.5 w-3.5" />
                Actuate Pusher / Bypass
              </Link>
              <Link
                href="/chamber"
                className="rounded border border-navy-700 bg-navy-950 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-600"
              >
                Chamber View
              </Link>
            </div>

            {/* Quick Visual Observation Log */}
            <form
              onSubmit={logVisualDecision}
              className="space-y-1.5 border-t border-navy-800 pt-2.5 text-xs"
            >
              <label
                htmlFor="visual-obs-note"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Log Visual Decision / Inspection
              </label>
              <input
                id="visual-obs-note"
                type="text"
                value={obsNote}
                onChange={(e) => setObsNote(e.target.value)}
                placeholder="e.g. Debris buildup visible at primary filter"
                className="w-full rounded border border-navy-700 bg-navy-950 px-2 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={obsSaving || !obsNote.trim()}
                className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-950 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-900 disabled:opacity-40"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {obsSaving ? "Saving..." : "Record Observation"}
              </button>
              {obsFeedback && (
                <p className="text-[11px] text-cyan-300">{obsFeedback}</p>
              )}
            </form>
          </div>

          {/* Latest AI Detections */}
          <div className="rounded border border-navy-700 bg-navy-900 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Latest AI Detections
              </h3>
              <DemoBadge source={latestDetection?.source} />
            </div>

            {latestBoxes.length === 0 ? (
              <p className="text-xs text-slate-500">
                {aiStatus.modelConnected
                  ? "No garbage objects detected in the current frame."
                  : "No persisted YOLO detections yet."}
              </p>
            ) : (
              <ul className="max-h-40 space-y-1.5 overflow-y-auto pr-1 text-xs">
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
            No OVERLOADING snapshot events logged yet. Snapshots upload automatically when YOLO + Decision Engine confirm overloading.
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
          fallbackFrameDataUrl={roiFallbackUrl}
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
