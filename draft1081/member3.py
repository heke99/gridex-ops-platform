from pathlib import Path as P
s=P("member2.sql").read_text()
x=P('v2joined.sql').read_text()
a=x.index('set local search_path=pg_catalog;')
b=x.index('do $checks$')
sql=x[a:b]
assert 'commit;' not in sql and 'create function gridex_first_z03.accept_version_v1' in sql
anchor='DO $mock$'
s=s.replace(anchor,sql+'\n'+anchor)
before=""" if exists(select from gridex_first_z03.current_owner_v1(c)) then raise exception 'nonlive owner accepted';end if;"""
assert s.count(before)==1
s=s.replace(before,before+"""
 declare old_id uuid;u uuid;view jsonb;
 begin
  select id,customer_id into strict old_id,u from public.customer_contracts where company_id=c;
  begin
   perform public.gridex_confirm_first_z03_v1(c,b,u,old_id,true);
   raise exception 'old five-argument method accepted frozen company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_z03_access_denied' then raise;end if;
  end;
  begin
   view:=gridex_first_z03.version_preview_v1(c,b,u,old_id);
   raise exception 'reviewed an unapproved company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_review_denied' then raise;end if;
  end;
  begin
   perform gridex_first_z03.accept_version_v1(c,b,u,old_id,repeat('0',64),true);
   raise exception 'new method accepted a frozen company';
  exception when insufficient_privilege then
    if sqlerrm<>'first_z03_access_denied' then raise;end if;
  end;
  if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected choice'; end if;
  raise notice 'PASS old route, preview and strict route all stopped for nonlive company despite valid membership and session';
 end;
""")
P('member3.sql').write_text(s)
