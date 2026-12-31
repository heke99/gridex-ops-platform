from pathlib import Path as P
s=P("v2joined.sql").read_text()
fn="""
-- Observer on one frozen synthetic contract only. Never return different data.
create function pg_temp.observe_contract() returns trigger language plpgsql set search_path=pg_catalog as $probe$
declare d gridex_first_z03.decisions; t public.customer_contracts;
begin
 if new.id<>'10640000-0000-4000-8000-000000000007' or old.signed_at is not null or new.signed_at is null then return new;end if;
 if not exists(select from public.companies where id=new.company_id and outbound_frozen and operating_environment='test' and not live_ediel_enabled and not ediel_production_enabled)
  or exists(select from gridex_first_z03.decisions) then raise exception 'not an isolated fixture';end if;
 d.company_id:=old.company_id;d.customer_id:=old.customer_id;d.contract_id:=old.id;
 d.binding_id:='10610000-0000-4000-8000-000000000099';d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex'); d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(old,d) is not true then raise exception 'initial mismatch';end if;
 if gridex_first_z03.selected_version_v1(new,d) is not true then raise exception 'signature mismatch';end if;
 t:=new; t.terms_version:='changed';if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'terms';end if;
 t:=new; t.customer_id:=old.company_id;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'customer';end if;
 t:=new; t.expected_start_at:=new.starts_at+1;if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'start';end if;
 t:=new; t.tenant_communication_snapshot_sha256:=repeat('1',64);if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'snapshot';end if;
 d.reviewed_version_hash:=null; if gridex_first_z03.selected_version_v1(new,d) is not false then raise exception 'legacy';end if;
 perform set_config('draft1081.observed','ok',true);
 raise notice 'PASS before trigger compares real OLD and NEW, rejects five changes and stores no decision';
 return new;
end $probe$;
create trigger first_z03_before_contract_proof before update on public.customer_contracts for each row execute function pg_temp.observe_contract();
"""
s=s.replace('\nDO $fixture$',fn+'DO $fixture$')
k=" perform set_config('draft1081.prior'"
s=s.replace(k,"""
 insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values('10610000-0000-4000-8000-000000000099',co,gen_random_uuid(),'10970000-0000-4000-8000-000000000003',now(),now(),gen_random_uuid(),gen_random_uuid());
 if exists(select from gridex_first_z03.current_owner_v1(co)) then raise exception 'unexpected live owner';end if;
"""+k)
s=s.replace(' if h is null or octet_length(h)<>32 then raise exception',""" if current_setting('draft1081.observed',true) is distinct from 'ok' then raise exception 'missed trigger';end if;
 if h is null or octet_length(h)<>32 then raise exception""")
assert s.count('missed trigger')==1 and s.count('pg_temp.observe_contract')==2
P('trigger.sql').write_text(s)
