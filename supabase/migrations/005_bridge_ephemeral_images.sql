-- Tech Nova Smart Drainage - Migration 005: Local Bridge, Ephemeral Images & Cycles
-- Amends migration 005 IN PLACE (never run yet). Keeps migrations 001-004 untouched.
-- Write-only migration: review and execute manually in the Supabase SQL Editor AFTER 001-004.
--
-- NOTE ON STORAGE BUCKETS:
--   SQL migrations cannot safely delete Storage buckets when objects exist.
--   Manually empty and delete any `snapshots` or `review` buckets in Supabase Dashboard -> Storage.
--
-- ROLLBACK NOTE (WHAT CANNOT BE UNDONE):
--   Dropping `ai_detections.snapshot_path` permanently deletes any stored snapshot object paths.
--   Only a database backup can restore prior paths.

BEGIN;

-- ============================================================================
-- 1. READINGS: SEQUENCE, BOOT ID, CYCLE ID & DEVICE UPTIME
-- ESP32 sequence counters live in RAM and restart at 1 after reboot, so boot_id
-- (random per startup via esp_random()) prevents collisions across reboots.
-- ============================================================================

ALTER TABLE public.readings
  ADD COLUMN IF NOT EXISTS reading_seq bigint,
  ADD COLUMN IF NOT EXISTS boot_id text,
  ADD COLUMN IF NOT EXISTS cycle_id text,
  ADD COLUMN IF NOT EXISTS device_uptime_ms bigint;

ALTER TABLE public.readings
  DROP CONSTRAINT IF EXISTS uq_readings_node_reading_seq;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_readings_node_boot_seq'
      AND conrelid = 'public.readings'::regclass
  ) THEN
    ALTER TABLE public.readings
      ADD CONSTRAINT uq_readings_node_boot_seq UNIQUE (node_id, boot_id, reading_seq);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_readings_node_cycle
  ON public.readings (node_id, cycle_id)
  WHERE cycle_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_readings_node_boot_seq
  ON public.readings (node_id, boot_id, reading_seq DESC)
  WHERE reading_seq IS NOT NULL;

-- Refresh plain readings_view (created in 004) to expose bridge sequence/cycle columns
CREATE OR REPLACE VIEW public.readings_view
WITH (security_invoker = true)
AS
SELECT
  r.id,
  r.node_id,
  r.ultrasonic_cm,
  r.reading_seq,
  r.boot_id,
  r.cycle_id,
  r.device_uptime_ms,
  r.uptime_s,
  r.wifi_rssi,
  r.fw,
  r.source,
  r.created_at
FROM public.readings r;

GRANT SELECT ON public.readings_view TO anon, authenticated, service_role;

-- ============================================================================
-- 2. AI_DETECTIONS: DROP snapshot_path, ADD EPHEMERAL IMAGE & VERDICT FIELDS
-- Images are transient (in-memory / local dataset/raw only) and never stored in Supabase.
-- `verdict` is the AI detector's answer ('PUSH' | 'SKIP') and is NULL when no model is loaded.
-- ============================================================================

-- Destructive: permanently removes any stored image path/URL column.
ALTER TABLE public.ai_detections
  DROP COLUMN IF EXISTS snapshot_path;

ALTER TABLE public.ai_detections
  ADD COLUMN IF NOT EXISTS cycle_id text,
  ADD COLUMN IF NOT EXISTS frame_version integer,
  ADD COLUMN IF NOT EXISTS image_purged_at timestamptz,
  ADD COLUMN IF NOT EXISTS model_version text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS verdict text,
  ADD COLUMN IF NOT EXISTS verdict_reason text,
  ADD COLUMN IF NOT EXISTS latency_ms integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ai_detections_verdict_check'
      AND conrelid = 'public.ai_detections'::regclass
  ) THEN
    ALTER TABLE public.ai_detections
      ADD CONSTRAINT ai_detections_verdict_check
      CHECK (verdict IS NULL OR verdict IN ('PUSH', 'SKIP'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ai_detections_latency_ms_check'
      AND conrelid = 'public.ai_detections'::regclass
  ) THEN
    ALTER TABLE public.ai_detections
      ADD CONSTRAINT ai_detections_latency_ms_check
      CHECK (latency_ms IS NULL OR latency_ms >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_detections_node_cycle
  ON public.ai_detections (node_id, cycle_id)
  WHERE cycle_id IS NOT NULL;

-- ============================================================================
-- 3. CYCLES TABLE: MAIN ESP32 CYCLE OUTCOMES (CAN EXIST WITHOUT AN AI ROW)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cycles (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id      text NOT NULL,
  cycle_id     text NOT NULL,
  boot_id      text,
  outcome      text NOT NULL CHECK (outcome IN ('push', 'skip', 'fallback', 'forced_after_skips')),
  skip_count   integer NOT NULL DEFAULT 0 CHECK (skip_count >= 0),
  started_at   timestamptz,
  finished_at  timestamptz,
  source       text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cycles_node_cycle_id UNIQUE (node_id, cycle_id)
);

CREATE INDEX IF NOT EXISTS idx_cycles_node_created
  ON public.cycles (node_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_cycles_touch_updated_at ON public.cycles;
CREATE TRIGGER trg_cycles_touch_updated_at
  BEFORE UPDATE ON public.cycles
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.cycles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.cycles TO anon, authenticated;

DROP POLICY IF EXISTS "anon_select_cycles" ON public.cycles;
CREATE POLICY "anon_select_cycles"
  ON public.cycles
  FOR SELECT
  TO anon, authenticated
  USING (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'cycles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cycles;
  END IF;
END $$;

-- ============================================================================
-- 4. SETTINGS SEED: BRIDGE, EPHEMERAL PURGE & DECISION ENGINE THRESHOLDS
-- Existing operator values are preserved via ON CONFLICT DO NOTHING.
-- ============================================================================

INSERT INTO public.settings (node_id, key, value, description, source)
VALUES
  ('node-01', 'rearm_distance_cm',                      '7',  'Ultrasonic distance (cm) threshold to detect/re-arm and evaluate stuck waste.', 'hardware'),
  ('node-01', 'detect_distance_cm',                     '5',  'Ultrasonic distance (cm) threshold that initiates a camera capture cycle.', 'hardware'),
  ('node-01', 'retention_days',                         NULL, 'Retention window (days) for operational history/exports. Empty = keep everything.', 'hardware'),
  ('node-01', 'collect_mode',                           NULL, 'Local raw-frame collection override (ON/OFF). Safe code default OFF; switch OFF for deployment.', 'hardware'),
  ('node-01', 'janitor_ttl_seconds',                    NULL, 'Max age (seconds) before bridge janitor purges leftover temp frames (safe default 60 in code).', 'hardware'),
  ('node-01', 'high_accumulation_consecutive_captures', NULL, 'Consecutive HIGH/OVERLOADING captures required for HIGH_ACCUMULATION.', 'hardware'),
  ('node-01', 'stuck_waste_consecutive_readings',       NULL, 'Consecutive readings <= rearm_distance_cm after push/fallback to trigger CONFIRMED_OVERLOADING (STUCK_WASTE).', 'hardware'),
  ('node-01', 'push_cycles_per_hour_limit',             NULL, 'Max push/fallback cycles per hour before repeated-push CONFIRMED_OVERLOADING alert fires.', 'hardware'),
  ('node-01', 'clear_hysteresis_captures',              NULL, 'Consecutive clean captures/readings required to clear CONFIRMED_OVERLOADING (hysteresis).', 'hardware'),
  ('node-01', 'min_object_count',                       NULL, 'Minimum detected object count for AI PUSH verdict. Empty until configured or set in model.yaml.', 'hardware'),
  ('node-01', 'min_coverage_pct',                       NULL, 'Minimum waste coverage % for AI PUSH verdict. Empty until configured or set in model.yaml.', 'hardware'),
  ('node-01', 'min_confidence',                         NULL, 'Minimum YOLO confidence (0-1) for waste detections. Empty until configured or set in model.yaml.', 'hardware')
ON CONFLICT (node_id, key) DO NOTHING;

COMMIT;
