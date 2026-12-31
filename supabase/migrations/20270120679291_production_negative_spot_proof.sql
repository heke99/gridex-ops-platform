-- Only the new receipt tariff can charge the actual negative spot price.
-- No activation, backfill, change of a saved version or amendment to a signed contract.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Field 319 points to the consumption facility. A customer id or a common address
-- alone is not evidence that these supplies belong together. Check the term at
-- signature and require a single unequivocal supply for the entire pricing span.
CREATE FUNCTION gridex_production_settings.receipt_spot_accepted_v1(
  company uuid, customer uuid, point uuid, term_id uuid, first_day date, last_day date
) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $proof$
 WITH bounds AS (
   SELECT first_day::timestamp AT TIME ZONE 'Europe/Stockholm' AS lo,
          (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' AS hi
 ), periods AS MATERIALIZED (
   SELECT s.*,bounds.lo,bounds.hi,
     coalesce(s.market_start_at,coalesce(s.actual_start_date,s.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') AS since,
     coalesce(s.market_end_at,(coalesce(s.actual_end_date,s.end_date)+1)::timestamp AT TIME ZONE 'Europe/Stockholm','infinity') AS until_at
   FROM public.metering_points p
   JOIN public.metering_points m ON m.company_id=p.company_id AND m.id=p.consumption_metering_point_id
     AND m.id<>p.id AND m.customer_id=customer AND coalesce(m.product_direction,m.measurement_type)='consumption'
     AND m.normalized_metering_point_id=public.gridex_normalize_metering_point_id(p.consumption_point_reference)
   JOIN public.customer_supply_periods s ON s.company_id=m.company_id AND s.metering_point_id=m.id
   CROSS JOIN bounds
   WHERE p.id=point AND p.company_id=company AND p.customer_id=customer
     AND coalesce(p.product_direction,p.measurement_type)='production' AND first_day<=last_day
     AND s.status IN ('active','ending','ended','confirmed_by_grid_owner')
 ), overlapping AS MATERIALIZED (
   SELECT * FROM periods WHERE since<hi AND until_at>lo
 )
 SELECT (SELECT count(*) FROM overlapping)=1 AND EXISTS (
   SELECT FROM overlapping s
   JOIN public.customer_contracts ct ON ct.company_id=s.company_id AND ct.customer_id=s.customer_id
     AND ct.metering_point_id=s.metering_point_id AND ct.id=coalesce(s.contract_id,s.customer_contract_id)
     AND (s.contract_id IS NULL OR s.customer_contract_id IS NULL OR s.contract_id=s.customer_contract_id)
   WHERE s.customer_id=customer AND s.since<=s.lo AND s.until_at>=s.hi
     AND ct.energy_direction='consumption' AND ct.status IN ('signed','active','terminated')
     AND ct.signed_at BETWEEN ct.created_at AND s.lo AND ct.starts_at<=first_day
     AND (ct.ends_at IS NULL OR ct.ends_at>=last_day)
     AND NOT EXISTS (SELECT FROM public.customer_cases k WHERE k.company_id=company AND k.customer_id=customer
       AND k.case_type='contract_validity_disputed' AND k.status NOT IN ('resolved','closed','cancelled')
       AND (k.customer_contract_id IS NULL OR k.customer_contract_id=ct.id))
     AND gridex_production_settings.accepted_spot_payment_v1(ct,term_id)
 )
$proof$;
REVOKE ALL ON FUNCTION gridex_production_settings.receipt_spot_accepted_v1(uuid,uuid,uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;

-- The save RPC compares the complete input against a fresh database read.
-- Attach a derived flag outside the price JSON only for the new model.
-- Earlier snapshots and basis comparisons must remain byte-for-byte unchanged.
DO $bind$
DECLARE
 target regprocedure := 'gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)'::regprocedure;
 definition text := pg_get_functiondef(target);
 anchor text := $anchor$'selfBillingTerms',t.self_billing_terms) ORDER BY t.sequence_number)$anchor$;
BEGIN
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_receipt_model_source'; END IF;
 EXECUTE replace(definition,anchor,$change$'selfBillingTerms',t.self_billing_terms) ||
    CASE WHEN t.kind='receipt_terms' AND t.price_model->>'negativePrice'='pay_negative_spot_only'
       AND p.source_process='production_receipt_obligation' AND p.agreement IS NULL
      THEN jsonb_build_object('spotPaymentAccepted',gridex_production_settings.receipt_spot_accepted_v1(
        p_company_id,p.customer_id,p.metering_point_id,t.id,greatest(t.valid_from,p.first_day),p.last_day))
      ELSE '{}'::jsonb END ORDER BY t.sequence_number)$change$);
END $bind$;

-- Recompute amounts for the new tariff on save. A supplied result cannot
-- introduce a charge by omitting the consent flag, changing a line's model id
-- or deducting two additional öre at a negative price. Round per posted line.
CREATE FUNCTION gridex_production_settings.receipt_spot_lines_valid_v1(b jsonb, result jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $valid$
DECLARE valid boolean;
BEGIN
 IF NOT b->'models' @> '[{"model":{"negativePrice":"pay_negative_spot_only"}}]' THEN RETURN true; END IF;
 WITH days AS MATERIALIZED (
   SELECT d::date AS day,(
      SELECT m FROM jsonb_array_elements(b->'models') m
      WHERE (m->>'validFrom')::date<=d::date ORDER BY (m->>'sequence')::bigint DESC LIMIT 1
   ) t
   FROM generate_series((b->>'firstDay')::timestamp,(b->>'lastDay')::timestamp,interval '1 day') d
 ), prices AS (
   SELECT (s->>'start')::timestamptz instant,min((s->>'orePerKwh')::numeric) price
   FROM jsonb_array_elements(b->'spotPrices') s GROUP BY 1
   HAVING min((s->>'orePerKwh')::numeric)=max((s->>'orePerKwh')::numeric)
 ), lines AS MATERIALIZED (
   SELECT l,n FROM jsonb_array_elements(result->'lines') WITH ORDINALITY AS r(l,n)
 ), quarters AS (
   SELECT d.day,d.t,p.price,(i->>'kwh')::numeric -
     CASE WHEN d.t#>'{model,sharedUnusedCompensated}'='true'::jsonb THEN
       coalesce((SELECT sum(least((o->>'kwh')::numeric,(o->>'share')::numeric*(i->>'kwh')::numeric))
         FROM jsonb_array_elements(i#>'{sharing,outputs}') o),0)
       ELSE (i->>'kwh')::numeric*coalesce((i#>>'{sharing,share}')::numeric,0) END AS kwh
   FROM jsonb_array_elements(b->'intervals') i
   JOIN days d ON d.day=((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
   LEFT JOIN prices p ON p.instant=(i->>'start')::timestamptz
   WHERE d.t#>>'{model,negativePrice}'='pay_negative_spot_only'
 ), checked AS (
   SELECT n,l,bool_and(price IS NOT NULL AND kwh>=0 AND (t->>'id') IS NOT DISTINCT FROM (l->>'modelId')
      AND t#>>'{model,kind}'='quarter_hour' AND (t#>>'{model,adjustmentOrePerKwh}')::numeric=-2
      AND (t#>>'{model,monthlyFeeSekExVat}')::numeric=0) AS ok,
     sum(kwh * CASE WHEN price<0 AND t->'spotPaymentAccepted'='true'::jsonb THEN price ELSE greatest(price-2,0) END) AS ore
   FROM quarters q JOIN lines ON day BETWEEN (l->>'firstDay')::date AND (l->>'lastDay')::date
   GROUP BY n,l
 )
 SELECT NOT EXISTS (SELECT FROM days d WHERE (SELECT count(*) FROM lines
          WHERE d.day BETWEEN (l->>'firstDay')::date AND (l->>'lastDay')::date)<>1)
   AND NOT EXISTS (SELECT FROM lines WHERE NOT EXISTS (SELECT FROM days d
          WHERE d.day BETWEEN (l->>'firstDay')::date AND (l->>'lastDay')::date AND d.t->>'id'=l->>'modelId'))
   AND NOT EXISTS (SELECT FROM checked WHERE ok IS NOT TRUE OR round(ore) IS DISTINCT FROM (l->>'amountSekExVat')::numeric*100)
   AND (result->'fees'='[]'::jsonb OR EXISTS (SELECT FROM days WHERE (t#>>'{model,monthlyFeeSekExVat}')::numeric>0))
 INTO valid;
 RETURN coalesce(valid,false);
END $valid$;
REVOKE ALL ON FUNCTION gridex_production_settings.receipt_spot_lines_valid_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $check$
DECLARE
 target regprocedure := 'public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure;
 definition text := pg_get_functiondef(target);
 anchor text := $anchor$OR gridex_production_settings.sharing_lines_valid_v1(actual,p_result->'lines') IS NOT TRUE$anchor$;
BEGIN
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_receipt_compensation_guard'; END IF;
 EXECUTE replace(definition,anchor,anchor||$addition$
   OR gridex_production_settings.receipt_spot_lines_valid_v1(actual,p_result) IS NOT TRUE$addition$);
END $check$;
COMMIT;
