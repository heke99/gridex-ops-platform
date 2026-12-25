-- PB.06. Select versions for the original delivery, not the first day of a later billing month.
-- Keep the mandate independent from the audience for a price change.
BEGIN;
SET LOCAL check_function_bodies = on;
DO $migration$
DECLARE
 body text := pg_get_functiondef('gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)'::regprocedure);
 needle text := 'FILTER (WHERE t.kind=CASE WHEN p.agreement IS NOT NULL';
 replacement text := $filter$FILTER (WHERE (
      t.notice_scope IS NULL OR t.notice_scope='consumer'
      OR EXISTS (
       SELECT FROM public.customer_supply_periods original
       JOIN public.customers owner ON owner.company_id=original.company_id AND owner.id=original.customer_id
       WHERE original.company_id=p_company_id AND original.customer_id=p.customer_id AND original.id=p.id
         AND (t.valid_from<=coalesce(original.actual_start_date,original.start_date)
          OR (t.notice_scope='business' AND owner.customer_type='business'))
      )
    ) AND t.kind=CASE WHEN p.agreement IS NOT NULL$filter$;
BEGIN
 IF array_length(string_to_array(body,needle),1) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'production_term_selection_source_changed';
 END IF;
 EXECUTE replace(body,needle,replacement);
END $migration$;
COMMIT;
