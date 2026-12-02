"use client";

import React, { useEffect, useRef, useState } from "react";
import { Save, X } from "lucide-react";
import type { NormalizedRoi } from "@/lib/types";

type ActiveZone = "primary" | "secondary";

function parseInitialRoi(raw: string | null | undefined): NormalizedRoi | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NormalizedRoi>;
    if (
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      typeof parsed.w === "number" &&
      typeof parsed.h === "number"
    ) {
      return { x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h };
    }
  } catch {
    return null;
  }
  return null;
}

export function RoiEditorModal({
  nodeId,
  initialPrimaryRaw,
  initialSecondaryRaw,
  fallbackFrameDataUrl,
  onClose,
  onSaved,
}: {
  nodeId: string;
  initialPrimaryRaw: string | null | undefined;
  initialSecondaryRaw: string | null | undefined;
  fallbackFrameDataUrl?: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [activeZone, setActiveZone] = useState<ActiveZone>("primary");
  const [primaryRoi, setPrimaryRoi] = useState<NormalizedRoi | null>(() =>
    parseInitialRoi(initialPrimaryRaw)
  );
  const [secondaryRoi, setSecondaryRoi] = useState<NormalizedRoi | null>(() =>
    parseInitialRoi(initialSecondaryRaw)
  );
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function loadSnapshot() {
      setSnapshotError(null);
      try {
        const res = await fetch(`/api/ai/snapshot?raw=1&t=${Date.now()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          if (active) {
            if (fallbackFrameDataUrl) {
              setSnapshotUrl(fallbackFrameDataUrl);
            } else {
              setSnapshotError(
                "Camera snapshot unavailable (CAMERA OFFLINE). You can still clear or preview existing ROI coordinates."
              );
            }
          }
          return;
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) setSnapshotUrl(objectUrl);
      } catch {
        if (active) {
          if (fallbackFrameDataUrl) {
            setSnapshotUrl(fallbackFrameDataUrl);
          } else {
            setSnapshotError("Failed to fetch snapshot from AI service.");
          }
        }
      }
    }

    void loadSnapshot();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fallbackFrameDataUrl]);

  const getNormalizedPoint = (
    e: React.MouseEvent<HTMLDivElement>
  ): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    setDragStart(pt);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    const x = Math.min(dragStart.x, pt.x);
    const y = Math.min(dragStart.y, pt.y);
    const w = Math.max(0.02, Math.abs(pt.x - dragStart.x));
    const h = Math.max(0.02, Math.abs(pt.y - dragStart.y));
    const next: NormalizedRoi = {
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      w: Number(Math.min(1 - x, w).toFixed(4)),
      h: Number(Math.min(1 - y, h).toFixed(4)),
    };
    if (activeZone === "primary") {
      setPrimaryRoi(next);
    } else {
      setSecondaryRoi(next);
    }
  };

  const handleMouseUp = () => {
    setDragStart(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          node_id: nodeId,
          values: {
            roi_primary_zone: primaryRoi ? JSON.stringify(primaryRoi) : "",
            roi_secondary_zone: secondaryRoi
              ? JSON.stringify(secondaryRoi)
              : "",
          },
          updated_by: "roi-editor",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setSaveError(data.error || "Failed to save ROI zones.");
      } else {
        await onSaved();
        onClose();
      }
    } catch {
      setSaveError("Network error saving ROI zones.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-3xl rounded border border-navy-600 bg-navy-900 p-4">
        <div className="mb-3 flex items-center justify-between border-b border-navy-700 pb-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Filter Zone ROI Calibration
            </h3>
            <p className="text-xs text-slate-400">
              Select a zone and click-drag on the snapshot to define normalized coverage rectangles.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-navy-700 p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveZone("primary")}
              className={`rounded border px-3 py-1 text-xs font-semibold ${
                activeZone === "primary"
                  ? "border-sky-400 bg-sky-950 text-sky-200"
                  : "border-navy-700 bg-navy-950 text-slate-400"
              }`}
            >
              Draw Primary-Filter Zone
            </button>
            <button
              type="button"
              onClick={() => setActiveZone("secondary")}
              className={`rounded border px-3 py-1 text-xs font-semibold ${
                activeZone === "secondary"
                  ? "border-cyan-400 bg-cyan-950 text-cyan-200"
                  : "border-navy-700 bg-navy-950 text-slate-400"
              }`}
            >
              Draw Secondary-Filter Zone
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setPrimaryRoi(null)}
              className="rounded border border-navy-700 px-2 py-1 text-slate-300 hover:border-red-600"
            >
              Clear Primary
            </button>
            <button
              type="button"
              onClick={() => setSecondaryRoi(null)}
              className="rounded border border-navy-700 px-2 py-1 text-slate-300 hover:border-red-600"
            >
              Clear Secondary
            </button>
          </div>
        </div>

        {snapshotError && (
          <div className="mb-3 rounded border border-amber-700 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
            {snapshotError}
          </div>
        )}

        {/* Interactive drawing stage */}
        <div
          ref={stageRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          className="relative aspect-video w-full cursor-crosshair select-none overflow-hidden rounded border border-navy-700 bg-navy-950"
        >
          {snapshotUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={snapshotUrl}
              alt="Snapshot for ROI calibration"
              draggable={false}
              className="h-full w-full object-fill"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center font-mono text-xs text-slate-500">
              CAMERA SNAPSHOT UNAVAILABLE — GRID PREVIEW
            </div>
          )}

          {primaryRoi && (
            <div
              style={{
                left: `${primaryRoi.x * 100}%`,
                top: `${primaryRoi.y * 100}%`,
                width: `${primaryRoi.w * 100}%`,
                height: `${primaryRoi.h * 100}%`,
              }}
              className="pointer-events-none absolute border-2 border-sky-400 bg-sky-500/15"
            >
              <span className="bg-sky-950/90 px-1 font-mono text-[10px] font-bold text-sky-200">
                PRIMARY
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
              className="pointer-events-none absolute border-2 border-cyan-400 bg-cyan-500/15"
            >
              <span className="bg-cyan-950/90 px-1 font-mono text-[10px] font-bold text-cyan-200">
                SECONDARY
              </span>
            </div>
          )}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 font-mono text-[11px] text-slate-400 sm:grid-cols-2">
          <div>
            Primary:{" "}
            <span className="text-slate-200">
              {primaryRoi ? JSON.stringify(primaryRoi) : "Unset"}
            </span>
          </div>
          <div>
            Secondary:{" "}
            <span className="text-slate-200">
              {secondaryRoi ? JSON.stringify(secondaryRoi) : "Unset"}
            </span>
          </div>
        </div>

        {saveError && (
          <div className="mt-2 rounded border border-red-700 bg-red-950/60 px-3 py-1.5 text-xs text-red-200">
            {saveError}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-navy-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded border border-cyan-600 bg-cyan-950 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-900 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save ROI Zones"}
          </button>
        </div>
      </div>
    </div>
  );
}
