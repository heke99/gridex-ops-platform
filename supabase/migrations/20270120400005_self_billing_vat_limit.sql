-- r4456: NY.65. Recheck the same sales at issue time under the customer lock.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
 body text:=pg_get_functiondef('public.ediel_issue_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure);
 old_test text:=$old$IF s.result->'lines' @> '[{"vatStatus":"exempt"}]' AND EXISTS (
   SELECT FROM gridex_production_settings.compensation_statements x
   WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id
    AND left(x.period_month,4)::int BETWEEN left(s.period_month,4)::int-2 AND left(s.period_month,4)::int
    AND NOT x.holds @> '[{"code":"legacy_underlay_exists"}]'
    AND NOT EXISTS (SELECT FROM gridex_production_settings.compensation_statements child
     WHERE child.company_id=p_company_id AND child.supersedes_id=x.id)
   GROUP BY left(x.period_month,4) HAVING sum(x.amount_ore)>12000000)$old$;
 new_test text:=$new$IF gridex_production_settings.vat_limit_exceeded_v1(p_company_id,p_customer_id,s.period_month,s.id,s.result->'lines')$new$;
BEGIN
 IF cardinality(string_to_array(body,old_test)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'self_billing_vat_limit_source_changed'; END IF;
 EXECUTE replace(body,old_test,new_test);
END $migration$;
COMMIT;
