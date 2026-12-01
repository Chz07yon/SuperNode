# Tech Nova Smart Drainage — Supabase Data & RPC Contract

This document is the **single contract** between the ESP32 hardware firmware, the Python AI waste-detection service, and the Next.js dashboard.

---

## 1. Architecture & Security Rules

- **Direct HTTPS + Postgres**: No MQTT broker, no Express server, no Docker.
- **ESP32**: Never holds a Supabase `secret` / `service_role` key. It calls `SECURITY DEFINER` RPC functions via HTTPS (`POST /rest/v1/rpc/<fn>`) using the Supabase `publishable` (`anon`) key in the `apikey` header **plus** `p_device_token` in the JSON body.
- **Browser (Dashboard)**: Uses `SUPABASE_PUBLISHABLE_KEY` with **SELECT-only** RLS policies and Supabase Realtime. Zero client-side inserts/updates/deletes.
- **Next.js Route Handlers & Python AI Service**: Use `SUPABASE_SECRET_KEY` server-side only (never prefixed with `NEXT_PUBLIC_`).
- **Private table (`device_tokens`)**: Stores `SHA-256` hashes of device tokens. RLS enabled with zero policies; inaccessible to `anon` and `authenticated`.
- **No pressure sensors**: There is no pressure sensor on the prototype. Never add pressure columns, readings, or alerts.
- **Stationary filters**: Primary and secondary filters have no sensors of their own.

---

## 2. Tables & Columns

Every public table includes:
- `created_at` (`timestamptz NOT NULL DEFAULT now()`)
- `source` (`text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated'))`)
- Index on `(node_id, created_at DESC)`

### `public.readings`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` (identity PK) | Monotonic row ID |
| `node_id` | `text NOT NULL` | e.g. `node-01` |
| `ultrasonic_cm` | `numeric(8,2)` | Nullable (`>= 0`). Distance from ultrasonic sensor to waste in removable collection chamber |
| `flow_pulses` | `integer` | Nullable (`>= 0`). Raw flow-sensor pulse count during `flow_interval_ms` |
| `flow_interval_ms` | `integer` | Nullable (`> 0`). Measurement window in milliseconds |
| `uptime_s` | `bigint NOT NULL DEFAULT 0` | ESP32 uptime in seconds |
| `wifi_rssi` | `integer` | Wi-Fi signal strength in dBm |
| `fw` | `text` | Firmware version string |
| `source` | `text NOT NULL` | `'hardware'` \| `'simulated'` |
| `created_at` | `timestamptz NOT NULL` | Server ingestion timestamp |

### View: `public.readings_with_flow` (`security_invoker = true`)
Returns all columns from `readings` plus:
- `pulses_per_sec` (`double precision`): `flow_pulses / (flow_interval_ms / 1000.0)` when both are non-null and `flow_interval_ms > 0`, else `NULL`.
- `flow_l_min` (`double precision`): `(pulses_per_sec * 60.0) / flow_pulses_per_litre` from `settings`, or **`NULL` if `flow_pulses_per_litre` is empty/unset** (dashboard displays `Uncalibrated` + `pulses/sec`).

### `public.commands`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` (PK) | Command UUID |
| `node_id` | `text NOT NULL` | Target ESP32 node |
| `action` | `text NOT NULL` | `'push_cycle'` \| `'bypass_open'` \| `'bypass_close'` |
| `servo` | `text NOT NULL` | `'MG996R'` \| `'SG90'` (resolved from `settings`, never assumed) |
| `status` | `text NOT NULL` | `'pending'` \| `'sent'` \| `'done'` \| `'failed'` \| `'expired'` |
| `result` | `text` | Outcome message returned by device |
| `requested_by` | `text NOT NULL` | Operator / service identifier |
| `sent_at` | `timestamptz` | Set when `device_next_command` hands command to ESP32 |
| `completed_at` | `timestamptz` | Set when `device_ack_command` finalizes command |
| `source` | `text NOT NULL` | `'hardware'` \| `'simulated'` |
| `created_at` | `timestamptz NOT NULL` | Creation timestamp |

### `public.ai_detections`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` (identity PK) | Row ID |
| `node_id` | `text NOT NULL` | Node ID |
| `label` | `text NOT NULL` | Detected object/waste class |
| `confidence` | `double precision NOT NULL` | `0.0` to `1.0` |
| `bbox` | `jsonb` | Bounding box payload |
| `blockage_score` | `double precision` | Optional `0.0` to `1.0` score |
| `snapshot_path` | `text` | Object path in private `snapshots` Storage bucket |
| `metadata` | `jsonb NOT NULL` | Extra inference metadata |
| `source` | `text NOT NULL` | `'hardware'` \| `'simulated'` |
| `created_at` | `timestamptz NOT NULL` | Timestamp |

### `public.events`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `bigint` (identity PK) | Row ID |
| `node_id` | `text NOT NULL` | Node ID |
| `event_type` | `text NOT NULL` | Event identifier (e.g. `command_ack`, `blockage_detected`) |
| `severity` | `text NOT NULL` | `'info'` \| `'warning'` \| `'critical'` |
| `message` | `text NOT NULL` | Human-readable summary |
| `payload` | `jsonb NOT NULL` | Structured metadata |
| `source` | `text NOT NULL` | `'hardware'` \| `'simulated'` |
| `created_at` | `timestamptz NOT NULL` | Timestamp |

### `public.alerts`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` (PK) | Alert UUID |
| `node_id` | `text NOT NULL` | Node ID |
| `alert_type` | `text NOT NULL` | e.g. `chamber_nearly_full`, `chamber_full`, `flow_drop`, `blockage_suspected`, `sensor_dropout`, `device_offline` |
| `severity` | `text NOT NULL` | `'info'` \| `'warning'` \| `'critical'` |
| `title` | `text NOT NULL` | Short alert title |
| `message` | `text NOT NULL` | Detailed description |
| `status` | `text NOT NULL` | `'active'` \| `'acknowledged'` \| `'resolved'` |
| `acknowledged_by` / `acknowledged_at` | `text` / `timestamptz` | Operator acknowledgement |
| `resolved_by` / `resolved_at` | `text` / `timestamptz` | Resolution details |
| `metadata` | `jsonb NOT NULL` | Structured context |
| `source` | `text NOT NULL` | `'hardware'` \| `'simulated'` |
| `created_at` | `timestamptz NOT NULL` | Timestamp |

### `public.settings`
Key-value configuration per `node_id` (`UNIQUE (node_id, key)`). Seeded keys for `node-01` start empty (`NULL`) except `stale_timeout_s = '15'`:
- `flow_pulses_per_litre`
- `chamber_empty_cm`
- `chamber_full_cm`
- `chamber_nearly_full_pct`
- `stale_timeout_s` (`'15'`)
- `blockage_flow_drop_pct`
- `blockage_min_ai_confidence`
- `blockage_persistence_window_s`
- `servo_debris_pusher` (`'MG996R'` or `'SG90'`)
- `servo_bypass_gate` (`'MG996R'` or `'SG90'`)

### `public.mechanical_operations`
Audit log of completed/failed/expired mechanical runs (`id`, `node_id`, `command_id`, `action`, `servo`, `status`, `duration_ms`, `result`, `source`, `created_at`). Automatically populated by `device_ack_command`.

### `public.chamber_history`
Historical chamber level & cleaning snapshots (`id`, `node_id`, `ultrasonic_cm`, `fill_pct`, `event_type`, `notes`, `source`, `created_at`).

### `public.maintenance_records`
Operator maintenance logs (`id`, `node_id`, `action`, `performed_by`, `notes`, `source`, `created_at`).

---

## 3. ESP32 RPC Functions (`SECURITY DEFINER`)

All device RPC endpoints sit at:
`POST https://<project-ref>.supabase.co/rest/v1/rpc/<function_name>`

Required HTTP headers:
```http
apikey: <SUPABASE_PUBLISHABLE_KEY>
Authorization: Bearer <SUPABASE_PUBLISHABLE_KEY>
Content-Type: application/json
```

All 3 RPCs verify `p_device_token` against the SHA-256 hash stored in `public.device_tokens` for `p_node_id`. Invalid or disabled tokens raise SQLSTATE `28000` (`Unauthorized device token`).

### 3.1 `device_ingest_reading`
**Signature:**
```sql
public.device_ingest_reading(
  p_node_id text,
  p_device_token text,
  p_ultrasonic_cm numeric DEFAULT NULL,
  p_flow_pulses integer DEFAULT NULL,
  p_flow_interval_ms integer DEFAULT NULL,
  p_uptime_s bigint DEFAULT 0,
  p_wifi_rssi integer DEFAULT NULL,
  p_fw text DEFAULT NULL,
  p_source text DEFAULT 'hardware'
) RETURNS public.readings
```

**Example `curl`:**
```bash
curl -X POST "$SUPABASE_URL/rest/v1/rpc/device_ingest_reading" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_PUBLISHABLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "p_node_id": "node-01",
    "p_device_token": "YOUR_DEVICE_TOKEN",
    "p_ultrasonic_cm": 22.4,
    "p_flow_pulses": 48,
    "p_flow_interval_ms": 2000,
    "p_uptime_s": 360,
    "p_wifi_rssi": -59,
    "p_fw": "esp32-1.0.0",
    "p_source": "hardware"
  }'
```

### 3.2 `device_next_command`
Atomically fetches the oldest `'pending'` command for `p_node_id`, sets `status = 'sent'` and `sent_at = now()`, and returns an array of 0 or 1 `commands` rows.

**Signature:**
```sql
public.device_next_command(
  p_node_id text,
  p_device_token text
) RETURNS SETOF public.commands
```

**Example `curl`:**
```bash
curl -X POST "$SUPABASE_URL/rest/v1/rpc/device_next_command" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_PUBLISHABLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "p_node_id": "node-01",
    "p_device_token": "YOUR_DEVICE_TOKEN"
  }'
```

**Example response (no command queued):** `[]`  
**Example response (command queued):**
```json
[
  {
    "id": "b7c4a12e-3b94-41d2-8b93-1c4f9b0a1234",
    "node_id": "node-01",
    "action": "push_cycle",
    "servo": "MG996R",
    "status": "sent",
    "result": null,
    "requested_by": "operator",
    "sent_at": "2026-12-01T11:00:00.000Z",
    "completed_at": null,
    "source": "hardware",
    "created_at": "2026-12-01T10:59:55.000Z"
  }
]
```

### 3.3 `device_ack_command`
Marks a `'pending'` or `'sent'` command as `'done'` or `'failed'`, stores `p_result`, logs a `mechanical_operations` entry, and emits a `command_ack` event.

**Signature:**
```sql
public.device_ack_command(
  p_node_id text,
  p_device_token text,
  p_command_id uuid,
  p_status text,
  p_result text DEFAULT NULL,
  p_duration_ms integer DEFAULT NULL
) RETURNS public.commands
```

**Example `curl`:**
```bash
curl -X POST "$SUPABASE_URL/rest/v1/rpc/device_ack_command" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_PUBLISHABLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "p_node_id": "node-01",
    "p_device_token": "YOUR_DEVICE_TOKEN",
    "p_command_id": "b7c4a12e-3b94-41d2-8b93-1c4f9b0a1234",
    "p_status": "done",
    "p_result": "MG996R completed push_cycle",
    "p_duration_ms": 1150
  }'
```

---

## 4. Registering an ESP32 `DEVICE_TOKEN`

Using SQL Editor (or `npm run register-token` with `.env` populated):
```sql
INSERT INTO public.device_tokens (node_id, token_hash, description)
VALUES (
  'node-01',
  encode(sha256(convert_to('YOUR_DEVICE_TOKEN', 'UTF8')), 'hex'),
  'ESP32 drainage controller node-01'
)
ON CONFLICT (node_id) DO UPDATE
SET token_hash = EXCLUDED.token_hash,
    enabled = true;
```

---

## 5. Realtime & Storage

- **Realtime publication (`supabase_realtime`)** includes: `readings`, `ai_detections`, `events`, `alerts`, `commands`, `settings`.
- **Storage bucket**: `snapshots` (`public = false`). Python AI uploads with `SUPABASE_SECRET_KEY`; the dashboard serves signed URLs via Next.js Route Handlers.

---

## 6. Analytics Aggregation RPCs (`SECURITY INVOKER`)

- `public.analytics_readings_buckets(p_node_id, p_start, p_end, p_bucket_seconds, p_include_simulated)` — returns bucketed avg/min/max `flow_l_min`, `pulses_per_sec`, `ultrasonic_cm`, and `dominant_source`.
- `public.analytics_ai_buckets(p_node_id, p_start, p_end, p_bucket_seconds, p_include_simulated)` — returns bucketed avg/min/max AI `coverage_pct`, `object_count`, `confidence`, and `dominant_source`.

