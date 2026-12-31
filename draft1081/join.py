from pathlib import Path as P
import hashlib,sys,re
base=P('strict.sql').read_text()
x=P('../chain1086/'+sys.argv[1]+'.sql').read_bytes()
assert hashlib.sha256(x).hexdigest()==sys.argv[2]
src=x.decode().split('begin;',1)[1].rsplit('commit;',1)[0]
assert not re.search(r'(?im)^\s*(begin;|commit;|rollback;|grant |\\)',src)
check="""
do $checks$
declare co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 n int;
begin
 select count(*) into n from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_preview_v1','version_material_v1','bind_review_v1','accept_version_v1','selected_version_v1')
 and not exists(select from (values('anon'),('authenticated'),('service_role')) a(r) where has_function_privilege(a.r,pg_proc.oid,'execute'));
 if n<>5 then raise exception 'unexpected access %',n;end if;
 begin
  perform gridex_first_z03.version_preview_v1(co,b,u,k);
  raise exception 'unexpected preview';
 exception when insufficient_privilege then null;
 end;
 begin
  perform gridex_first_z03.accept_version_v1(co,b,u,k,repeat('0',64),true);
  raise exception 'unexpected version';
 exception when insufficient_privilege then null;
 end;
 if exists(select from gridex_first_z03.decisions) then raise exception 'unexpected decision';end if;
 raise notice 'PASS 5 private functions and two rejected reads, no decision';
end $checks$;
"""
s=base.replace("DO $enrich1067$",src+check+"DO $enrich1067$")
assert s.count("do $checks$")==1
P(sys.argv[3]+'.sql').write_text(s)
