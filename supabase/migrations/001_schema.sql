-- Tech Nova Smart Drainage - Phase 1 Schema, Security, View, RPCs, Realtime, Storage & Seed
-- Hardware contract only: ESP32, Ultrasonic sensor, Flow pulse sensor, MG996R & SG90 servos, Camera/AI.
-- No pressure sensor tables, columns, or alerts.

BEGIN;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.readings (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id           text NOT NULL,
  ultrasonic_cm     numeric(8, 2) CHECK (ultrasonic_cm IS NULL OR ultrasonic_cm >= 0),
  flow_pulses       integer CHECK (flow_pulses IS NULL OR flow_pulses >= 0),
  flow_interval_ms  integer CHECK (flow_interval_ms IS NULL OR flow_interval_ms > 0),
  uptime_s          bigint NOT NULL DEFAULT 0 CHECK (uptime_s >= 0),
  wifi_rssi         integer,
  fw                text,
  source            text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.commands (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id       text NOT NULL,
  action        text NOT NULL CHECK (action IN ('push_cycle', 'bypass_open', 'bypass_close')),
  servo         text NOT NULL CHECK (servo IN ('MG996R', 'SG90')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'done', 'failed', 'expired')),
  result        text,
  requested_by  text NOT NULL DEFAULT 'operator',
  sent_at       timestamptz,
  completed_at  timestamptz,
  source        text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_detections (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id         text NOT NULL,
  label           text NOT NULL,
  confidence      double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  bbox            jsonb,
  blockage_score  double precision CHECK (blockage_score IS NULL OR (blockage_score >= 0 AND blockage_score <= 1)),
  snapshot_path   text,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  source          text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id     text NOT NULL,
  event_type  text NOT NULL,
  severity    text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  message     text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  source      text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id          text NOT NULL,
  alert_type       text NOT NULL,
  severity         text NOT NULL CHECK (severity IN ('warning', 'critical')),
  title            text NOT NULL,
  message          text NOT NULL,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'resolved')),
  acknowledged_by  text,
  acknowledged_at  timestamptz,
  resolved_by      text,
  resolved_at      timestamptz,
  metadata         jsonb NOT NULL DEFAULT '{}'::jsonb,
  source           text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.settings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id      text NOT NULL,
  key          text NOT NULL,
  value        text,
  description  text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settings_node_key_unique UNIQUE (node_id, key)
);

CREATE TABLE IF NOT EXISTS public.mechanical_operations (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id      text NOT NULL,
  command_id   uuid REFERENCES public.commands(id) ON DELETE SET NULL,
  action       text NOT NULL CHECK (action IN ('push_cycle', 'bypass_open', 'bypass_close')),
  servo        text NOT NULL CHECK (servo IN ('MG996R', 'SG90')),
  status       text NOT NULL CHECK (status IN ('done', 'failed', 'expired')),
  duration_ms  integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  result       text,
  source       text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chamber_history (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id        text NOT NULL,
  ultrasonic_cm  numeric(8, 2) CHECK (ultrasonic_cm IS NULL OR ultrasonic_cm >= 0),
  fill_pct       numeric(5, 2) CHECK (fill_pct IS NULL OR (fill_pct >= 0 AND fill_pct <= 100)),
  event_type     text NOT NULL,
  notes          text,
  source         text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.maintenance_records (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id       text NOT NULL,
  action        text NOT NULL,
  performed_by  text NOT NULL DEFAULT 'operator',
  notes         text,
  source        text NOT NULL DEFAULT 'hardware' CHECK (source IN ('hardware', 'simulated')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Private table storing SHA-256 hashes of ESP32 DEVICE_TOKEN values.
-- Never exposed via RLS or browser keys.
CREATE TABLE IF NOT EXISTS public.device_tokens (
  node_id       text PRIMARY KEY,
  token_hash    text NOT NULL,
  enabled       boolean NOT NULL DEFAULT true,
  description   text,
  last_seen_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Keep settings.updated_at fresh on updates
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_settings_touch_updated_at ON public.settings;
CREATE TRIGGER trg_settings_touch_updated_at
  BEFORE UPDATE ON public.settings
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================================
-- 2. INDEXES ON (node_id, created_at)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_readings_node_created
  ON public.readings (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_commands_node_created
  ON public.commands (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_commands_pending_fifo
  ON public.commands (node_id, created_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_ai_detections_node_created
  ON public.ai_detections (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_node_created
  ON public.events (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_alerts_node_created
  ON public.alerts (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_settings_node_created
  ON public.settings (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mechanical_operations_node_created
  ON public.mechanical_operations (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chamber_history_node_created
  ON public.chamber_history (node_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_maintenance_records_node_created
  ON public.maintenance_records (node_id, created_at DESC);

-- ============================================================================
-- 3. VIEW: readings_with_flow
-- Converts raw flow_pulses + flow_interval_ms into pulses_per_sec and flow_l_min
-- using settings.key = 'flow_pulses_per_litre'. Returns NULL for flow_l_min when unset.
-- ============================================================================

CREATE OR REPLACE VIEW public.readings_with_flow
WITH (security_invoker = true)
AS
SELECT
  r.id,
  r.node_id,
  r.ultrasonic_cm,
  r.flow_pulses,
  r.flow_interval_ms,
  r.uptime_s,
  r.wifi_rssi,
  r.fw,
  r.source,
  r.created_at,
  CASE
    WHEN r.flow_pulses IS NOT NULL
      AND r.flow_interval_ms IS NOT NULL
      AND r.flow_interval_ms > 0
    THEN round((r.flow_pulses::numeric / (r.flow_interval_ms::numeric / 1000.0)), 4)::double precision
    ELSE NULL
  END AS pulses_per_sec,
  CASE
    WHEN r.flow_pulses IS NOT NULL
      AND r.flow_interval_ms IS NOT NULL
      AND r.flow_interval_ms > 0
      AND NULLIF(btrim(s.value), '') ~ '^[0-9]+(\.[0-9]+)?$'
      AND NULLIF(btrim(s.value), '')::double precision > 0
    THEN round(
      (
        ((r.flow_pulses::double precision / (r.flow_interval_ms::double precision / 1000.0)) * 60.0)
        / NULLIF(btrim(s.value), '')::double precision
      )::numeric,
      4
    )::double precision
    ELSE NULL
  END AS flow_l_min
FROM public.readings r
LEFT JOIN public.settings s
  ON s.node_id = r.node_id
  AND s.key = 'flow_pulses_per_litre';

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- Browser/anon uses publishable key with SELECT-only policies.
-- Zero write policies for anon or authenticated anywhere.
-- device_tokens has RLS enabled and NO policies (completely inaccessible to anon/auth).
-- ============================================================================

ALTER TABLE public.readings              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commands              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_detections         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mechanical_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamber_history       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_records   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens         ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.device_tokens FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.readings              TO anon, authenticated;
GRANT SELECT ON public.commands              TO anon, authenticated;
GRANT SELECT ON public.ai_detections         TO anon, authenticated;
GRANT SELECT ON public.events                TO anon, authenticated;
GRANT SELECT ON public.alerts                TO anon, authenticated;
GRANT SELECT ON public.settings              TO anon, authenticated;
GRANT SELECT ON public.mechanical_operations TO anon, authenticated;
GRANT SELECT ON public.chamber_history       TO anon, authenticated;
GRANT SELECT ON public.maintenance_records   TO anon, authenticated;
GRANT SELECT ON public.readings_with_flow    TO anon, authenticated, service_role;

-- Drop & recreate SELECT policies idempotently
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'readings',
    'commands',
    'ai_detections',
    'events',
    'alerts',
    'settings',
    'mechanical_operations',
    'chamber_history',
    'maintenance_records'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "anon_select_%I" ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "anon_select_%I" ON public.%I FOR SELECT TO anon, authenticated USING (true)',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- 5. SECURITY-DEFINER DEVICE RPC FUNCTIONS
-- ESP32 calls these via Supabase RPC with DEVICE_TOKEN; no table write keys on device.
-- ============================================================================

CREATE OR REPLACE FUNCTION public._verify_device_token(
  p_node_id text,
  p_device_token text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_valid boolean := false;
BEGIN
  IF p_node_id IS NULL OR btrim(p_node_id) = '' OR p_device_token IS NULL OR p_device_token = '' THEN
    RAISE EXCEPTION 'Unauthorized device token' USING ERRCODE = '28000';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.device_tokens dt
    WHERE dt.node_id = p_node_id
      AND dt.enabled = true
      AND dt.token_hash = encode(sha256(convert_to(p_device_token, 'UTF8')), 'hex')
  )
  INTO v_valid;

  IF NOT v_valid THEN
    RAISE EXCEPTION 'Unauthorized device token' USING ERRCODE = '28000';
  END IF;

  UPDATE public.device_tokens
  SET last_seen_at = now()
  WHERE node_id = p_node_id;
END;
$$;

REVOKE ALL ON FUNCTION public._verify_device_token(text, text) FROM PUBLIC, anon, authenticated;

-- 5a. device_ingest_reading
CREATE OR REPLACE FUNCTION public.device_ingest_reading(
  p_node_id text,
  p_device_token text,
  p_ultrasonic_cm numeric DEFAULT NULL,
  p_flow_pulses integer DEFAULT NULL,
  p_flow_interval_ms integer DEFAULT NULL,
  p_uptime_s bigint DEFAULT 0,
  p_wifi_rssi integer DEFAULT NULL,
  p_fw text DEFAULT NULL,
  p_source text DEFAULT 'hardware'
)
RETURNS public.readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.readings;
BEGIN
  PERFORM public._verify_device_token(p_node_id, p_device_token);

  IF p_source NOT IN ('hardware', 'simulated') THEN
    RAISE EXCEPTION 'Invalid source: %', p_source USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.readings (
    node_id,
    ultrasonic_cm,
    flow_pulses,
    flow_interval_ms,
    uptime_s,
    wifi_rssi,
    fw,
    source
  )
  VALUES (
    p_node_id,
    p_ultrasonic_cm,
    p_flow_pulses,
    p_flow_interval_ms,
    COALESCE(p_uptime_s, 0),
    p_wifi_rssi,
    p_fw,
    p_source
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.device_ingest_reading(text, text, numeric, integer, integer, bigint, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_ingest_reading(text, text, numeric, integer, integer, bigint, integer, text, text) TO anon, authenticated, service_role;

-- 5b. device_next_command
-- Atomically returns the oldest pending command for p_node_id and marks it 'sent'.
CREATE OR REPLACE FUNCTION public.device_next_command(
  p_node_id text,
  p_device_token text
)
RETURNS SETOF public.commands
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public._verify_device_token(p_node_id, p_device_token);

  RETURN QUERY
  WITH next_cmd AS (
    SELECT c.id
    FROM public.commands c
    WHERE c.node_id = p_node_id
      AND c.status = 'pending'
    ORDER BY c.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.commands cmd
  SET status = 'sent',
      sent_at = now()
  FROM next_cmd
  WHERE cmd.id = next_cmd.id
  RETURNING cmd.*;
END;
$$;

REVOKE ALL ON FUNCTION public.device_next_command(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_next_command(text, text) TO anon, authenticated, service_role;

-- 5c. device_ack_command
-- Marks a command 'done' or 'failed', stores result, and logs mechanical_operations + events.
CREATE OR REPLACE FUNCTION public.device_ack_command(
  p_node_id text,
  p_device_token text,
  p_command_id uuid,
  p_status text,
  p_result text DEFAULT NULL,
  p_duration_ms integer DEFAULT NULL
)
RETURNS public.commands
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cmd public.commands;
BEGIN
  PERFORM public._verify_device_token(p_node_id, p_device_token);

  IF p_status NOT IN ('done', 'failed') THEN
    RAISE EXCEPTION 'Ack status must be done or failed, got: %', p_status USING ERRCODE = '22023';
  END IF;

  UPDATE public.commands
  SET status = p_status,
      result = p_result,
      completed_at = now()
  WHERE id = p_command_id
    AND node_id = p_node_id
    AND status IN ('pending', 'sent')
  RETURNING * INTO v_cmd;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending or sent command % not found for node %', p_command_id, p_node_id USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.mechanical_operations (
    node_id,
    command_id,
    action,
    servo,
    status,
    duration_ms,
    result,
    source
  )
  VALUES (
    v_cmd.node_id,
    v_cmd.id,
    v_cmd.action,
    v_cmd.servo,
    p_status,
    p_duration_ms,
    p_result,
    v_cmd.source
  );

  INSERT INTO public.events (
    node_id,
    event_type,
    severity,
    message,
    payload,
    source
  )
  VALUES (
    v_cmd.node_id,
    'command_ack',
    CASE WHEN p_status = 'done' THEN 'info' ELSE 'warning' END,
    format('Command %s (%s) %s: %s', v_cmd.action, v_cmd.servo, p_status, COALESCE(p_result, 'no details')),
    jsonb_build_object(
      'command_id', v_cmd.id,
      'action', v_cmd.action,
      'servo', v_cmd.servo,
      'status', p_status,
      'duration_ms', p_duration_ms
    ),
    v_cmd.source
  );

  RETURN v_cmd;
END;
$$;

REVOKE ALL ON FUNCTION public.device_ack_command(text, text, uuid, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_ack_command(text, text, uuid, text, text, integer) TO anon, authenticated, service_role;

-- ============================================================================
-- 6. REALTIME PUBLICATION
-- ============================================================================

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'readings',
    'ai_detections',
    'events',
    'alerts',
    'commands'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 7. PRIVATE STORAGE BUCKET: snapshots
-- ============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('snapshots', 'snapshots', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- ============================================================================
-- 8. SETTINGS SEED (NO INVENTED CALIBRATION OR HARDWARE ASSUMPTIONS)
-- ============================================================================

INSERT INTO public.settings (node_id, key, value, description, source)
VALUES
  ('node-01', 'flow_pulses_per_litre',         NULL, 'Flow sensor calibration factor (pulses per litre). Leave empty until bench-calibrated.', 'hardware'),
  ('node-01', 'chamber_empty_cm',              NULL, 'Ultrasonic distance (cm) when removable collection chamber is empty.', 'hardware'),
  ('node-01', 'chamber_full_cm',               NULL, 'Ultrasonic distance (cm) when removable collection chamber is full.', 'hardware'),
  ('node-01', 'chamber_nearly_full_pct',       NULL, 'Chamber fill percentage threshold for nearly-full warning alert.', 'hardware'),
  ('node-01', 'stale_timeout_s',               '15', 'Seconds without a new reading before telemetry is marked STALE / node OFFLINE.', 'hardware'),
  ('node-01', 'blockage_flow_drop_pct',        NULL, 'Flow drop percentage threshold used for blockage detection.', 'hardware'),
  ('node-01', 'blockage_min_ai_confidence',    NULL, 'Minimum AI detection confidence (0-1) required to corroborate blockage.', 'hardware'),
  ('node-01', 'blockage_persistence_window_s', NULL, 'Duration (seconds) blockage conditions must persist before raising alert.', 'hardware'),
  ('node-01', 'servo_debris_pusher',           NULL, 'Assigned servo model for debris pusher (MG996R or SG90). Must be configured explicitly.', 'hardware'),
  ('node-01', 'servo_bypass_gate',             NULL, 'Assigned servo model for bypass gate (MG996R or SG90). Must be configured explicitly.', 'hardware')
ON CONFLICT (node_id, key) DO NOTHING;

COMMIT;
