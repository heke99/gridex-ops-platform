-- One definition of consumer for the database. The electricity law (1 kap. ellagen 1997:857, 1 kap. elmarknadslagen
-- 2026:1281) and the contract terms law say: a natural person who gets the electricity mainly for purposes outside business.
-- An association is a legal person and therefore never a consumer. An unknown customer type keeps the consumer's protection.
-- TypeScript twin: lib/customers/consumer.ts.
begin;
set local lock_timeout = '5s';

create function public.gridex_customer_type_is_consumer_v1(p_customer_type text) returns boolean
language sql immutable parallel safe set search_path = pg_catalog as $body$
  select coalesce(p_customer_type not in ('business', 'association'), true)
$body$;
revoke all on function public.gridex_customer_type_is_consumer_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_customer_type_is_consumer_v1(text) to service_role;

-- Payment period and the move to the 28th (point 4.1 in the industry's consumer terms). An unknown customer is protected.
create or replace function gridex_invoice_groups.customer_is_consumer_v1(p_company uuid, p_customer uuid) returns boolean
language sql stable security definer set search_path = pg_catalog as $body$
  select coalesce((select public.gridex_customer_type_is_consumer_v1(c.customer_type) from public.customers c
                   where c.company_id = p_company and c.id = p_customer), true)
$body$;

-- The two bodies below are the current ones with only the consumer test replaced.
do $patch$
declare
  v_target record;
  v_body text;
begin
  for v_target in select * from (values
    ('public.gridex_invoice_cadence_candidates_v1(uuid,date)',
     'customer.customer_type is distinct from ''business'' as consumer',
     'public.gridex_customer_type_is_consumer_v1(customer.customer_type) as consumer'),
    ('public.gridex_contract_price_change_notice_guard_v1()',
     'select coalesce(cu.customer_type, ''private'') <> ''business'' into v_consumer',
     'select public.gridex_customer_type_is_consumer_v1(cu.customer_type) into v_consumer')) t(signature, old_text, new_text)
  loop
    v_body := pg_get_functiondef(v_target.signature::regprocedure);
    if (length(v_body) - length(replace(v_body, v_target.old_text, ''))) <> length(v_target.old_text) then
      raise exception 'consumer_definition_source_mismatch: %', v_target.signature using errcode = '55000';
    end if;
    execute replace(v_body, v_target.old_text, v_target.new_text);
  end loop;
end
$patch$;
commit;
