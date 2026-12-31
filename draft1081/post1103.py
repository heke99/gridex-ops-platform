from pathlib import Path as P
s=P("trigger.sql").read_text()
assert s.count(" raise notice 'PASS stable version")==1
cases="""
 declare d gridex_first_z03.decisions; t public.customer_contracts;
 begin
 d.company_id:=co;d.customer_id:=u;d.contract_id:=k;
 d.binding_id:=b;d.actor_user_id:='10970000-0000-4000-8000-000000000003';
 d.reviewed_version_hash:=decode(current_setting('draft1081.prior'),'hex');d.reviewed_display_hash:=sha256('simulated view');
 if gridex_first_z03.selected_version_v1(r,d) is not true then raise exception 'post-sign mismatch';end if;
 if gridex_first_z03.allows_v1(r,null) is not false then raise exception 'unexpected access';end if;
 t:=r;t.customer_id:=co;
 if gridex_first_z03.selected_version_v1(t,d) is not false then raise exception 'wrong customer';end if;
 d.reviewed_display_hash:=null;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'missing display';end if;
 d.reviewed_display_hash:=sha256('simulated view');
 d.reviewed_version_hash:=sha256('changed version');
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'wrong version';end if;
 d.reviewed_version_hash:=h;
 update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp() where id=b and company_id=co;
 if gridex_first_z03.selected_version_v1(r,d) is not false then raise exception 'revoked';end if;
 if exists(select from gridex_first_z03.decisions) then raise exception 'saved';end if;
 raise notice 'PASS reread after signature, wrong customer, missing display, wrong hash and revoked assignment held, no decision or dispatch';
 end;
"""
s=s.replace(" raise notice 'PASS stable version",cases+" raise notice 'PASS stable version").replace('no owner binding or release','no active owner or release')
assert s.count("'ops_online_poa_v1','Z03',ans")==1
orig="activation,activation,activation,'specific_date',\n   NULL,'internal_offer_switch'"
assert s.count(orig)==1
early=s.replace(orig,"activation,activation,activation,'earliest_possible',\n   activation,'internal_offer_switch'")
def choice(t):return t.replace("'ops_online_poa_v1','Z03',ans","'ops_online_poa_v1','Z04',ans")
P('post1103.sql').write_text('\n'.join([s,choice(s),early,choice(early)]))
