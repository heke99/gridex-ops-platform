-- r4456: 18.9, G2-BRP-ANSVAR. Områdesärenden som mist sin grund.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Ett gränsdygn kan ha två underlag. Behåll ursprunget även vid oförändrad
-- union av dygn. Punktärenden använder fortfarande bara days.
ALTER TABLE gridex_brp_changes.review_periods
  ADD COLUMN area_sources jsonb NOT NULL DEFAULT '{}';
CREATE INDEX brp_area_period_customer ON gridex_brp_changes.review_periods
  (company_id,customer_id,point_id,grid_area) WHERE area_issue;

-- Behåll månadsjobbets ordinarie prövning, lås och sammanföring. Lås även
-- underlaget innan områdeslåset så att ett samtidigt bortfall ser nya rader.
DO $change$
DECLARE
  body text := pg_get_functiondef('public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid)'::regprocedure);
  anchor constant text := '    FOR part IN';
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid)'::regprocedure)
      IS DISTINCT FROM '502ccc57079becf453c9d3cb24577846'
  THEN RAISE EXCEPTION 'brp_review_source_contract'; END IF;
  -- Sammanslagningen låser kundkortet först. Den ska även se en allra
  -- första områdesrad som en samtidig körning just håller på att skapa.
  body := replace(body,'  SELECT u.* INTO bill',$customer$
  PERFORM FROM public.customers c JOIN public.billing_underlays u
    ON u.company_id=c.company_id AND u.customer_id=c.id
    WHERE u.company_id=p_company_id AND u.id=p_underlay_id
      AND u.underlay_year=run.billing_year AND u.underlay_month=run.billing_month
    FOR SHARE OF c;
  SELECT u.* INTO bill$customer$);
  body := replace(body,'FOR UPDATE OF m;','FOR UPDATE OF m FOR SHARE OF u;');
  body := replace(body,'    scope_point := CASE WHEN NOT is_area',$skip$
    IF is_area AND EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id
      AND c.id=bill.customer_id AND c.merged_into_customer_id IS NOT NULL) THEN CONTINUE; END IF;
    scope_point := CASE WHEN NOT is_area$skip$);
  EXECUTE replace(body,anchor,$track$
    IF is_area AND NOT isempty(remaining) THEN
      -- En prövning som löser ett dygn gäller även den andra delen av dygnet.
      UPDATE gridex_brp_changes.review_periods q
         SET area_sources=coalesce((
           SELECT jsonb_object_agg(s.key,(s.value::datemultirange * remaining)::text)
           FROM jsonb_each_text(q.area_sources) s
           WHERE s.key<>bill.id::text AND s.value::datemultirange && remaining
         ),'{}') || CASE WHEN isempty(area_gaps) THEN '{}'::jsonb
                         ELSE jsonb_build_object(bill.id::text,area_gaps::text) END
       WHERE q.company_id=p_company_id AND q.grid_area=area AND q.area_issue
         AND q.point_id=bill.metering_point_id AND q.customer_id=bill.customer_id;
    END IF;
$track$||anchor);
END $change$;

-- Ett bortfall kan korta eller dela ett öppet ärende, aldrig återöppna ett
-- redan avslutat. Behåll handläggarens status och id på första återstående delen.
CREATE FUNCTION gridex_brp_changes.refresh_area_tasks_v1(p_company uuid,p_area text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  task public.customer_operation_tasks;
  part record;
  first_part boolean;
  heading text;
  details text;
  info jsonb;
  trace text := gen_random_uuid()::text;
BEGIN
  FOR task IN
    SELECT t.* FROM public.customer_operation_tasks t
    WHERE t.company_id=p_company AND t.task_type='brp_daily_review'
      AND t.status IN ('open','in_progress','blocked','action_required')
      AND t.metadata->>'source'='gridex_reconcile_brp_days_v1' AND t.metadata->>'gridArea'=p_area
      AND t.metering_point_id IS NULL AND t.customer_id IS NULL
    ORDER BY t.id FOR UPDATE
  LOOP
    first_part := true;
    FOR part IN
      WITH affected AS MATERIALIZED (
        SELECT point_id,days * datemultirange(daterange((task.metadata->>'marketDayFrom')::date,
          (task.metadata->>'marketDayTo')::date,'[]')) AS days
        FROM gridex_brp_changes.review_periods
        WHERE company_id=p_company AND grid_area=p_area AND area_issue
      ), spans AS (SELECT unnest(range_agg(days)) AS span FROM affected)
      SELECT lower(span) first_day,upper(span)-1 last_day,
        (SELECT count(DISTINCT point_id) FROM affected WHERE days && span) points
      FROM spans ORDER BY span
    LOOP
      heading := format('Kontrollera balansansvarig i %s, %s–%s',p_area,part.first_day,part.last_day);
      details := format('Registreringen saknas eller kan inte bekräftas för %s %s. Kontrollera balansansvaret för nätområdet.',
        part.points,CASE WHEN part.points=1 THEN 'mätpunkt' ELSE 'mätpunkter' END);
      info := jsonb_build_object('source','gridex_reconcile_brp_days_v1','gridArea',p_area,'pointCount',part.points,
        'marketDay',part.first_day,'marketDayFrom',part.first_day,'marketDayTo',part.last_day);
      IF first_part THEN
        UPDATE public.customer_operation_tasks t SET title=heading,description=details,metadata=t.metadata||info,updated_at=now()
          WHERE t.company_id=p_company AND t.id=task.id AND NOT (t.metadata @> info);
        first_part := false;
      ELSE
        INSERT INTO public.customer_operation_tasks(company_id,task_type,title,description,metadata)
          VALUES(p_company,'brp_daily_review',heading,details,info);
      END IF;
    END LOOP;
    IF first_part THEN
      UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),
        metadata=t.metadata||jsonb_build_object('closedBy','brp_area_source_cleanup')
        WHERE t.company_id=p_company AND t.id=task.id;
      INSERT INTO public.audit_logs(company_id,entity_type,entity_id,action,metadata,actor_type,system_actor,
        request_id,correlation_id,resource_type,resource_id,previous_status,new_status)
      VALUES(p_company,'customer_operation_tasks',task.id::text,'brp_daily_review_closed',
        jsonb_build_object('gridArea',p_area,'reason','source_no_longer_current'),
        'system','brp_area_source_cleanup',trace,trace,'customer_operation_tasks',task.id::text,task.status,'done');
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_brp_changes.refresh_area_tasks_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_brp_changes.remove_area_source_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  customer uuid;
  point uuid;
  bill uuid;
  area text;
BEGIN
  IF TG_TABLE_NAME='customers' THEN
    customer := OLD.id;
  ELSE
    customer := OLD.customer_id;
    point := OLD.metering_point_id;
    bill := OLD.id;
  END IF;
  FOR area IN
    SELECT DISTINCT q.grid_area FROM gridex_brp_changes.review_periods q
    WHERE q.company_id=OLD.company_id AND q.customer_id=customer AND q.area_issue
      AND (bill IS NULL OR (q.point_id=point AND q.area_sources ? bill::text))
    ORDER BY q.grid_area
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('brp_daily_review:'||OLD.company_id||':'||area,0));
    DELETE FROM gridex_brp_changes.review_periods q
      WHERE q.company_id=OLD.company_id AND q.grid_area=area AND q.customer_id=customer AND q.area_issue
        AND (bill IS NULL OR (q.point_id=point AND q.area_sources ? bill::text AND q.area_sources-bill::text='{}'));
    IF bill IS NOT NULL THEN
      UPDATE gridex_brp_changes.review_periods q
        SET area_sources=q.area_sources-bill::text,
          days=(SELECT range_agg(value::datemultirange) FROM jsonb_each_text(q.area_sources-bill::text))
        WHERE q.company_id=OLD.company_id AND q.grid_area=area AND q.customer_id=customer
          AND q.area_issue AND q.point_id=point AND q.area_sources ? bill::text;
    END IF;
    PERFORM gridex_brp_changes.refresh_area_tasks_v1(OLD.company_id,area);
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_brp_changes.remove_area_source_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER brp_area_source_changed AFTER UPDATE OF status,customer_id,metering_point_id,company_id
ON public.billing_underlays FOR EACH ROW
WHEN (OLD.status IN ('validated','exported') AND (NEW.status NOT IN ('validated','exported') OR
  (OLD.company_id,OLD.customer_id,OLD.metering_point_id) IS DISTINCT FROM (NEW.company_id,NEW.customer_id,NEW.metering_point_id)))
EXECUTE FUNCTION gridex_brp_changes.remove_area_source_v1();
CREATE TRIGGER brp_area_source_deleted AFTER DELETE ON public.billing_underlays
FOR EACH ROW WHEN (OLD.status IN ('validated','exported')) EXECUTE FUNCTION gridex_brp_changes.remove_area_source_v1();
CREATE TRIGGER brp_area_customer_merged AFTER UPDATE OF merged_into_customer_id ON public.customers
FOR EACH ROW WHEN (OLD.merged_into_customer_id IS NULL AND NEW.merged_into_customer_id IS NOT NULL)
EXECUTE FUNCTION gridex_brp_changes.remove_area_source_v1();

-- 14.2b lagrade bara unionen. Begränsa äldre rader till samma punkt, kund,
-- område och redan granskade marknadsdygn som fortfarande har giltiga poster.
DO $upgrade$
DECLARE area record;
BEGIN
  FOR area IN
    SELECT company_id,grid_area FROM gridex_brp_changes.review_periods WHERE area_issue
    UNION
    SELECT company_id,metadata->>'gridArea' FROM public.customer_operation_tasks
      WHERE task_type='brp_daily_review' AND status IN ('open','in_progress','blocked','action_required')
        AND metadata->>'source'='gridex_reconcile_brp_days_v1' AND metadata->>'gridArea' IS NOT NULL
        AND customer_id IS NULL AND metering_point_id IS NULL
    ORDER BY 1,2
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('brp_daily_review:'||area.company_id||':'||area.grid_area,0));
    WITH candidates AS MATERIALIZED (
      SELECT q.company_id,q.customer_id,q.point_id,q.days,u.id
      FROM gridex_brp_changes.review_periods q
      JOIN public.customers c ON c.company_id=q.company_id AND c.id=q.customer_id AND c.merged_into_customer_id IS NULL
      JOIN public.metering_points m ON m.company_id=q.company_id AND m.id=q.point_id AND m.grid_area_code=q.grid_area
        AND NOT m.is_test_data AND coalesce(m.product_direction,m.measurement_type)='consumption'
      JOIN public.billing_underlays u ON u.company_id=q.company_id AND u.customer_id=q.customer_id
        AND u.metering_point_id=q.point_id AND u.status IN ('validated','exported')
        AND u.source_system='normalized_metering_values' AND u.energy_direction='consumption' AND u.settlement_type='invoice'
        AND u.readiness_status='ready' AND u.missing_values_count=0
      WHERE q.company_id=area.company_id AND q.grid_area=area.grid_area AND q.area_issue
    ), sources AS (
      SELECT q.customer_id,q.point_id,q.id,range_agg(daterange(d.day,d.day,'[]')) AS days
      FROM candidates q
      CROSS JOIN LATERAL jsonb_to_recordset(
        gridex_brp_changes.reconcile_underlay_v1(q.company_id,q.id)->'days') AS d(day date)
      WHERE q.days @> d.day
      GROUP BY q.customer_id,q.point_id,q.id
    ), live AS (
      SELECT customer_id,point_id,jsonb_object_agg(id::text,days::text) AS origins,range_agg(days) AS days
        FROM sources GROUP BY customer_id,point_id
    )
    UPDATE gridex_brp_changes.review_periods q SET area_sources=l.origins,days=l.days FROM live l
      WHERE q.company_id=area.company_id AND q.grid_area=area.grid_area AND q.area_issue
        AND q.customer_id=l.customer_id AND q.point_id=l.point_id;
    DELETE FROM gridex_brp_changes.review_periods q
      WHERE q.company_id=area.company_id AND q.grid_area=area.grid_area AND q.area_issue AND q.area_sources='{}';
    PERFORM gridex_brp_changes.refresh_area_tasks_v1(area.company_id,area.grid_area);
  END LOOP;
END $upgrade$;
COMMIT;
