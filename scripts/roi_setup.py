"""Local OpenCV ROI Zone Setup Tool (Laptop-only, never displays images on the dashboard).

Fetches a single RGB565 frame from CAMERA_URL (or loads a local image file), lets the
operator draw `roi_primary_zone` and `roi_secondary_zone` rectangles, and saves the
normalized coordinates into Supabase `settings` using SUPABASE_SECRET_KEY.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import cv2
import httpx
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from services.ai.image_codec import FRAME_BYTES, decode_rgb565_qvga


def load_frame(camera_url: str | None, image_path: str | None):
    if image_path:
        p = Path(image_path)
        if p.suffix.lower() in (".rgb565", ".bin"):
            return decode_rgb565_qvga(p.read_bytes())
        img = cv2.imread(str(p))
        if img is None:
            raise RuntimeError(f"Could not read image from {p}")
        return img

    if not camera_url:
        raise RuntimeError("Provide --image or set CAMERA_URL")

    base = camera_url.rstrip("/")
    with httpx.Client(timeout=5.0) as client:
        resp = client.get(f"{base}/frame")
        resp.raise_for_status()
        if len(resp.content) != FRAME_BYTES:
            raise RuntimeError(
                f"Expected {FRAME_BYTES} RGB565 bytes from {base}/frame, got {len(resp.content)}"
            )
        return decode_rgb565_qvga(resp.content)


def save_rois_to_supabase(
    *,
    supabase_url: str,
    secret_key: str,
    node_id: str,
    primary_json: str | None,
    secondary_json: str | None,
) -> None:
    rows = []
    if primary_json is not None:
        rows.append(
            {
                "node_id": node_id,
                "key": "roi_primary_zone",
                "value": primary_json,
                "description": "Normalized primary filter-zone ROI configured via local OpenCV tool.",
                "source": "hardware",
            }
        )
    if secondary_json is not None:
        rows.append(
            {
                "node_id": node_id,
                "key": "roi_secondary_zone",
                "value": secondary_json,
                "description": "Normalized secondary filter-zone ROI configured via local OpenCV tool.",
                "source": "hardware",
            }
        )
    if not rows:
        print("[ROI] Nothing selected; no settings written.")
        return

    with httpx.Client(timeout=8.0) as client:
        resp = client.post(
            f"{supabase_url.rstrip('/')}/rest/v1/settings",
            params={"on_conflict": "node_id,key"},
            json=rows,
            headers={
                "apikey": secret_key,
                "Authorization": f"Bearer {secret_key}",
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates",
            },
        )
        resp.raise_for_status()
    print(f"[ROI] Saved {len(rows)} ROI zone(s) to Supabase settings for {node_id}.")


def main() -> None:
    load_dotenv(ROOT_DIR / "services" / "ai" / ".env")
    load_dotenv(ROOT_DIR / ".env")

    parser = argparse.ArgumentParser(description="Local OpenCV ROI calibration tool")
    parser.add_argument("--camera-url", default=os.getenv("CAMERA_URL", ""))
    parser.add_argument("--image", default="", help="Optional local .png/.jpg/.rgb565 frame")
    parser.add_argument("--node-id", default=os.getenv("NODE_ID", "node-01"))
    args = parser.parse_args()

    frame = load_frame(args.camera_url or None, args.image or None)
    h, w = frame.shape[:2]

    print("[ROI] Draw PRIMARY zone rectangle, press ENTER/SPACE (or ESC to skip).")
    r1 = cv2.selectROI("Select Primary ROI Zone", frame, showCrosshair=True)
    cv2.destroyWindow("Select Primary ROI Zone")

    print("[ROI] Draw SECONDARY zone rectangle, press ENTER/SPACE (or ESC to skip).")
    r2 = cv2.selectROI("Select Secondary ROI Zone", frame, showCrosshair=True)
    cv2.destroyAllWindows()

    def _norm(rect: tuple[int, int, int, int]) -> str | None:
        x, y, rw, rh = rect
        if rw <= 2 or rh <= 2:
            return None
        return json.dumps(
            {
                "x": round(x / w, 4),
                "y": round(y / h, 4),
                "w": round(rw / w, 4),
                "h": round(rh / h, 4),
            }
        )

    p_json = _norm(r1)
    s_json = _norm(r2)
    print(f"[ROI] Primary: {p_json}")
    print(f"[ROI] Secondary: {s_json}")

    supa_url = os.getenv("SUPABASE_URL", "")
    supa_key = os.getenv("SUPABASE_SECRET_KEY", "")
    if not supa_url or not supa_key:
        print("[ROI] SUPABASE_URL / SUPABASE_SECRET_KEY missing; print-only mode.")
        return

    save_rois_to_supabase(
        supabase_url=supa_url,
        secret_key=supa_key,
        node_id=args.node_id,
        primary_json=p_json,
        secondary_json=s_json,
    )


if __name__ == "__main__":
    main()
