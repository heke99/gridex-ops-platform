-- r4456: NY.65, PB.09. The alert covers the year. The exemption test
-- concerns only sales on the candidate statement in delivery order.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_production_settings.vat_limit_exceeded_v1(
 p_company_id uuid,p_customer_id uuid,p_period_month text,p_replaced_id uuid,p_lines jsonb
) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH statements AS (
  SELECT x.period_month,x.amount_ore,x.result->'lines' AS items
  FROM gridex_production_settings.compensation_statements x
  WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id AND x.id IS DISTINCT FROM p_replaced_id
   AND x.period_month BETWEEN (left(p_period_month,4)::int-2)::text||'-01' AND left(p_period_month,4)||'-12'
   AND x.amount_ore IS NOT NULL AND NOT x.holds @> '[{"code":"legacy_underlay_exists"}]'
   AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child
    WHERE child.company_id=p_company_id AND child.supersedes_id=x.id)
 ), sales AS (
  SELECT period_month,l FROM statements CROSS JOIN LATERAL jsonb_array_elements(items) l
  UNION ALL SELECT p_period_month,l FROM jsonb_array_elements(p_lines) l
 ), days AS (
  -- Deliveries on the same day have no reliable intra-day order. If a
  -- credit and a sale could change the decision, require review.
  SELECT left(period_month,4) AS yr,l->>'firstDay' AS day,
   sum((l->>'amountSekExVat')::numeric*100) AS net,
   sum(greatest(0,(l->>'amountSekExVat')::numeric*100)) AS positive
  FROM sales GROUP BY 1,2
 ), running AS (
  SELECT yr,day,positive+coalesce(sum(net) OVER (
   PARTITION BY yr ORDER BY day ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS peak
  FROM days
 )
 SELECT EXISTS (SELECT FROM jsonb_array_elements(p_lines) candidate WHERE candidate->>'vatStatus'='exempt'
  AND (
   EXISTS (SELECT FROM running WHERE peak>12000000
     AND (yr<left(p_period_month,4) OR day<=candidate->>'lastDay'))
   -- A mismatched month or total cannot establish delivery order.
   OR EXISTS (SELECT FROM statements x WHERE x.amount_ore IS DISTINCT FROM
      (SELECT sum((l->>'amountSekExVat')::numeric*100) FROM jsonb_array_elements(x.items) l))
   OR EXISTS (SELECT FROM sales WHERE left(l->>'firstDay',7) IS DISTINCT FROM period_month
     OR left(l->>'lastDay',7) IS DISTINCT FROM period_month OR l->>'firstDay'>l->>'lastDay')
  ))
$$;
REVOKE ALL ON FUNCTION gridex_production_settings.vat_limit_exceeded_v1(uuid,uuid,text,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 body text:=pg_get_functiondef('public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure);
 old_test text:=$old$IF warning='over' AND p_result->'lines' @> '[{"vatStatus":"exempt"}]' THEN$old$;
 new_test text:=$new$IF p_result->'lines' @> '[{"vatStatus":"exempt"}]' AND
   gridex_production_settings.vat_limit_exceeded_v1(p_company_id,customer,p_period_month,previous.id,p_result->'lines') THEN$new$;
BEGIN
 IF cardinality(string_to_array(body,old_test)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'production_vat_limit_source_changed'; END IF;
 EXECUTE replace(body,old_test,new_test);
END $migration$;
COMMIT;
