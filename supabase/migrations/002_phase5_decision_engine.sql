-- Tech Nova Smart Drainage - Phase 5: Decision Engine & Central Alerts Migration
-- Adds 'info' alert severity, updated_at tracking on alerts, and Realtime on settings.

BEGIN;

-- 1. Allow 'info' severity on alerts alongside 'warning' and 'critical'
ALTER TABLE public.alerts
  DROP CONSTRAINT IF EXISTS alerts_severity_check;

ALTER TABLE public.alerts
  ADD CONSTRAINT alerts_severity_check
  CHECK (severity IN ('info', 'warning', 'critical'));

-- 2. Track updated_at on alerts for deduplicated auto-updates
ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_alerts_touch_updated_at ON public.alerts;
CREATE TRIGGER trg_alerts_touch_updated_at
  BEFORE UPDATE ON public.alerts
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- 3. Enable Realtime on settings so decision engine state & heartbeat stream live to dashboard
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.settings;
  END IF;
END $$;

-- 4. Seed optional Phase 5 decision engine settings keys (empty = engine defaults used only for non-calibration logic)
INSERT INTO public.settings (node_id, key, value, description, source)
VALUES
  ('node-01', 'flow_active_min_l_min',          NULL, 'Minimum flow (L/min) considered active for rolling baseline (when calibrated).', 'hardware'),
  ('node-01', 'flow_active_min_pulses_per_sec',  NULL, 'Minimum pulse rate (pulses/sec) considered active for rolling baseline.', 'hardware'),
  ('node-01', 'blockage_clear_windows',          NULL, 'Consecutive healthy windows required to clear CONFIRMED_OVERLOADING (hysteresis).', 'hardware')
ON CONFLICT (node_id, key) DO NOTHING;

COMMIT;
