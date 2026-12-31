from pathlib import Path as P
s=P("change.sql").read_text()
assert s.count("when others then raise notice 'CHECK ")==12
s=s.replace("raise notice 'FAILED ","raise exception 'FAILED ").replace("raise notice 'NO TARGET ","raise exception 'NO TARGET ")
for k,attr in [('terms','terms_version'),('price','price_plan_version_id'),('expiry','ends_at')]:
 pre=f"when others then raise notice 'CHECK {k} % %',sqlstate,left(sqlerrm,80);"
 assert s.count(pre)==1
 s=s.replace(pre,f"when sqlstate '55000' then if sqlerrm is distinct from 'signed_customer_contract_immutable:{attr}' then raise; end if;raise notice 'STOP immutable {k}';")
 sig=f"raise notice 'STOP {k}';"
 assert s.count(sig)==1
 s=s.replace(sig,f"raise exception 'missing immutability for {k}';")
s='\n'.join(x for x in s.splitlines() if not x.startswith(" when others then raise notice 'CHECK "))
assert s.count("raise notice 'STOP ")==12
s=s.replace(" raise notice 'PASS stable", """ if exists(select from public.ediel_outbox) or exists(select from public.tenant_email_outbox) or exists(select from public.manual_email_outbox) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected effects';end if;
 raise notice 'PASS stable""")
s=s.replace('rollback;select count(*)=0 from pg_proc','rollback;select 1/((count(*)=0)::int) from pg_proc')
P("strict.sql").write_text(s)
