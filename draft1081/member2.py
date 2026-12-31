from pathlib import Path as P
s=P("member.sql").read_text()
k=" update public.company_memberships set is_active=false,status='suspended',suspended_at=clock_timestamp() where id=m;"
assert s.count(k)==1
s=s.replace(k,"""
 begin
"""+k+"""
  raise exception 'expected last owner stop';
 exception when raise_exception then
  if sqlerrm<>'last_functioning_owner_cannot_be_removed_or_downgraded' then raise; end if;
 end;
 if (select revoked_at from gridex_first_z03.owner_bindings where id=b) is not null then raise exception 'partial revoke';end if;
 raise notice 'PASS sole functioning owner protected';
 declare alt uuid:=gen_random_uuid();addr text:=alt::text||'@example.invalid';
 begin
  insert into auth.users(id,email,email_confirmed_at) values(alt,addr,now());
  insert into public.user_profiles(id,email,full_name,user_status) values(alt,addr,'Synthetic 1109','active');
  insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
  values(c,alt,'owner','active',true,now());
 end;
"""+k)
P('member2.sql').write_text(s)
