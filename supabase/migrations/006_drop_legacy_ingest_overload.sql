-- Tech Nova Smart Drainage - Migration 006: Drop Legacy device_ingest_reading Overload
-- Apply LAST, only after all older ESP32/simulator clients have stopped sending flow fields.
-- Write-only migration: review and execute manually in the Supabase SQL Editor AFTER 001-005.
--
-- ROLLBACK NOTE:
--   If an older client still sends p_flow_pulses / p_flow_interval_ms after running this,
--   PostgREST will return PGRST202 until the compatibility overload in 004 is recreated.

BEGIN;

DROP FUNCTION IF EXISTS public.device_ingest_reading(
  text,
  text,
  integer,
  integer,
  numeric,
  bigint,
  integer,
  text,
  text
);

COMMIT;
