from pathlib import Path
import hashlib, re
sources=[]
for num in [79287,79288]:
    s=next(Path('../renumber1033').glob('*'+str(num)+'*.sql')).read_text()
    for name,args in {'gridex_contract_source_intake.facts_v1':'public.customer_contracts','gridex_contract_source_intake.bound_v1':'public.customer_contracts,text','gridex_first_z03.source_v1':'public.customer_contracts,uuid','gridex_first_z03.current_owner_v1':'uuid','gridex_first_z03.allows_v1':'public.customer_contracts,uuid','gridex_first_z03.before_contract_v1':''}.items():
        m=re.search(r'create function '+re.escape(name)+r'\(.*?\bas \$\$(.*?)\$\$;',s,re.I|re.S)
        if m:
            sources.append("    ('"+name+"("+args+")'::regprocedure,'"+hashlib.sha256(m[1].encode()).hexdigest()+"')")
assert len(sources)==6
print("""-- Local candidate only. No call site, API grant, row mutation or transport.
begin;
set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
"""+",\n".join(sources)+"""
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) or not exists (
   select from pg_proc where oid='public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure
    and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9fc3d3886e9fdd591efe97e49eaff3d143def4603150e9266b77d165464c4bef'
 ) then raise exception 'first_version_source_changed' using errcode='55000'; end if;
end $guard$;
""")
