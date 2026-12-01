-- Tech Nova Smart Drainage - Phase 7: Fast SQL Aggregation RPCs for History & Analytics
-- Uses SECURITY INVOKER so SELECT-only RLS policies are preserved.

BEGIN;

-- 1. Bucketed readings aggregation (avg / min / max flow & ultrasonic per time bucket)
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
  flow_l_min_avg double precision,
  flow_l_min_min double precision,
  flow_l_min_max double precision,
  pulses_per_sec_avg double precision,
  pulses_per_sec_min double precision,
  pulses_per_sec_max double precision,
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
    round(avg(r.flow_l_min)::numeric, 3)::double precision AS flow_l_min_avg,
    round(min(r.flow_l_min)::numeric, 3)::double precision AS flow_l_min_min,
    round(max(r.flow_l_min)::numeric, 3)::double precision AS flow_l_min_max,
    round(avg(r.pulses_per_sec)::numeric, 3)::double precision AS pulses_per_sec_avg,
    round(min(r.pulses_per_sec)::numeric, 3)::double precision AS pulses_per_sec_min,
    round(max(r.pulses_per_sec)::numeric, 3)::double precision AS pulses_per_sec_max,
    round(avg(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_avg,
    round(min(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_min,
    round(max(r.ultrasonic_cm)::numeric, 2)::double precision AS ultrasonic_cm_max,
    bool_or(r.source = 'simulated') AS has_simulated,
    CASE
      WHEN bool_or(r.source = 'hardware') AND bool_or(r.source = 'simulated') THEN 'mixed'
      WHEN bool_or(r.source = 'simulated') THEN 'simulated'
      ELSE 'hardware'
    END AS dominant_source
  FROM public.readings_with_flow r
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

-- 2. Bucketed AI waste accumulation aggregation (avg / min / max coverage % & object count)
CREATE OR REPLACE FUNCTION public.analytics_ai_buckets(
  p_node_id text,
  p_start timestamptz,
  p_end timestamptz,
  p_bucket_seconds integer DEFAULT 60,
  p_include_simulated boolean DEFAULT true
)
RETURNS TABLE (
  bucket_ts timestamptz,
  sample_count bigint,
  coverage_avg double precision,
  coverage_min double precision,
  coverage_max double precision,
  object_count_avg double precision,
  object_count_max integer,
  confidence_avg double precision,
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
  ),
  extracted AS (
    SELECT
      d.created_at,
      d.source,
      d.confidence,
      COALESCE(
        NULLIF(d.metadata->>'coverage_pct', '')::double precision,
        d.blockage_score * 100.0
      ) AS cov_pct,
      COALESCE(
        NULLIF(d.metadata->>'total_count', '')::integer,
        CASE WHEN jsonb_typeof(d.bbox) = 'array' THEN jsonb_array_length(d.bbox) ELSE 0 END
      ) AS obj_cnt
    FROM public.ai_detections d
    WHERE d.node_id = p_node_id
      AND d.created_at >= p_start
      AND d.created_at <= p_end
      AND (p_include_simulated OR d.source = 'hardware')
  )
  SELECT
    to_timestamp(
      floor(extract(epoch FROM e.created_at) / p.step_s) * p.step_s
    ) AS bucket_ts,
    count(*)::bigint AS sample_count,
    round(avg(e.cov_pct)::numeric, 2)::double precision AS coverage_avg,
    round(min(e.cov_pct)::numeric, 2)::double precision AS coverage_min,
    round(max(e.cov_pct)::numeric, 2)::double precision AS coverage_max,
    round(avg(e.obj_cnt)::numeric, 2)::double precision AS object_count_avg,
    max(e.obj_cnt)::integer AS object_count_max,
    round(avg(e.confidence)::numeric, 3)::double precision AS confidence_avg,
    bool_or(e.source = 'simulated') AS has_simulated,
    CASE
      WHEN bool_or(e.source = 'hardware') AND bool_or(e.source = 'simulated') THEN 'mixed'
      WHEN bool_or(e.source = 'simulated') THEN 'simulated'
      ELSE 'hardware'
    END AS dominant_source
  FROM extracted e
  CROSS JOIN params p
  GROUP BY 1
  ORDER BY 1 ASC;
$$;

REVOKE ALL ON FUNCTION public.analytics_ai_buckets(text, timestamptz, timestamptz, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.analytics_ai_buckets(text, timestamptz, timestamptz, integer, boolean) TO anon, authenticated, service_role;

COMMIT;
