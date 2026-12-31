-- No GRANT, role grants, superusers or impersonation of existing users.
-- Use the same two independent permission rows as the invoice-chain fixture.
do $fixture$
declare
 co constant uuid:='10610000-0000-4000-8000-000000000001';
 a uuid;
 k text;
 addr text;
begin
 foreach k in array array['billing_underlay.write','billing_adjustment.full_credit_decide'] loop
  a:=gen_random_uuid(); addr:=a::text||'@credit1119.invalid';
  insert into auth.users(id,email,email_confirmed_at) values(a,addr,now());
  insert into public.user_profiles(id,email,full_name,user_status) values(a,addr,'Prov 1119','active');
  insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
  values(co,a,'member','active',true,now());
  insert into public.permissions(key,name,is_active) values(k,k,true) on conflict(key) do nothing;
  insert into public.user_permissions(company_id,user_id,permission_id) select co,a,id from public.permissions where key=k;
  if public.gridex_actor_has_company_permission(a,co,k) is not true then raise exception 'credit1119_permission_%',k; end if;
  perform set_config(case when k='billing_underlay.write' then 'credit1119.operator' else 'credit1119.finance' end,a::text,true);
 end loop;
 if public.gridex_actor_has_company_permission(current_setting('credit1119.operator')::uuid,co,'billing_adjustment.full_credit_decide') is not false
 or public.gridex_actor_has_company_permission(current_setting('credit1119.finance')::uuid,co,'billing_underlay.write') is not false
 then raise exception 'credit1119_permission_overlap'; end if;
end $fixture$;
set local request.jwt.claim.role='service_role';
set local request.jwt.claims='{"role":"service_role"}';
