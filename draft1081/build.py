from pathlib import Path as P
from hashlib import sha256
j=P.cwd().parent
def read(n,h):
 f=(j/n).read_bytes()
 assert sha256(f).hexdigest()==h,n
 return f.decode()
f=read('linked1070/enriched.sql','ea766fd7161b57ef85298785c38395b1b7c7621b8eb7be0be5f6d9c5de3f5234')
v=read('chain1080/private.sql','15054daa542bdd6b23f940d7d5c70540658efdda59e878c7e80c03a81751e035')
assert v.count('begin;')==v.count('commit;')==1
boundary=P('../pg1075/boundary.sql').read_text()
init=f[:f.index('DO $enrich1067$')]+boundary+v.split('begin;')[1].split('commit;')[0]
init+="""
do $a$
declare i int; r text; f record;
begin
 i:=0;
 for f in select p.oid,p.prosecdef from pg_proc p where p.pronamespace='gridex_first_z03'::regnamespace and p.proname in ('version_basis_v1','version_signature_v1','version_stage_v1') loop
  i:=i+1;
  foreach r in array array['anon','authenticated','service_role'] loop
   if f.prosecdef or has_function_privilege(r,f.oid,'execute') then raise exception 'unexpected access';end if;
  end loop;
 end loop;
 if i<>3 then raise exception 'missing';end if;
end $a$;
"""
check="""
do $check$
declare
 co uuid:='10610000-0000-4000-8000-000000000001';u uuid:='10610000-0000-4000-8000-000000000002';
 b uuid:='10610000-0000-4000-8000-000000000099';k uuid:='10640000-0000-4000-8000-000000000007';
 h bytea; r public.customer_contracts; sig bytea;
begin
 select * into strict r from public.customer_contracts c where c.id=k and c.customer_id=u and c.company_id=co;
 h:=gridex_first_z03.version_basis_v1(co,b,u,k);
 sig:=gridex_first_z03.version_signature_v1(co,b,u,k,coalesce(h,sha256('wrong')));
 if gridex_first_z03.version_stage_v1(co,b,u,k,coalesce(h,sha256('wrong'))) is not null then raise exception 'unbound stage';end if;
 if h is not null or sig is not null then raise exception 'unmarked input';end if;
 raise notice 'PASS test meter held, active owner unavailable';
end $check$;
"""
final="rollback;select count(*)=0 from pg_proc where pronamespace='gridex_first_z03'::regnamespace and proname in ('version_basis_v1','version_signature_v1','version_stage_v1');"
q=init+f[f.index('DO $enrich1067$'):f.index("SELECT 'synthetic-only'")]+check+final
P('first.sql').write_text(q)
