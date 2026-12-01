# Waste Detection Model Training & Deployment Guide

This guide explains how to train, validate, and drop a custom Ultralytics YOLO model into `/services/ai/models/best.pt`.

---

## 1. Dropping in Your Trained Weights

1. Place your trained PyTorch weights file at:
   ```text
   services/ai/models/best.pt
   ```
2. `services/ai/main.py` checks `YOLO_MODEL_PATH` (default `models/best.pt`) every ~3 seconds:
   - **When `best.pt` is present**: loads the model, runs live inference, draws bounding boxes + ROI coverages, computes smoothed accumulation (`NORMAL` / `MODERATE` / `HIGH` / `OVERLOADING`), and writes throttled summaries (~2 s) to `ai_detections`.
   - **When `best.pt` is absent**: reports `AI MODEL NOT CONNECTED` and continues streaming the raw camera feed labelled `"No AI"`.
3. For quick pipeline testing before your custom model is trained, you can temporarily copy a stock Ultralytics model (e.g. `yolo11n.pt` or `yolov8n.pt`) to `services/ai/models/best.pt` to confirm bounding boxes, object counts, and DB writes work end-to-end.

---

## 2. Recommended Target Classes

Keep class names lowercase snake_case so dashboard labels and `ai_detections.metadata.counts` stay consistent across dataset revisions:

| Class Name | Examples in Drain Channel |
| --- | --- |
| `plastic_bottle` | PET bottles, jugs, containers |
| `plastic_bag` | Film bags, wrappers, polythene sheets (high clogging risk) |
| `organic_debris` | Leaves, twigs, branches, yard waste |
| `foam_cup_tray` | Polystyrene cups, food containers |
| `metal_can` | Aluminum beverage cans, tins |
| `cardboard_paper` | Wet cardboard, paper packaging |
| `sediment_sludge` | Dense silt/mud clumps obstructing mesh |

> Any class names baked into `best.pt` (`model.names`) are automatically read and persisted by `/services/ai/main.py` — no hardcoded class list needs editing.

---

## 3. Dataset & Camera Framing Notes

1. **Match the Physical Angle:** Capture training frames from the exact mounting angle and height facing the drain channel and primary/secondary stationary filters. Overhead/oblique lab bench images generalize poorly if the deployed angle differs.
2. **Include Wet & Low-Light Conditions:** Collect frames under dry drain conditions, running water glare/reflections, wet debris clinging to the mesh, and partial shadow. (Note: neither a flow sensor nor a pressure sensor is used.)
3. **Hard Negatives:** Include clean-water / empty-channel / stationary-filter frames with zero labels so the model does not falsely classify filter mesh bars or water ripples as debris.
4. **ROI Alignment:** After mounting the camera physically, open **Camera & AI → Configure ROI Zones** in the dashboard and draw the **Primary-Filter Zone** and **Secondary-Filter Zone** rectangles over a live snapshot. Coordinates are saved normalized (`0..1`) in `settings`, so keep camera resolution aspect ratio consistent.

---

## 4. Training Command (Ultralytics YOLO)

Example training command using YOLOv8n or YOLO11n (fast enough for laptop CPU / edge inference):

```bash
yolo detect train \
  data=drain_waste.yaml \
  model=yolo11n.pt \
  imgsz=640 \
  epochs=80 \
  batch=16 \
  name=drain_waste_v1
```

Copy `runs/detect/drain_waste_v1/weights/best.pt` to `services/ai/models/best.pt`.

---

## 5. Threshold Tuning (`settings` keys)

Accumulation level (`NORMAL` / `MODERATE` / `HIGH` / `OVERLOADING`) is smoothed across a rolling window (`ai_smoothing_window_frames`) and driven by these optional keys in `public.settings`:
- `ai_moderate_coverage_pct` / `ai_moderate_count`
- `ai_high_coverage_pct` / `ai_high_count`
- `ai_overloading_coverage_pct` / `ai_overloading_count`
- `ai_smoothing_window_frames`
