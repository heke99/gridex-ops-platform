-- r4456: 14.2b, G2-BRP-ANSVAR, F10, T18, T27, T28
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Områdesärenden visar bara område, tidsintervall och antal. Vilka mätpunkter
-- som återstår lagras separat. Ett dygn kan tillhöra två fakturaunderlag.
CREATE TABLE gridex_brp_changes.review_periods (
  company_id uuid NOT NULL,
  grid_area text NOT NULL,
  area_issue boolean NOT NULL,
  point_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  days datemultirange NOT NULL CHECK (NOT isempty(days)),
  PRIMARY KEY (company_id,grid_area,area_issue,point_id,customer_id)
);
ALTER TABLE gridex_brp_changes.review_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_brp_changes.review_periods FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_brp_changes.review_periods FROM PUBLIC,anon,authenticated,service_role;

-- Bevara den tidigare kontrollen i sin helhet. Bara ett avgränsat
-- områdesärende får sakna kund, anläggning och mätpunkt.
DO $guard$
DECLARE prior text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
   WHERE conrelid='public.customer_operation_tasks'::regclass
     AND conname='customer_operation_tasks_customer_id_state_check';
  ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check;
  EXECUTE format($check$ALTER TABLE public.customer_operation_tasks ADD CONSTRAINT customer_operation_tasks_customer_id_state_check
    CHECK ((%s) OR (company_id IS NOT NULL AND customer_id IS NULL AND metering_point_id IS NULL AND site_id IS NULL
      AND task_type='brp_daily_review' AND metadata->>'source'='gridex_reconcile_brp_days_v1'
      AND nullif(btrim(metadata->>'gridArea'),'') IS NOT NULL
      AND jsonb_typeof(metadata->'pointCount')='number' AND metadata->>'pointCount' ~ '^[1-9][0-9]*$'
      AND metadata->>'marketDayFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND metadata->>'marketDayTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND metadata->>'marketDayFrom'<=metadata->>'marketDayTo'
      AND metadata->>'marketDay'=metadata->>'marketDayFrom') IS TRUE) NOT VALID$check$, prior);
  ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;
END $guard$;
CREATE INDEX brp_open_review_by_scope ON public.customer_operation_tasks
  (company_id,(metadata->>'gridArea'),metering_point_id,customer_id)
  WHERE task_type='brp_daily_review' AND status IN ('open','in_progress','blocked','action_required');

-- Enbart en pågående månadskörning för rätt bolag och månad. Pris, kvittens
-- och tillstånd för nya meddelanden påverkas inte av avstämningen.
CREATE OR REPLACE FUNCTION public.gridex_reconcile_brp_days_v1(
  p_company_id uuid, p_run_id uuid, p_lock_token uuid, p_underlay_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  run public.billing_automation_runs;
  bill public.billing_underlays;
  receipt jsonb;
  missing integer;
  area text;
  network text;
  checked datemultirange;
  area_gaps datemultirange;
  point_gaps datemultirange;
  is_area boolean;
  remaining datemultirange;
  scope_point uuid;
  scope_customer uuid;
  part record;
  kept uuid[];
  chosen uuid;
  merged uuid;
  old_task public.customer_operation_tasks;
  heading text;
  details text;
  info jsonb;
  producer constant text := 'gridex_reconcile_brp_days_v1';
  reviewed boolean[] := '{}';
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
  SELECT m.grid_area_code,m.grid_owner_ediel_id INTO STRICT area,network
    FROM public.metering_points m WHERE m.company_id=p_company_id AND m.id=bill.metering_point_id;
  -- Två samtidiga månadskörningar kan läsa samma område i olika ordning.
  PERFORM pg_advisory_xact_lock(hashtextextended('brp_daily_review:'||p_company_id||':'||area,0));
  receipt := gridex_brp_changes.reconcile_underlay_v1(p_company_id,p_underlay_id);
  IF receipt IS NULL THEN RAISE EXCEPTION 'brp_underlay_incomplete'; END IF;

  -- Avstämningens svar ändras inte. Vid ett saknat dygn skiljer vi bara
  -- brist i hela områdets register från fel nätägare på den enskilda punkten.
  WITH days AS MATERIALIZED (
    SELECT (v->>'day')::date AS d, v->>'registryGroundId' IS NULL AS absent
    FROM jsonb_array_elements(receipt->'days') v
  ), gaps AS (
    SELECT d,d::timestamp AT TIME ZONE 'Etc/GMT-1' AS starts_at FROM days WHERE absent
  ), classified AS MATERIALIZED (
    SELECT daterange(d,d,'[]') AS span,
      (g.id IS NOT NULL AND g.dso_ediel_id IS DISTINCT FROM network
       AND (g.valid_to IS NULL OR g.valid_to>=starts_at+interval '24 hours')
       AND g.id=(gridex_brp_changes.registered_ground_v1(p_company_id,'production',area,'consumption',
              starts_at+interval '24 hours'-interval '1 microsecond')).id
       AND gridex_production_settings.delivery_registry_basis_v1(p_company_id,'production',
              g.dso_ediel_id,area,g.brp_ediel_id,starts_at,g.id) IS NOT NULL) IS TRUE AS point_error
    FROM gaps LEFT JOIN LATERAL
      gridex_brp_changes.registered_ground_v1(p_company_id,'production',area,'consumption',starts_at) g ON true
  )
  SELECT (SELECT range_agg(daterange(d,d,'[]')) FROM days),count(*),
    coalesce(range_agg(span) FILTER(WHERE NOT point_error),'{}'),
    coalesce(range_agg(span) FILTER(WHERE point_error),'{}')
    INTO checked,missing,area_gaps,point_gaps FROM classified;

  -- Ersätt bara de omprövade dygnen. Multimängden håller isär luckor
  -- och räknar ett gemensamt gränsdygn bara en gång.
  kept := '{}';
  FOREACH is_area IN ARRAY ARRAY[true,false] LOOP
    scope_point := CASE WHEN NOT is_area THEN bill.metering_point_id END;
    scope_customer := CASE WHEN NOT is_area THEN bill.customer_id END;
    SELECT q.days INTO remaining FROM gridex_brp_changes.review_periods q
      WHERE q.company_id=p_company_id AND q.grid_area=area AND q.area_issue=is_area
        AND q.point_id=bill.metering_point_id AND q.customer_id=bill.customer_id;
    IF NOT FOUND AND isempty(CASE WHEN is_area THEN area_gaps ELSE point_gaps END) THEN CONTINUE; END IF;
    reviewed := array_append(reviewed,is_area);
    remaining := (coalesce(remaining,'{}') - checked) + CASE WHEN is_area THEN area_gaps ELSE point_gaps END;
    IF isempty(remaining) THEN
      DELETE FROM gridex_brp_changes.review_periods q
        WHERE q.company_id=p_company_id AND q.grid_area=area AND q.area_issue=is_area
          AND q.point_id=bill.metering_point_id AND q.customer_id=bill.customer_id;
    ELSE
      INSERT INTO gridex_brp_changes.review_periods AS q
        (company_id,grid_area,area_issue,point_id,customer_id,days)
        VALUES(p_company_id,area,is_area,bill.metering_point_id,bill.customer_id,remaining)
      ON CONFLICT(company_id,grid_area,area_issue,point_id,customer_id)
        DO UPDATE SET days=excluded.days WHERE q.days<>excluded.days;
    END IF;

    FOR part IN
      WITH affected AS MATERIALIZED (
        SELECT point_id,days FROM gridex_brp_changes.review_periods q
        WHERE q.company_id=p_company_id AND q.grid_area=area AND q.area_issue=is_area
          AND (is_area OR (q.point_id=scope_point AND q.customer_id=scope_customer))
      ), ranges AS (SELECT unnest(range_agg(days)) AS span FROM affected)
      SELECT lower(span) AS first_day,upper(span)-1 AS last_day,
        (SELECT count(DISTINCT point_id) FROM affected WHERE days && span) AS points
      FROM ranges ORDER BY span
    LOOP
      -- Behåll handläggarens pågående ärende när två perioder går ihop.
      SELECT t.id INTO chosen FROM public.customer_operation_tasks t
        WHERE t.company_id=p_company_id AND t.task_type='brp_daily_review'
          AND t.status IN ('open','in_progress','blocked','action_required')
          AND t.metadata->>'source'=producer AND t.metadata->>'gridArea'=area
          AND t.metering_point_id IS NOT DISTINCT FROM scope_point
          AND t.customer_id IS NOT DISTINCT FROM scope_customer
          AND t.metadata->>'marketDayFrom'<=part.last_day::text
          AND t.metadata->>'marketDayTo'>=part.first_day::text AND NOT (t.id=ANY(kept))
        ORDER BY t.status='open',t.created_at,t.id LIMIT 1 FOR UPDATE;
      heading := format('Kontrollera balansansvarig i %s, %s–%s',area,part.first_day,part.last_day);
      details := CASE WHEN is_area THEN format('Registreringen saknas eller kan inte bekräftas för %s %s. Kontrollera balansansvaret för nätområdet.',
        part.points,CASE WHEN part.points=1 THEN 'mätpunkt' ELSE 'mätpunkter' END)
        ELSE 'Kontrollera mätpunktens nätägare mot den registrerade balansansvariga för nätområdet.' END;
      info := jsonb_build_object('source',producer,'gridArea',area,'pointCount',part.points,
        'marketDay',part.first_day,'marketDayFrom',part.first_day,'marketDayTo',part.last_day);
      IF chosen IS NULL THEN
        INSERT INTO public.customer_operation_tasks(company_id,customer_id,metering_point_id,task_type,title,description,metadata)
          VALUES(p_company_id,scope_customer,scope_point,'brp_daily_review',heading,details,info) RETURNING id INTO chosen;
      ELSE
        UPDATE public.customer_operation_tasks t SET title=heading,description=details,metadata=t.metadata||info,updated_at=now()
          WHERE t.company_id=p_company_id AND t.id=chosen AND NOT (t.metadata @> info);
      END IF;
      kept := array_append(kept,chosen);
    END LOOP;
  END LOOP;

  -- Äldre uppgifter gäller bara ett dygn. De får en hänvisning till det
  -- samlade ärendet vid omkörning. Redan avslutade uppgifter lämnas orörda.
  FOR old_task IN
    SELECT t.* FROM public.customer_operation_tasks t
    WHERE t.company_id=p_company_id AND t.task_type='brp_daily_review'
      AND t.status IN ('open','in_progress','blocked','action_required') AND NOT (t.id=ANY(kept))
      AND (
        (t.metadata->>'source'=producer AND t.metadata->>'gridArea'=area AND
          ((true=ANY(reviewed) AND t.metering_point_id IS NULL AND t.customer_id IS NULL)
            OR (false=ANY(reviewed) AND t.metering_point_id=bill.metering_point_id AND t.customer_id=bill.customer_id)))
        OR (t.metadata->>'source' IS NULL AND t.metadata->>'gridArea' IS NULL
          AND t.metering_point_id=bill.metering_point_id AND t.customer_id=bill.customer_id
          AND t.metadata->>'billingUnderlayId'=bill.id::text
          AND t.metadata->>'marketDay' IN (SELECT d->>'day' FROM jsonb_array_elements(receipt->'days') d))
      )
    ORDER BY t.id FOR UPDATE
  LOOP
    SELECT t.id INTO merged FROM public.customer_operation_tasks t
      WHERE t.company_id=p_company_id AND t.id=ANY(kept)
        AND (old_task.metadata->>'source' IS NULL OR t.metering_point_id IS NOT DISTINCT FROM old_task.metering_point_id)
        AND t.metadata->>'marketDayFrom'<=coalesce(old_task.metadata->>'marketDayTo',old_task.metadata->>'marketDay')
        AND t.metadata->>'marketDayTo'>=old_task.metadata->>'marketDay'
      ORDER BY t.id LIMIT 1;
    UPDATE public.customer_operation_tasks t
      SET status=CASE WHEN merged IS NULL THEN 'done' ELSE 'cancelled' END,
        resolved_at=now(),updated_at=now(),
        metadata=t.metadata||jsonb_strip_nulls(jsonb_build_object('closedBy',producer,'runId',p_run_id,'mergedIntoTaskId',merged))
      WHERE t.company_id=p_company_id AND t.id=old_task.id;
    INSERT INTO public.audit_logs(company_id,entity_type,entity_id,action,metadata,actor_type,system_actor,
      request_id,correlation_id,resource_type,resource_id,previous_status,new_status)
    VALUES(p_company_id,'customer_operation_tasks',old_task.id::text,'brp_daily_review_closed',
      jsonb_strip_nulls(jsonb_build_object('runId',p_run_id,'gridArea',area,'mergedIntoTaskId',merged)),
      'system',producer,p_run_id::text,p_run_id::text,'customer_operation_tasks',old_task.id::text,old_task.status,
      CASE WHEN merged IS NULL THEN 'done' ELSE 'cancelled' END);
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
