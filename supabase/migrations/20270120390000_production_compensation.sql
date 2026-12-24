-- NY.64 / NY.65. Corrections are replacement statements, including holds.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

CREATE TABLE gridex_production_settings.compensation_statements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 customer_id uuid NOT NULL,
 metering_point_id uuid NOT NULL,
 supply_period_id uuid NOT NULL,
 period_month text NOT NULL CHECK (period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 supersedes_id uuid UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 basis jsonb NOT NULL,
 result jsonb NOT NULL,
 amount_ore bigint,
 invoiceable boolean NOT NULL,
 holds jsonb NOT NULL CHECK (jsonb_typeof(holds)='array'),
 alert text CHECK (alert IN ('near','over')),
 FOREIGN KEY (company_id,metering_point_id) REFERENCES public.metering_points(company_id,id),
 FOREIGN KEY (company_id,supply_period_id) REFERENCES public.customer_supply_periods(company_id,id),
 FOREIGN KEY (customer_id,company_id) REFERENCES public.customers(id,company_id),
 UNIQUE(company_id,id),
 UNIQUE(company_id,customer_id,metering_point_id,supply_period_id,period_month,id),
 FOREIGN KEY (company_id,customer_id,metering_point_id,supply_period_id,period_month,supersedes_id)
 REFERENCES gridex_production_settings.compensation_statements(company_id,customer_id,metering_point_id,supply_period_id,period_month,id),
 CHECK (invoiceable = (holds='[]'::jsonb AND amount_ore IS NOT NULL))
);
CREATE UNIQUE INDEX compensation_first_statement ON gridex_production_settings.compensation_statements(company_id,supply_period_id,period_month) WHERE supersedes_id IS NULL;
CREATE INDEX compensation_annual ON gridex_production_settings.compensation_statements(company_id,customer_id,period_month);
CREATE INDEX compensation_point ON gridex_production_settings.compensation_statements(company_id,metering_point_id,period_month);
CREATE TABLE gridex_production_settings.compensation_lines (
 company_id uuid NOT NULL, statement_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('energy','fee')), position integer NOT NULL,
 line jsonb NOT NULL, amount_ore bigint NOT NULL, vat_ore bigint,
 PRIMARY KEY (company_id,statement_id,kind,position),
 FOREIGN KEY (company_id,statement_id) REFERENCES gridex_production_settings.compensation_statements(company_id,id)
);
CREATE TRIGGER compensation_statements_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.compensation_statements
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER compensation_statements_no_truncate BEFORE TRUNCATE ON gridex_production_settings.compensation_statements
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER compensation_lines_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.compensation_lines
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
CREATE TRIGGER compensation_lines_no_truncate BEFORE TRUNCATE ON gridex_production_settings.compensation_lines
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.compensation_history_immutable_v1();
ALTER TABLE gridex_production_settings.compensation_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.compensation_statements FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.compensation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.compensation_lines FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.compensation_statements, gridex_production_settings.compensation_lines FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification (table_name,kind,rationale,null_company_meaning,classified_by) VALUES
 ('gridex_production_settings.compensation_statements','tenant','Production compensation by company and delivery period. Immutable versions.',NULL,'migration:20270120390000'),
 ('gridex_production_settings.compensation_lines','tenant','Energy and fee lines scoped to the company and immutable statement.',NULL,'migration:20270120390000')
 ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION gridex_production_settings.authorize_compensation_v1(
 p_company_id uuid,p_period_month text,p_actor_user_id uuid,p_run_id uuid,p_lock_token uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_period_month IS NULL OR p_period_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
  RAISE EXCEPTION 'production_compensation_scope_invalid';
 END IF;
 IF p_run_id IS NULL AND p_lock_token IS NULL THEN
  IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write')
   AND public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') THEN RETURN; END IF;
 ELSIF current_setting('role',true)='service_role' THEN
  -- Keep the lock order of the monthly owner. An earlier share lock
  -- would require an unsafe lock upgrade on concurrent renewals.
  PERFORM FROM public.automation_locks l
   WHERE l.company_id=p_company_id AND l.lock_key='billing-monthly-prepare:'||p_company_id||':'||p_period_month
    AND l.lock_token=p_lock_token AND l.expires_at>clock_timestamp() FOR UPDATE;
  IF FOUND THEN
   PERFORM FROM public.billing_automation_runs r
    WHERE r.company_id=p_company_id AND r.period_month=p_period_month AND r.id=p_run_id
    AND r.created_by=p_actor_user_id AND r.status='running' AND r.lock_token=p_lock_token
    AND r.lock_key='billing-monthly-prepare:'||p_company_id||':'||p_period_month FOR UPDATE;
   IF FOUND THEN RETURN; END IF;
  END IF;
 END IF;
 RAISE EXCEPTION 'production_compensation_forbidden' USING ERRCODE='42501';
END $$;

-- Both entry points use the same source selection. A correction can concern a
-- period that no longer overlaps this month, so include its former statement.
CREATE FUNCTION gridex_production_settings.compensation_scope_v1(p_company_id uuid,p_period_month text,p_supply_period_id uuid)
RETURNS TABLE (company_id uuid,customer_id uuid,id uuid,metering_point_id uuid,source_process text,customer_contract_id uuid,
 agreement uuid,area text,first_day date,last_day date,lo date,hi date,from_at timestamptz,until_at timestamptz,cancelled boolean)
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH bounds AS (
  SELECT (p_period_month||'-01')::date lo, ((p_period_month||'-01')::date+interval '1 month - 1 day')::date hi
 ), periods AS MATERIALIZED (
  SELECT p.*,coalesce(p.contract_id,p.customer_contract_id) agreement,
   coalesce(m.price_area_code,m.price_area,m.bidding_zone_code) area,
   greatest(lo,coalesce(p.actual_start_date,p.start_date)) first_day,
   least(hi,coalesce(p.actual_end_date,p.end_date)) last_day,lo,hi,
   coalesce(m.product_direction,m.measurement_type)='production' production
  FROM public.customer_supply_periods p CROSS JOIN bounds
  JOIN public.metering_points m ON (m.company_id,m.customer_id,m.id)=(p.company_id,p.customer_id,p.metering_point_id)
  JOIN public.customers c ON (c.company_id,c.id)=(p.company_id,p.customer_id)
  WHERE p.company_id=p_company_id AND (p_supply_period_id IS NULL OR p.id=p_supply_period_id)
   AND ((coalesce(m.product_direction,m.measurement_type)='production'
    AND p.status IN ('active','ending','ended','confirmed_by_grid_owner','cancelled')
    AND coalesce(p.actual_start_date,p.start_date)<=hi AND coalesce(p.actual_end_date,p.end_date,hi)>=lo)
   OR EXISTS (SELECT FROM gridex_production_settings.compensation_statements old
    WHERE old.company_id=p_company_id AND old.supply_period_id=p.id AND old.period_month=p_period_month))
 ), scope AS MATERIALIZED (
  SELECT p.*,first_day::timestamp AT TIME ZONE 'Europe/Stockholm' from_at,
   (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' until_at,
   (first_day>last_day OR NOT production OR status NOT IN ('active','ending','ended','confirmed_by_grid_owner')) cancelled
  FROM periods p
 )
 SELECT p.company_id,p.customer_id,p.id,p.metering_point_id,p.source_process,p.customer_contract_id,
  p.agreement,p.area,p.first_day,p.last_day,p.lo,p.hi,p.from_at,p.until_at,p.cancelled FROM scope p
$$;

CREATE FUNCTION public.ediel_production_compensation_periods_v1(p_company_id uuid,p_period_month text,p_actor_user_id uuid,
 p_run_id uuid DEFAULT NULL,p_lock_token uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 PERFORM gridex_production_settings.authorize_compensation_v1(p_company_id,p_period_month,p_actor_user_id,p_run_id,p_lock_token);
 RETURN (SELECT coalesce(jsonb_agg(p.id ORDER BY p.customer_id,p.metering_point_id,p.id),'[]')
  FROM gridex_production_settings.compensation_scope_v1(p_company_id,p_period_month,NULL) p);
END $$;

CREATE FUNCTION gridex_production_settings.compensation_inputs_v1(p_company_id uuid,p_period_month text,p_supply_period_id uuid)
RETURNS SETOF jsonb LANGUAGE sql SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
 SELECT jsonb_build_object(
  'companyId',p.company_id,'customerId',p.customer_id,'supplyPeriodId',p.id,'meteringPointId',p.metering_point_id,
  'periodMonth',p_period_month,'firstDay',least(p.first_day,p.hi),'lastDay',greatest(p.last_day,p.lo),
  'cancelled',p.cancelled,'priceArea',p.area,'contractId',p.agreement,'contractSnapshotId',s.id,
  'contractProduction',CASE WHEN jsonb_typeof(s.snapshot_json->'production')='object' THEN jsonb_build_object(
   'price_model',s.snapshot_json#>'{production,price_model}','enabled',s.snapshot_json#>'{production,enabled}','compensation_ore_per_kwh',s.snapshot_json#>>'{production,compensation_ore_per_kwh}',
   'compensation_sek_per_kwh',s.snapshot_json#>>'{production,compensation_sek_per_kwh}') END,
  'isAgent',EXISTS (SELECT FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id
   AND r.environment='production' AND r.relation_type='ediel_transport_agent'),
  'models',coalesce(terms.models,'[]'),'mandates',CASE WHEN (
   SELECT count(*) FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id
   AND r.environment='production' AND r.relation_type='ediel_transport_agent' AND r.is_enabled
   AND r.valid_from<=p.from_at AND (r.valid_to IS NULL OR r.valid_to>=p.until_at))=1 THEN coalesce(terms.mandates,'[]') ELSE '[]' END,
  'confirmedFeeVatPercent',settings.fee_vat_percent::text,'exemptionWarningDistanceSek',settings.exemption_warning_distance_sek::text,
  'vatStatuses',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'sequence',v.sequence_number,'status',v.status,
    'validFrom',v.valid_from,'vatNumber',v.vat_number,'registeredForOtherBusiness',v.registered_for_other_business,
    'decisionDate',v.tax_agency_decision_date,'decisionRef',v.tax_agency_decision_ref,'statedBy',v.stated_by,
    'statedAt',v.stated_at,'createdAt',v.created_at) ORDER BY v.sequence_number),'[]')
    FROM gridex_production_settings.customer_vat_statuses v WHERE v.company_id=p_company_id AND v.customer_id=p.customer_id AND v.valid_from<=p.last_day),
  'intervals',coalesce(readings.intervals,'[]'),'spotPrices',coalesce(spot.prices,'[]'))
 FROM gridex_production_settings.compensation_scope_v1(p_company_id,p_period_month,p_supply_period_id) p
 LEFT JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.metering_point_id,c.id)=(p_company_id,p.customer_id,p.metering_point_id,p.agreement)
  AND c.energy_direction='production' AND c.status IN ('active','signed','terminated') AND (p.customer_contract_id IS NULL OR c.id=p.customer_contract_id)
 LEFT JOIN public.contract_price_snapshots s ON (s.company_id,s.customer_id,s.contract_id,s.id)=(p_company_id,p.customer_id,c.id,c.contract_price_snapshot_id)
  AND s.valid_from<=p.first_day AND (s.valid_to IS NULL OR s.valid_to>=p.last_day)
 LEFT JOIN LATERAL (SELECT * FROM gridex_production_settings.compensation_settings x WHERE x.company_id=p_company_id ORDER BY x.sequence_number DESC LIMIT 1) settings ON true
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'sequence',t.sequence_number,'validFrom',t.valid_from,'model',t.price_model,
    'selfBillingTerms',t.self_billing_terms) ORDER BY t.sequence_number)
   FILTER (WHERE t.kind=CASE WHEN p.agreement IS NOT NULL THEN 'production_contract' WHEN p.source_process='production_receipt_obligation' THEN 'receipt_terms' END) models,
   jsonb_agg(jsonb_build_object('id',t.id,'sequence',t.sequence_number,'validFrom',t.valid_from,'mandate',t.mandate)
    ORDER BY t.sequence_number) FILTER (WHERE t.kind='production_contract') mandates
  FROM gridex_production_settings.term_versions t WHERE t.company_id=p_company_id AND t.valid_from<=p.last_day
 ) terms
 CROSS JOIN LATERAL (
  WITH supply AS MATERIALIZED (
   SELECT gridex_received_sources.supply_period_source_basis_v1(p_company_id,p.id,p.from_at,p.until_at) proof WHERE NOT p.cancelled
    AND NOT EXISTS (SELECT FROM public.customer_supply_periods other
     WHERE other.company_id=p_company_id AND other.metering_point_id=p.metering_point_id AND other.id<>p.id
      AND other.status IN ('active','ending','ended','confirmed_by_grid_owner')
      AND coalesce(other.actual_start_date,other.start_date)<=p.last_day
      AND coalesce(other.actual_end_date,other.end_date,p.last_day)>=p.first_day)
  ), vals AS MATERIALIZED (
   SELECT n.*,gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text) kwh
   FROM public.normalized_metering_values n WHERE (n.company_id,n.customer_id,n.supply_period_id,n.metering_point_id)=(p_company_id,p.customer_id,p.id,p.metering_point_id)
    AND n.direction='production' AND n.revision_status='current' AND n.period_start<p.until_at AND n.period_end>p.from_at AND NOT p.cancelled
  ), evidence AS MATERIALIZED (
   -- Take the supply graph locks before the source value locks.
   SELECT e->'b' b FROM jsonb_array_elements(CASE WHEN (SELECT proof->>'qualified'='true' FROM supply)
     THEN gridex_billing_source.bases_v1(p_company_id,ARRAY(SELECT id FROM vals ORDER BY id),true,true) ELSE '[]' END) e
  )
  SELECT jsonb_agg(jsonb_build_object('id',n.id,'start',n.period_start,'end',n.period_end,'kwh',n.kwh,
    'qualityStatus',n.quality_status,'billingStatus',n.billing_status,'billingGateStatus',n.billing_gate_status,
    'sourceMessageId',n.source_message_id,'qualityEstablished',coalesce(b @> '{"qualityEstablished":true,"quality":null}',false),
    'qualified',coalesce(b @> '{"qualified":true,"version":1}' AND b->>'sourceMessageId'=n.source_message_id::text AND b->>'quantityKwh'=n.kwh,false))
   ORDER BY n.period_start,n.id) intervals FROM vals n LEFT JOIN evidence ON b->>'normalizedValueId'=n.id::text
 ) readings
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id',a.id,'start',a.time_start,'source',a.source,'orePerKwh',(a.sek_per_kwh*100)::text)
   ORDER BY a.time_start,a.id) prices FROM (
    SELECT i.*,rank() OVER (PARTITION BY i.time_start ORDER BY ms.priority) preference
    FROM public.spot_price_intervals i JOIN public.company_market_price_sources ms ON ms.source_key=i.source AND ms.company_id=p_company_id
    WHERE ms.enabled AND 'quarterly'=ANY(ms.supported_resolutions) AND p.area=ANY(ms.price_areas)
     AND i.price_area=p.area AND i.resolution='quarter_hour' AND i.time_end=i.time_start+interval '15 minutes'
     AND i.time_start>=p.from_at AND i.time_end<=p.until_at AND NOT p.cancelled
     AND (terms.models @> '[{"model":{"kind":"quarter_hour"}}]' OR s.snapshot_json#>>'{production,price_model,kind}'='quarter_hour')
   ) a WHERE a.preference=1
 ) spot
 ORDER BY p.customer_id,p.metering_point_id,p.id
$$;

CREATE FUNCTION public.ediel_production_compensation_inputs_v1(p_company_id uuid,p_period_month text,p_actor_user_id uuid,
 p_run_id uuid DEFAULT NULL,p_lock_token uuid DEFAULT NULL,p_supply_period_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 PERFORM gridex_production_settings.authorize_compensation_v1(p_company_id,p_period_month,p_actor_user_id,p_run_id,p_lock_token);
 RETURN (SELECT coalesce(jsonb_agg(b),'[]') FROM gridex_production_settings.compensation_inputs_v1(p_company_id,p_period_month,p_supply_period_id) b);
END $$;

-- Serialize the old and new representations even if neither has a row yet.
CREATE FUNCTION gridex_production_settings.check_production_underlay_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF NEW.energy_direction='production' AND NEW.status<>'failed' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text||':'||NEW.metering_point_id,39));
  IF EXISTS (SELECT FROM gridex_production_settings.compensation_statements s
    WHERE s.company_id=NEW.company_id AND s.metering_point_id=NEW.metering_point_id
     AND (s.period_month=to_char(make_date(NEW.underlay_year,NEW.underlay_month,1),'YYYY-MM')
       OR s.period_month BETWEEN to_char(NEW.billing_period_start,'YYYY-MM') AND to_char(NEW.billing_period_end,'YYYY-MM'))
     AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements next WHERE next.supersedes_id=s.id)
     AND NOT s.holds @> '[{"code":"legacy_underlay_exists"}]') THEN
   RAISE EXCEPTION 'production_settled_separately';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_production_underlay AFTER INSERT OR UPDATE ON public.billing_underlays
 FOR EACH ROW WHEN (NEW.energy_direction='production') EXECUTE FUNCTION gridex_production_settings.check_production_underlay_v1();

CREATE FUNCTION public.ediel_save_production_compensation_v1(
 p_company_id uuid,p_period_month text,p_actor_user_id uuid,p_supply_period_id uuid,p_basis jsonb,p_result jsonb,
 p_run_id uuid DEFAULT NULL,p_lock_token uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 customer uuid; point uuid; actual jsonb; blocked jsonb; total numeric; largest numeric; warning text;
 previous gridex_production_settings.compensation_statements; saved gridex_production_settings.compensation_statements;
 renewed boolean; replay boolean; delivery_year int:=left(p_period_month,4)::int; missing boolean; legacy boolean;
BEGIN
 PERFORM gridex_production_settings.authorize_compensation_v1(p_company_id,p_period_month,p_actor_user_id,p_run_id,p_lock_token);
 IF p_run_id IS NOT NULL AND to_regprocedure('public.gridex_renew_monthly_billing_run_v1(uuid,text,uuid,uuid)') IS NOT NULL THEN
  EXECUTE 'SELECT public.gridex_renew_monthly_billing_run_v1($1,$2,$3,$4)'
   INTO renewed USING p_company_id,p_period_month,p_lock_token,p_run_id;
  IF renewed IS NOT TRUE THEN RAISE EXCEPTION 'production_compensation_lease_unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT p.customer_id,p.metering_point_id INTO customer,point FROM public.customer_supply_periods p WHERE p.company_id=p_company_id AND p.id=p_supply_period_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_compensation_basis_changed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||customer,38));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||point,39));
 SELECT b INTO actual FROM gridex_production_settings.compensation_inputs_v1(p_company_id,p_period_month,p_supply_period_id) b;
 IF actual IS NULL OR actual IS DISTINCT FROM p_basis OR actual->>'customerId'<>customer::text OR actual->>'meteringPointId'<>point::text THEN
  RAISE EXCEPTION 'production_compensation_basis_changed';
 END IF;
 blocked:=p_result->'holds';
 total:=(p_result->>'amountSekExVat')::numeric*100;
 IF jsonb_typeof(blocked) IS DISTINCT FROM 'array' OR jsonb_typeof(p_result->'lines') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_result->'fees') IS DISTINCT FROM 'array' OR jsonb_typeof(p_result->'groups') IS DISTINCT FROM 'array'
  OR p_result->'invoiceable' IS DISTINCT FROM to_jsonb(blocked='[]' AND total IS NOT NULL)
  OR (total IS NULL AND (blocked='[]' OR p_result->'lines'<>'[]' OR p_result->'fees'<>'[]'))
  OR (total IS NOT NULL AND (actual->>'cancelled'='true' OR actual->'intervals'='[]' OR actual->'models'='[]'
   OR EXISTS (SELECT FROM jsonb_array_elements(actual->'intervals') n
    WHERE NOT n @> '{"qualified":true,"qualityEstablished":true,"qualityStatus":null,"billingStatus":"billable","billingGateStatus":"eligible"}')))
  OR (total IS NOT NULL AND (
   (actual->>'contractId' IS NOT NULL AND actual->>'contractSnapshotId' IS NULL)
   OR (actual->>'isAgent'='true' AND EXISTS (
    SELECT FROM generate_series((actual->>'firstDay')::date,(actual->>'lastDay')::date,interval '1 day') day
    WHERE (SELECT t#>>'{mandate,calculation,included}' FROM jsonb_array_elements(actual->'mandates') t
     WHERE (t->>'validFrom')::date<=day::date ORDER BY (t->>'sequence')::bigint DESC LIMIT 1) IS DISTINCT FROM 'true'))
   OR (SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(p_result->'lines') l)
     IS DISTINCT FROM (SELECT sum((n->>'kwh')::numeric) FROM jsonb_array_elements(actual->'intervals') n)
   OR EXISTS (SELECT FROM jsonb_array_elements(p_result->'lines') l
     WHERE l->>'vatStatus' IS DISTINCT FROM (SELECT v->>'status' FROM jsonb_array_elements(actual->'vatStatuses') v
       WHERE v->>'validFrom'<=l->>'firstDay' ORDER BY v->>'validFrom' DESC,(v->>'sequence')::bigint DESC LIMIT 1)
      OR (blocked='[]' AND coalesce(l->>'vatStatus','') NOT IN ('taxable','exempt')))))
  OR total IS DISTINCT FROM (SELECT sum((l->>'amountSekExVat')::numeric*100) FROM jsonb_array_elements(p_result->'lines') l)
  OR EXISTS (SELECT FROM jsonb_array_elements((p_result->'lines')||(p_result->'fees')) l
   WHERE jsonb_typeof(l->'amountSekExVat') IS DISTINCT FROM 'number' OR mod((l->>'amountSekExVat')::numeric*100,1)<>0
    OR mod((l->>'vatSek')::numeric*100,1)<>0 OR (blocked='[]' AND jsonb_typeof(l->'vatSek') IS DISTINCT FROM 'number'))
  OR (blocked='[]' AND (p_result->>'feesSekIncVat')::numeric IS DISTINCT FROM
    (SELECT coalesce(sum((l->>'amountSekExVat')::numeric+(l->>'vatSek')::numeric),0) FROM jsonb_array_elements(p_result->'fees') l))
  OR (blocked='[]' AND (p_result->>'amountSekIncVat')::numeric IS DISTINCT FROM
    (SELECT sum((l->>'amountSekExVat')::numeric+(l->>'vatSek')::numeric) FROM jsonb_array_elements(p_result->'lines') l))
 THEN RAISE EXCEPTION 'production_compensation_result_invalid'; END IF;

 SELECT * INTO previous FROM gridex_production_settings.compensation_statements s
  WHERE s.company_id=p_company_id AND s.supply_period_id=p_supply_period_id AND s.period_month=p_period_month
   AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements next WHERE next.supersedes_id=s.id);
 SELECT EXISTS (SELECT FROM public.billing_underlays u WHERE u.company_id=p_company_id AND u.metering_point_id=point
  AND u.energy_direction='production' AND u.status<>'failed'
  AND (p_period_month=to_char(make_date(u.underlay_year,u.underlay_month,1),'YYYY-MM')
   OR p_period_month BETWEEN to_char(u.billing_period_start,'YYYY-MM') AND to_char(u.billing_period_end,'YYYY-MM'))) INTO legacy;
 IF legacy THEN blocked:=blocked||'[{"code":"legacy_underlay_exists"}]'::jsonb; END IF;
 missing:=blocked @> '[{"code":"vat_status_missing"}]' OR (total IS NOT NULL AND actual->'vatStatuses'='[]');
 IF missing AND NOT blocked @> '[{"code":"vat_status_missing"}]' THEN blocked:=blocked||'[{"code":"vat_status_missing"}]'::jsonb; END IF;

 -- PB.09. Exclude superseded versions, the version being replaced and company fees.
 IF total IS NOT NULL AND NOT legacy THEN
  WITH amounts AS (
   SELECT left(s.period_month,4)::int yr,s.amount_ore amount FROM gridex_production_settings.compensation_statements s
    WHERE s.company_id=p_company_id AND s.customer_id=customer AND s.id IS DISTINCT FROM previous.id
     AND s.period_month BETWEEN (delivery_year-2)::text||'-01' AND delivery_year::text||'-12'
     AND NOT s.holds @> '[{"code":"legacy_underlay_exists"}]'
     AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements next WHERE next.supersedes_id=s.id)
   UNION ALL SELECT delivery_year,total
  ) SELECT max(year_ore) INTO largest FROM (SELECT sum(amount) year_ore FROM amounts GROUP BY yr) years;
  warning:=CASE WHEN largest>12000000 THEN 'over'
    WHEN largest>=12000000-100*(actual->>'exemptionWarningDistanceSek')::numeric THEN 'near' END;
  IF warning='over' AND p_result->'lines' @> '[{"vatStatus":"exempt"}]' THEN
   blocked:=blocked||'[{"code":"vat_limit_exceeded"}]'::jsonb;
  END IF;
 END IF;
 replay:=previous.id IS NOT NULL AND previous.basis=p_basis AND previous.result=p_result AND previous.holds=blocked AND previous.alert IS NOT DISTINCT FROM warning;
 IF p_run_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.automation_locks l
   WHERE l.company_id=p_company_id AND l.lock_key='billing-monthly-prepare:'||p_company_id||':'||p_period_month
   AND l.lock_token=p_lock_token AND l.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'production_compensation_lease_unavailable' USING ERRCODE='42501';
 END IF;
 IF replay THEN saved:=previous; ELSE
  INSERT INTO gridex_production_settings.compensation_statements(company_id,customer_id,metering_point_id,supply_period_id,period_month,
   supersedes_id,created_by,basis,result,amount_ore,invoiceable,holds,alert)
  VALUES (p_company_id,customer,point,p_supply_period_id,p_period_month,previous.id,p_actor_user_id,p_basis,p_result,total,blocked='[]',blocked,warning)
  RETURNING * INTO saved;
  INSERT INTO gridex_production_settings.compensation_lines(company_id,statement_id,kind,position,line,amount_ore,vat_ore)
   SELECT p_company_id,saved.id,k.kind,l.pos,l.item,(l.item->>'amountSekExVat')::numeric*100,(l.item->>'vatSek')::numeric*100
   FROM (VALUES ('energy',p_result->'lines'),('fee',p_result->'fees')) k(kind,items)
   CROSS JOIN LATERAL jsonb_array_elements(k.items) WITH ORDINALITY l(item,pos);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
   VALUES(p_company_id,p_actor_user_id,'production_compensation',saved.id::text,'production_compensation.saved',
    jsonb_build_object('periodMonth',p_period_month,'supersedesId',previous.id,'invoiceable',saved.invoiceable));
 END IF;
 INSERT INTO public.customer_operation_tasks(company_id,customer_id,task_type,priority,title,metadata,created_by)
 SELECT p_company_id,customer,t.kind,'high',t.title,jsonb_build_object('statementId',saved.id),p_actor_user_id
 FROM (VALUES ('production_vat_status','Begär momsuppgift från kunden',missing),
  ('production_vat_limit_'||warning,CASE WHEN warning='over' THEN 'Kontrollera överskriden momsgräns' ELSE 'Ersättningen närmar sig momsgränsen' END,warning IS NOT NULL),
  ('production_compensation_review','Granska stoppad produktionsersättning',blocked<>'[]' AND NOT missing AND warning IS DISTINCT FROM 'over' AND actual->>'cancelled'='false')
 ) t(kind,title,needed) WHERE t.needed AND NOT EXISTS (
   SELECT FROM public.customer_operation_tasks task WHERE task.company_id=p_company_id AND task.customer_id=customer
    AND task.task_type=t.kind AND task.status IN ('open','in_progress','blocked','action_required'));
 RETURN jsonb_build_object('id',saved.id,'supersedesId',saved.supersedes_id,'invoiceable',saved.invoiceable,
  'holds',saved.holds,'alert',saved.alert,'replayed',replay);
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.authorize_compensation_v1(uuid,text,uuid,uuid,uuid),
 gridex_production_settings.compensation_scope_v1(uuid,text,uuid),
 gridex_production_settings.compensation_inputs_v1(uuid,text,uuid),
 gridex_production_settings.check_production_underlay_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ediel_production_compensation_periods_v1(uuid,text,uuid,uuid,uuid),
 public.ediel_production_compensation_inputs_v1(uuid,text,uuid,uuid,uuid,uuid),
 public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_production_compensation_periods_v1(uuid,text,uuid,uuid,uuid),
 public.ediel_production_compensation_inputs_v1(uuid,text,uuid,uuid,uuid,uuid),
 public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid) TO service_role;
