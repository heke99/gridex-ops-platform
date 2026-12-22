-- OPS-1711-45: a group of older definitively blocked switches must not crowd out a later due switch
-- of another company, held work is reported, and a changed request becomes eligible again.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

alter table public.supplier_switch_requests disable trigger all;
set local session_replication_role = replica;
insert into public.companies(id, name) values
  ('00000000-0000-4000-8000-00000000a0a0', 'OPS-45 A'), ('00000000-0000-4000-8000-00000000b0b0', 'OPS-45 B');
set local session_replication_role = origin;
insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, status, inbound_z04_message_id, confirmed_start_date, created_at)
select gen_random_uuid(), '00000000-0000-4000-8000-00000000a0a0', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Syntetisk leverantör A', 'accepted', gen_random_uuid(), date '2026-01-01' + g, now()
from generate_series(1, 50) g;
insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, status, inbound_z04_message_id, confirmed_start_date, created_at)
values ('00000000-0000-4000-8000-0000000b0001', '00000000-0000-4000-8000-00000000b0b0', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Syntetisk leverantör B', 'accepted', gen_random_uuid(), date '2026-06-01', now());

-- Finite stand-in for the activation step (rolled back): A is definitively blocked; B activates.
create or replace function public.gridex_finalize_supplier_switch_activation(p_company_id uuid, p_request_id uuid, p_actor_user_id uuid) returns jsonb
language plpgsql security definer set search_path to '' as $f$
begin
  if p_company_id = '00000000-0000-4000-8000-00000000a0a0' then
    return jsonb_build_object('status', 'blocked', 'reason_code', 'site_closed');
  end if;
  update public.supplier_switch_requests set status = 'completed' where id = p_request_id;
  return jsonb_build_object('status', 'activated');
end $f$;

create temp table run1 as select public.gridex_process_ready_supplier_switch_activations('00000000-0000-4000-8000-0000000000ff', 50) r;
select is((select r->>'activated' from run1), '1', 'the later company-B switch is activated in the first run');
select is((select r->>'blocked' from run1), '49', 'the run is shared with the blocked company-A group');
select is((select status from public.supplier_switch_requests where id = '00000000-0000-4000-8000-0000000b0001'), 'completed', 'B is completed');

create temp table run2 as select public.gridex_process_ready_supplier_switch_activations('00000000-0000-4000-8000-0000000000ff', 50) r;
select is((select r->>'scanned' from run2), '1', 'blocked requests held for review leave the runnable selection');
select is((select r->>'held' from run2), '49', 'held work is reported');
select is((select r->>'oldestDueDate' from run2), '2026-01-02', 'the oldest due date is reported');

update public.supplier_switch_requests set metadata = coalesce(metadata, '{}'::jsonb) || '{"ops45": 1}'::jsonb
where id = (select id from public.supplier_switch_requests where company_id = '00000000-0000-4000-8000-00000000a0a0' order by confirmed_start_date limit 1);
create temp table run3 as select public.gridex_process_ready_supplier_switch_activations('00000000-0000-4000-8000-0000000000ff', 50) r;
select is((select r->>'scanned' from run3), '1', 'a changed request is eligible again before its hold expires');

select is(
  (select has_table_privilege('service_role', 'gridex_switch_activation_sweep.holds', 'select')), false,
  'the hold table is private to the sweep');

select * from finish();
rollback;
