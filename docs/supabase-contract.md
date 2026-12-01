# Supabase Data & Bridge Contract

- **Direct HTTPS + Postgres**: No MQTT broker, no Express server, no Docker.
- **Hardware scope**: Main ESP32 (ultrasonic + one pusher servo) + ESP32-CAM. **Flow sensor and pressure sensor are NOT used.**
- **Security**:
  - Browser (`apps/web`) uses `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` with **SELECT-only RLS** (zero anon/authenticated writes).
  - ESP32 boards **hold NO Supabase URLs or keys** and never call Supabase directly.
  - Only the laptop **Bridge service** (`services/ai`) and Next.js server-side Route Handlers hold `SUPABASE_SECRET_KEY`.
- **No Storage buckets**: Images are ephemeral on the bridge (never uploaded to Supabase Storage, never shown on the dashboard). Manually delete any legacy `snapshots` or `review` buckets in Supabase Dashboard -> Storage.

---

## Tables & Views (Migrations `001`–`006`)

### `public.readings` & `public.readings_view`
Flow columns (`flow_pulses`, `flow_interval_ms`) and `readings_with_flow` are removed by `004_remove_flow_sensor.sql`. `005_bridge_ephemeral_images.sql` adds:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` | Identity primary key |
| `node_id` | `text NOT NULL` | e.g. `node-01` |
| `ultrasonic_cm` | `numeric(8,2)` | Nullable (`>= 0`). Neutral ultrasonic distance (cm) |
| `reading_seq` | `bigint` | Per-boot RAM sequence counter |
| `boot_id` | `text` | Random startup ID (`esp_random()`) preventing seq collisions across reboots |
| `cycle_id` | `text` | Format `<boot_id>-<n>` when reading belongs to a cycle |
| `device_uptime_ms` | `bigint` | ESP32 `millis()` for catch-up `created_at` back-calculation |
| `uptime_s` | `bigint` | Device uptime seconds |
| `wifi_rssi` | `integer` | Nullable Wi-Fi RSSI (dBm) |
| `fw` | `text` | Firmware version |
| `source` | `text NOT NULL` | `'hardware' \| 'simulated'` |
| `created_at` | `timestamptz` | Back-calculated on catch-up (`now - uptime_diff`) |

Constraint: `UNIQUE (node_id, boot_id, reading_seq)`.

### `public.ai_detections`
`snapshot_path` is dropped in `005`. Stores metadata only:
- `cycle_id` (`text`), `frame_version` (`integer`), `image_purged_at` (`timestamptz`)
- `model_version` (`text NOT NULL DEFAULT 'none'`)
- `verdict` (`text`, `CHECK (verdict IS NULL OR verdict IN ('PUSH', 'SKIP'))` — `NULL` when no detector is loaded)
- `verdict_reason` (`text`, e.g. `'no-ai'` when `NullDetector` is active)
- `latency_ms` (`integer`), `label`, `confidence`, `bbox`, `blockage_score`, `metadata`, `source`, `created_at`

### `public.cycles`
Records every Main ESP32 cycle outcome (can exist **without** an `ai_detections` row if bridge/camera was offline):
- `node_id`, `cycle_id` (`UNIQUE (node_id, cycle_id)`), `boot_id`
- `outcome` (`'push' | 'skip' | 'fallback' | 'forced_after_skips'`)
- `skip_count`, `started_at`, `finished_at`, `source`, `created_at`, `updated_at`

### `public.alerts` & `public.events`
- Active alert types: `ai_model_not_connected`, `bridge_offline`, `esp32_offline`, `camera_offline`, `repeated_skips`, `purge_failure`, `chamber_nearly_full`, `chamber_full`, `repeated_pushes_without_clearing`, `stuck_waste`, `mechanical_failure`, `ultrasonic_sensor_stale`, `waste_detected`, `high_accumulation`, `confirmed_overloading`, `filter_inspection_required`.
- All flow-based alert/event types (`sensor_flow_stale`, `flow_drop`, `potential_blockage`, etc.) are removed.

### `public.settings`
Key/value config per `node_id` (plus runtime heartbeats `bridge_heartbeat` and `decision_engine_state`):
- `rearm_distance_cm` (seeded `'7'`), `detect_distance_cm` (seeded `'5'`)
- `chamber_empty_cm`, `chamber_full_cm`, `chamber_nearly_full_pct` (empty until configured)
- `retention_days`, `collect_mode`, `janitor_ttl_seconds` (safe code default `60`), `high_accumulation_consecutive_captures`, `stuck_waste_consecutive_readings`, `push_cycles_per_hour_limit`, `clear_hysteresis_captures`, `min_object_count`, `min_coverage_pct`, `min_confidence`
- `roi_primary_zone`, `roi_secondary_zone`

---

## RPCs

### `public.device_ingest_reading` (Updated in `004`, Legacy Overload Dropped in `006`)
- Canonical 7-argument signature (no flow parameters):
  `(p_node_id, p_device_token, p_ultrasonic_cm, p_uptime_s, p_wifi_rssi, p_fw, p_source)`
- `004` keeps a temporary 9-arg legacy overload ignoring `p_flow_pulses` / `p_flow_interval_ms`; `006` drops that overload once no legacy client sends flow fields.

### `public.analytics_readings_buckets` & `public.analytics_ai_buckets`
- `analytics_readings_buckets` (updated in `004`) aggregates `ultrasonic_cm_avg`, `ultrasonic_cm_min`, `ultrasonic_cm_max`, `sample_count`, and `dominant_source` from `public.readings` (no flow columns).
