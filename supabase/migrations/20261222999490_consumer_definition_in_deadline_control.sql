-- 20261222998200 rebuilt the invoice interval control and brought back the old consumer test, so an association was a
-- consumer again there. The body is the current one with only the consumer test replaced (the definition: 20261222996000).
begin;
set local lock_timeout = '5s';
do $patch$
declare
  v_body text := pg_get_functiondef('public.gridex_invoice_cadence_candidates_v1(uuid,date)'::regprocedure);
  v_old constant text := 'customer.customer_type is distinct from ''business'' as consumer';
begin
  if (length(v_body) - length(replace(v_body, v_old, ''))) <> length(v_old) then
    raise exception 'consumer_definition_source_mismatch' using errcode = '55000';
  end if;
  execute replace(v_body, v_old, 'public.gridex_customer_type_is_consumer_v1(customer.customer_type) as consumer');
end
$patch$;
commit;
