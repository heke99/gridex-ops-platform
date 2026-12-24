-- r4456: 14.2, G2-BRP-ANSVAR, F10, T18, T27, T28
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Enbart en pågående månadskörning för rätt bolag och månad. Pris, kvittens
-- och tillstånd för nya meddelanden påverkas inte av avstämningen.
CREATE FUNCTION public.gridex_reconcile_brp_days_v1(
  p_company_id uuid, p_run_id uuid, p_lock_token uuid, p_underlay_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  run public.billing_automation_runs;
  bill public.billing_underlays;
  receipt jsonb;
  d jsonb;
  missing integer := 0;
BEGIN
  PERFORM FROM public.automation_locks l
    JOIN public.billing_automation_runs r ON r.company_id=l.company_id AND r.lock_key=l.lock_key
    JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company_id AND r.id=p_run_id AND l.lock_token=p_lock_token
      AND l.lock_key='billing-monthly-prepare:'||r.company_id||':'||r.period_month
      AND l.expires_at>clock_timestamp() AND c.is_active AND c.status='active'
      AND c.billing_provider_environment='production'
    FOR SHARE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'brp_reconciliation_scope' USING ERRCODE='42501'; END IF;
  SELECT * INTO run FROM public.billing_automation_runs r
    WHERE r.company_id=p_company_id AND r.id=p_run_id AND r.lock_token=p_lock_token
      AND r.status='running' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'brp_reconciliation_scope' USING ERRCODE='42501'; END IF;

  SELECT u.* INTO bill FROM public.billing_underlays u
    JOIN public.metering_points m ON m.company_id=u.company_id AND m.id=u.metering_point_id
    WHERE u.company_id=p_company_id AND u.id=p_underlay_id AND NOT m.is_test_data
      AND u.underlay_year=run.billing_year AND u.underlay_month=run.billing_month
      AND u.energy_direction='consumption' AND u.settlement_type='invoice'
      AND u.source_system='normalized_metering_values' AND u.status IN ('validated','exported')
    FOR UPDATE OF m;
  IF NOT FOUND THEN RETURN NULL; END IF;
  receipt := gridex_brp_changes.reconcile_underlay_v1(p_company_id,p_underlay_id);
  IF receipt IS NULL THEN RAISE EXCEPTION 'brp_underlay_incomplete'; END IF;
  FOR d IN SELECT value FROM jsonb_array_elements(receipt->'days') WHERE value->>'registryGroundId' IS NULL LOOP
      missing := missing+1;
      -- Även två fakturaperioder kan dela samma marknadsdygn.
      INSERT INTO public.customer_operation_tasks AS t (
        company_id,customer_id,metering_point_id,task_type,title,description,metadata
      )
      SELECT p_company_id,bill.customer_id,bill.metering_point_id,'brp_daily_review',
        'Kontrollera balansansvarig för '||(d->>'day'),
        'Avstämningen för mätpunkten saknar bekräftad grund. Kontrollera nätområdet och registreringen för dygnet.',
        jsonb_build_object('marketDay',d->>'day','billingUnderlayId',bill.id)
      WHERE NOT EXISTS (
        SELECT FROM public.customer_operation_tasks old
        WHERE old.company_id=p_company_id AND old.metering_point_id=bill.metering_point_id
          AND old.task_type='brp_daily_review' AND old.metadata->>'marketDay'=d->>'day'
          AND old.status IN ('open','in_progress','blocked','action_required')
      );
    -- APERAK redovisas separat. Z09B:s undantag prövas fortsatt vid anmälan
    -- av brpChangeNoticeExemption, aldrig retroaktivt utifrån fakturadatum.
  END LOOP;
  IF NOT EXISTS (SELECT FROM public.automation_locks l WHERE l.company_id=p_company_id
     AND l.lock_key=run.lock_key AND l.lock_token=p_lock_token AND l.expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'brp_reconciliation_scope' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('underlayId',bill.id,'days',receipt->'days',
    'settledDays',jsonb_array_length(receipt->'days')-missing,'heldDays',missing);
END $$;

REVOKE ALL ON FUNCTION public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid) TO service_role;
COMMIT;
