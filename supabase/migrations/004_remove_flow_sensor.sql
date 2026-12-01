-- Tech Nova Smart Drainage - Step 2: Remove Flow Sensor Schema, View, RPC Params & Seeds
-- Supersedes flow-sensor elements from 001_schema.sql, 002_phase5_decision_engine.sql, and 003_phase7_analytics.sql.
-- Historical migrations 001-003 are NOT edited.
--
-- ROLLBACK NOTE (WHAT CANNOT BE UNDONE):
--   1. Dropping columns `readings.flow_pulses` and `readings.flow_interval_ms` permanently destroys
--      any stored pulse counts and intervals; re-adding the columns later will create empty (NULL) values.
--   2. Deleting simulated flow `alerts`, `events`, and `settings` keys permanently removes those rows;
--      only a database backup / point-in-time restore can recover deleted rows.
--   3. Views/functions (`readings_with_flow`, `analytics_readings_buckets`, 9-arg `device_ingest_reading`)
--      can be recreated from 001/003, though `flow_pulses`/`flow_interval_ms` data cannot be recovered.

BEGIN;

-- ============================================================================
-- 1. SAFETY GUARD: ABORT IF ANY NON-SIMULATED (HARDWARE) FLOW ALERTS OR EVENTS EXIST
-- ============================================================================

DO $$
DECLARE
  v_hw_alerts bigint := 0;
  v_hw_events bigint := 0;
BEGIN
  SELECT count(*)
  INTO v_hw_alerts
  FROM public.alerts
  WHERE source <> 'simulated'
    AND alert_type IN (
      'sensor_flow_stale',
      'flow_drop',
      'potential_blockage',
      'blockage_suspected',
      'reduced_flow',
      'zero_flow',
      'flow_sensor_disconnected'
    );

  SELECT count(*)
  INTO v_hw_events
  FROM public.events
  WHERE source <> 'simulated'
    AND (
      event_type IN (
        'sensor_flow_stale',
        'flow_drop',
        'potential_blockage',
        'blockage_suspected',
        'reduced_flow',
        'zero_flow',
        'flow_sensor_disconnected'
      )
      OR (
        event_type IN ('alert_opened', 'alert_auto_resolved')
        AND (payload->>'alert_type') IN (
          'sensor_flow_stale',
          'flow_drop',
          'potential_blockage',
          'blockage_suspected',
          'reduced_flow',
          'zero_flow',
          'flow_sensor_disconnected'
        )
      )
      OR (
        event_type = 'decision_state_changed'
        AND (
          payload->>'blockage_state' IN ('FLOW_DROP', 'POTENTIAL_BLOCKAGE')
          OR payload->>'previous_state' IN ('FLOW_DROP', 'POTENTIAL_BLOCKAGE')
        )
      )
    );

  IF v_hw_alerts > 0 OR v_hw_events > 0 THEN
    RAISE EXCEPTION
      'Aborting migration 004_remove_flow_sensor: found % non-simulated alert row(s) and % non-simulated event row(s) referencing flow types. Review or archive them before re-running.',
      v_hw_alerts, v_hw_events;
  END IF;
END $$;

-- ============================================================================
-- 2. DELETE SIMULATED FLOW-RELATED ALERTS & EVENTS ONLY
-- Destructive: permanently deletes simulated rows matching flow alert/event types.
-- ============================================================================

DELETE FROM public.alerts
WHERE source = 'simulated'
  AND alert_type IN (
    'sensor_flow_stale',
    'flow_drop',
    'potential_blockage',
    'blockage_suspected',
    'reduced_flow',
    'zero_flow',
    'flow_sensor_disconnected'
  );

DELETE FROM public.events
WHERE source = 'simulated'
  AND (
    event_type IN (
      'sensor_flow_stale',
      'flow_drop',
      'potential_blockage',
      'blockage_suspected',
      'reduced_flow',
      'zero_flow',
      'flow_sensor_disconnected'
    )
    OR (
      event_type IN ('alert_opened', 'alert_auto_resolved')
      AND (payload->>'alert_type') IN (
        'sensor_flow_stale',
        'flow_drop',
        'potential_blockage',
        'blockage_suspected',
        'reduced_flow',
        'zero_flow',
        'flow_sensor_disconnected'
      )
    )
    OR (
      event_type = 'decision_state_changed'
      AND (
        payload->>'blockage_state' IN ('FLOW_DROP', 'POTENTIAL_BLOCKAGE')
        OR payload->>'previous_state' IN ('FLOW_DROP', 'POTENTIAL_BLOCKAGE')
      )
    )
  );

-- ============================================================================
-- 3. REPLACE DEPENDENT ANALYTICS RPC & DROP readings_with_flow VIEW
-- ============================================================================

-- Destructive: drops the old analytics_readings_buckets signature that returned
-- flow_l_min_* and pulses_per_sec_* from readings_with_flow.
DROP FUNCTION IF EXISTS public.analytics_readings_buckets(text, timestamptz, timestamptz, integer, boolean);

-- Destructive: drops the readings_with_flow view before dropping the underlying columns.
DROP VIEW IF EXISTS public.readings_with_flow;

-- ============================================================================
-- 4. DROP FLOW COLUMNS FROM public.readings
-- Destructive & irreversible: permanently deletes flow_pulses and flow_interval_ms data.
-- ============================================================================

ALTER TABLE public.readings
  DROP COLUMN IF EXISTS flow_pulses,
  DROP COLUMN IF EXISTS flow_interval_ms;

-- Plain readings view (replaces readings_with_flow without any flow columns)
CREATE OR REPLACE VIEW public.readings_view
WITH (security_invoker = true)
AS
SELECT
  r.id,
  r.node_id,
  r.ultrasonic_cm,
  r.uptime_s,
  r.wifi_rssi,
  r.fw,
  r.source,
  r.created_at
FROM public.readings r;

GRANT SELECT ON public.readings_view TO anon, authenticated, service_role;

-- Recreate analytics_readings_buckets without flow columns, reading from public.readings
CREATE OR REPLACE FUNCTION public.analytics_readings_buckets(
  p_node_id text,
  p_start timestamptz,
  p_end timestamptz,
  p_bucket_seconds integer DEFAULT 60,
  p_include_simulated boolean DEFAULT true
)
RETURNS TABLE (
  bucket_ts timestamptz,
  sample_count bigint,
  ultrasonic_cm_avg double precision,
  ultrasonic_cm_min double precision,
  ultrasonic_cm_max double precision,
  has_simulated boolean,
  dominant_source text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH params AS (
    SELECT GREATEST(10, COALESCE(p_bucket_seconds, 60))::double precision AS step_s
  )
  SELECT
    to_timestamp(
      floor(extract(epoch FROM r.created_at) / p.step_s) * p.step_s
    ) AS bucket_ts,
    count(*)::bigint AS sample_count,
    round(avg(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_avg,
    round(min(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_min,
    round(max(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_max,
    bool_or(r.source = 'simulated') AS has_simulated,
    CASE
      WHEN bool_or(r.source = 'hardware') AND bool_or(r.source = 'simulated') THEN 'mixed'
      WHEN bool_or(r.source = 'simulated') THEN 'simulated'
      ELSE 'hardware'
    END AS dominant_source
  FROM public.readings r
  CROSS JOIN params p
  WHERE r.node_id = p_node_id
    AND r.created_at >= p_start
    AND r.created_at <= p_end
    AND (p_include_simulated OR r.source = 'hardware')
  GROUP BY 1
  ORDER BY 1 ASC;
$$;

REVOKE ALL ON FUNCTION public.analytics_readings_buckets(text, timestamptz, timestamptz, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.analytics_readings_buckets(text, timestamptz, timestamptz, integer, boolean) TO anon, authenticated, service_role;

-- ============================================================================
-- 5. REDEFINE device_ingest_reading WITHOUT FLOW PARAMETERS
-- Plus an unambiguous legacy overload so older ESP32 clients sending p_flow_pulses
-- have those fields silently ignored instead of failing with PGRST202.
-- ============================================================================

-- Destructive: removes the original 9-parameter signature from 001_schema.sql.
DROP FUNCTION IF EXISTS public.device_ingest_reading(text, text, numeric, integer, integer, bigint, integer, text, text);

-- Canonical 7-parameter RPC without flow parameters
CREATE OR REPLACE FUNCTION public.device_ingest_reading(
  p_node_id text,
  p_device_token text,
  p_ultrasonic_cm numeric DEFAULT NULL,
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
    uptime_s,
    wifi_rssi,
    fw,
    source
  )
  VALUES (
    p_node_id,
    p_ultrasonic_cm,
    COALESCE(p_uptime_s, 0),
    p_wifi_rssi,
    p_fw,
    p_source
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.device_ingest_reading(text, text, numeric, bigint, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_ingest_reading(text, text, numeric, bigint, integer, text, text) TO anon, authenticated, service_role;

-- Legacy-client compatibility overload: matched ONLY when p_flow_pulses is passed
-- (no DEFAULT on p_flow_pulses prevents overload ambiguity with the 7-arg RPC).
-- Legacy flow parameters are intentionally ignored.
CREATE OR REPLACE FUNCTION public.device_ingest_reading(
  p_node_id text,
  p_device_token text,
  p_flow_pulses integer,
  p_flow_interval_ms integer DEFAULT NULL,
  p_ultrasonic_cm numeric DEFAULT NULL,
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
BEGIN
  RETURN public.device_ingest_reading(
    p_node_id => p_node_id,
    p_device_token => p_device_token,
    p_ultrasonic_cm => p_ultrasonic_cm,
    p_uptime_s => p_uptime_s,
    p_wifi_rssi => p_wifi_rssi,
    p_fw => p_fw,
    p_source => p_source
  );
END;
$$;

REVOKE ALL ON FUNCTION public.device_ingest_reading(text, text, integer, integer, numeric, bigint, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_ingest_reading(text, text, integer, integer, numeric, bigint, integer, text, text) TO anon, authenticated, service_role;

-- ============================================================================
-- 6. DELETE FLOW-ONLY SETTINGS KEYS
-- Destructive: permanently removes flow calibration and flow-threshold settings rows.
-- ============================================================================

DELETE FROM public.settings
WHERE key IN (
  'flow_pulses_per_litre',
  'flow_sensor_installed',
  'flow_active_min_l_min',
  'flow_active_min_pulses_per_sec',
  'active_flow_min_l_min',
  'active_flow_min_pulses_per_sec',
  'blockage_flow_drop_pct',
  'flow_recovery_margin_pct',
  'flow_baseline_window_size',
  'baseline_window_size'
);

COMMIT;
