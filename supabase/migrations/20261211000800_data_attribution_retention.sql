-- Steg 9: gallring av avvikelserapporten och bevakningen (ägarbeslut 2026-12-10,
-- dataskyddsnoteringen i PR #1377). Idempotent och bara framåt.
--
-- * data_attribution_anomalies: åtgärdade rader gallras 24 månader efter
--   resolved_at.
-- * metering_series_watch: mottagna rader gallras 13 månader efter received_at.
-- Rader med legal_hold gallras inte. Dry-run räknar bara. En skarp körning
-- kräver en automationsaktör och skriver en revisionsrad per tabell med antal och
-- gallringsgräns. Funktionen körs per bolag i det befintliga gdpr-gallringsjobbet
-- (app/api/cron/gdpr/portal-retention) med samma kill switch och dry-run.

CREATE OR REPLACE FUNCTION public.gridex_purge_data_attribution_records_v1(
  p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_anomaly_cutoff timestamptz := p_now - interval '24 months';
  v_watch_cutoff timestamptz := p_now - interval '13 months';
  v_anomalies integer;
  v_watch integer;
  v_held integer;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'data_attribution_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT (SELECT count(*) FROM public.data_attribution_anomalies a
           WHERE a.company_id = p_company_id AND a.legal_hold AND a.resolved_at < v_anomaly_cutoff)
       + (SELECT count(*) FROM public.metering_series_watch w
           WHERE w.company_id = p_company_id AND w.legal_hold AND w.status = 'mottagen' AND w.received_at < v_watch_cutoff)
    INTO v_held;

  IF p_dry_run THEN
    SELECT count(*) INTO v_anomalies FROM public.data_attribution_anomalies a
     WHERE a.company_id = p_company_id AND NOT a.legal_hold AND a.resolved_at < v_anomaly_cutoff;
    SELECT count(*) INTO v_watch FROM public.metering_series_watch w
     WHERE w.company_id = p_company_id AND NOT w.legal_hold AND w.status = 'mottagen' AND w.received_at < v_watch_cutoff;
    RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'dry_run', 'dueAnomalies', v_anomalies,
                              'dueWatch', v_watch, 'legalHold', v_held, 'deletedAnomalies', 0, 'deletedWatch', 0);
  END IF;

  DELETE FROM public.data_attribution_anomalies a
   WHERE a.company_id = p_company_id AND NOT a.legal_hold AND a.resolved_at < v_anomaly_cutoff;
  GET DIAGNOSTICS v_anomalies = ROW_COUNT;
  DELETE FROM public.metering_series_watch w
   WHERE w.company_id = p_company_id AND NOT w.legal_hold AND w.status = 'mottagen' AND w.received_at < v_watch_cutoff;
  GET DIAGNOSTICS v_watch = ROW_COUNT;

  IF v_anomalies > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'data_attribution_anomalies', p_company_id::text, 'data_attribution.anomalies_purged',
            jsonb_build_object('deleted', v_anomalies),
            jsonb_build_object('retention', '24_months_after_resolved_at', 'cutoff', v_anomaly_cutoff, 'decision', 'agarbeslut-2026-12-10'));
  END IF;
  IF v_watch > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'metering_series_watch', p_company_id::text, 'metering_series_watch.purged',
            jsonb_build_object('deleted', v_watch),
            jsonb_build_object('retention', '13_months_after_received_at', 'cutoff', v_watch_cutoff, 'decision', 'agarbeslut-2026-12-10'));
  END IF;
  RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'execute', 'dueAnomalies', v_anomalies, 'dueWatch', v_watch,
                            'legalHold', v_held, 'deletedAnomalies', v_anomalies, 'deletedWatch', v_watch);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_data_attribution_records_v1(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_data_attribution_records_v1(uuid, uuid, boolean, timestamptz) TO service_role;

-- Avvikelser utan härledbart bolag (company_id NULL) syns bara för
-- plattformen och gallras därför en gång per körning, inte per bolag, med samma
-- regel: 24 månader efter resolved_at, utom vid legal hold.
CREATE OR REPLACE FUNCTION public.gridex_purge_unattributed_anomalies_v1(
  p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_cutoff timestamptz := p_now - interval '24 months';
  v_due integer;
  v_held integer;
BEGIN
  IF p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'data_attribution_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_held FROM public.data_attribution_anomalies a
   WHERE a.company_id IS NULL AND a.legal_hold AND a.resolved_at < v_cutoff;
  IF p_dry_run THEN
    SELECT count(*) INTO v_due FROM public.data_attribution_anomalies a
     WHERE a.company_id IS NULL AND NOT a.legal_hold AND a.resolved_at < v_cutoff;
    RETURN jsonb_build_object('mode', 'dry_run', 'due', v_due, 'legalHold', v_held, 'deleted', 0);
  END IF;
  DELETE FROM public.data_attribution_anomalies a
   WHERE a.company_id IS NULL AND NOT a.legal_hold AND a.resolved_at < v_cutoff;
  GET DIAGNOSTICS v_due = ROW_COUNT;
  IF v_due > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (NULL, p_actor_user_id, 'data_attribution_anomalies', 'unattributed', 'data_attribution.unattributed_anomalies_purged',
            jsonb_build_object('deleted', v_due),
            jsonb_build_object('retention', '24_months_after_resolved_at', 'cutoff', v_cutoff, 'decision', 'agarbeslut-2026-12-10'));
  END IF;
  RETURN jsonb_build_object('mode', 'execute', 'due', v_due, 'legalHold', v_held, 'deleted', v_due);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_purge_unattributed_anomalies_v1(uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_unattributed_anomalies_v1(uuid, boolean, timestamptz) TO service_role;
