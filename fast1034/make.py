from pathlib import Path as P
import re,hashlib
assert __debug__
PARENT=P('../batch1030')
def sha(text): return hashlib.sha256(text.encode()).hexdigest()
def read(file,h):
 text=file.read_bytes().decode()
 assert sha(text)==h
 return text
def rep(s,a,b,c=1):
 assert s.count(a)==c,a
 return s.replace(a,b)
base=read(PARENT/'guarded.sql','861f7cf1a49a64056f85987b19dcebd1a7cd0070102cb898cdf3bd7737e23f7d')
defs=dict(x.split('\t') for x in read(PARENT/'defs.tsv','a7d2175220f1ef179ea0994fb0e0540062160609143e49f24ae5a8f26440430f').splitlines())
schema=read(P('/tmp/gridex-maintenance870/supabase/schema.sql'),'e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
def body(text,name):
 m=re.search(r'CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.'+name+r'\(',text)
 start=text[m.end():]
 delim=re.search(r'\bAS (\$[a-z_]*\$)',start)[1]
 return start.split(delim)[1]
assert all(sha(body(base,n))==h for n,h in defs.items())
specs=[
 ('gridex_ediel_readiness.verified_grid_owner_family_v1','public.actor_readiness_status,uuid,text',4),
 ('gridex_registry_import.verified_grid_owner_group_v1','public.grid_owners',2),
 ('gridex_registry_import.route_tuple_v1','public.platform_actor_routes',2)]
new=[];guard=[];functions=[];names=[]
lo=base.index('CREATE FUNCTION gridex_registry_import.batch_route_source_v1')
hi=base.index('CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1')
inner=base[lo:hi]
for full,args,num in specs:
 query=schema.split('CREATE FUNCTION '+full+'(')
 assert len(query)==2
 pre,expression,rest=query[1].split('$$',2)
 m=re.fullmatch(r'([^\n]+)\) RETURNS (boolean|jsonb)\n    LANGUAGE sql (STABLE|IMMUTABLE)\n    SET search_path TO \'pg_catalog\'\n    AS ',pre)
 params,out,mode=m.groups()
 assert ','.join(col.split(' ')[1] for col in params.split(', '))==args
 assert expression.strip().startswith('SELECT ') and ';' not in expression
 name='batch_plan_'+full.split('.')[1]
 names.append(name)
 target='gridex_registry_import.'+name
 expr=expression.strip()[7:]
 assert expr
 # One inherited SQL SELECT expression. Keep its GUC, volatility, type and NULL behavior.
 payload='\nBEGIN\n RETURN '+expr+';\nEND\n'
 functions.append(f"""CREATE FUNCTION {target}({params}) RETURNS {out}
 LANGUAGE plpgsql {mode} SECURITY INVOKER SET search_path TO 'pg_catalog' AS $plan${payload}$plan$;
REVOKE ALL ON FUNCTION {target}({args}) FROM PUBLIC,anon,authenticated,service_role;""")
 guard.append(f"('{full}({args})'::regprocedure,'{mode[0].lower()}','{out}'::regtype,'{sha(expression)}')")
 guard.append(f"('{target}({args})'::regprocedure,'{mode[0].lower()}','{out}'::regtype,'{sha(payload)}')")
 inner=rep(inner,full+'(',target+'(',num)
 new.append((name,sha(payload)))
guard_sql=""" IF EXISTS (SELECT FROM (VALUES
   """+',\n   '.join(guard)+"""
 ) expected(proc,volatility,ret,digest) LEFT JOIN pg_catalog.pg_proc plan_fn ON plan_fn.oid=expected.proc
 WHERE (plan_fn.provolatile::text=expected.volatility AND plan_fn.prorettype=expected.ret
    AND NOT plan_fn.proisstrict AND NOT plan_fn.prosecdef AND NOT plan_fn.proretset
    AND plan_fn.proconfig=ARRAY['search_path=pg_catalog']::text[]
    AND pg_catalog.has_function_privilege(plan_fn.oid,'execute')
    AND encode(sha256(convert_to(plan_fn.prosrc,'UTF8')),'hex')=expected.digest) IS NOT TRUE)
 THEN RAISE EXCEPTION 'batch_plan_source_required'; END IF;"""
# No narrowing to g.id. All matching owner rows must be processed and still counted.
# The ELSE branch requires a.id=p_actor_id=ready.platform_market_actor_id and a.id not null.
begin=inner.index(' WITH scoped AS (')
end=inner.index(' GET DIAGNOSTICS ready_refresh_count',begin)
check=inner[begin:end]
check=rep(check,"""  FROM public.grid_owners fresh_g JOIN pg_catalog.unnest(ARRAY[ready]::public.actor_readiness_status[]) fresh_r ON fresh_r.platform_market_actor_id=fresh_g.platform_market_actor_id
  JOIN public.platform_market_actors fresh_a ON fresh_a.id=fresh_r.platform_market_actor_id""",
"""  FROM public.grid_owners fresh_g
  JOIN public.platform_market_actors fresh_a ON fresh_a.id=fresh_g.platform_market_actor_id""")
check=rep(check,"""  WHERE fresh_g.company_id IS NULL AND fresh_g.environment='production' AND (p_actor_id IS NULL OR fresh_a.id=p_actor_id)""",
"""  WHERE fresh_g.company_id IS NULL AND fresh_g.environment='production'
    AND fresh_g.platform_market_actor_id=p_actor_id AND fresh_a.id=p_actor_id
    AND fresh_g.platform_market_actor_id=ready.platform_market_actor_id""")
check=rep(check,'WHERE t.actor_id=fresh_a.id AND t.status=', 'WHERE t.actor_id=p_actor_id AND t.actor_id=fresh_a.id AND t.status=')
check=rep(check,'WHERE fresh_r.id=fresh_g.id AND fresh_g.company_id IS NULL', 'WHERE fresh_r.id=fresh_g.id AND fresh_g.platform_market_actor_id=p_actor_id AND fresh_g.company_id IS NULL')
x=check.index(' ), checked AS (')
check=check[:x].replace('fresh_r','ready')+check[x:]
inner=inner[:begin]+check+inner[end:]
# The private callers receive the exact same row, duplicate and role checks. Preserve all DML, role checks and locks.
core=base[:lo]+'\n\n'.join(functions)+'\n\nDO $plans$ BEGIN\n'+guard_sql+'\nEND $plans$;\n\n'+inner+base[hi:]
pinpoint=' SELECT x.* INTO b FROM gridex_registry_import.batches x'
core=rep(core,pinpoint,guard_sql+'\n'+pinpoint)
core=rep(core,"    AND p.proname IN ('historical_owner_roles_v1'", "    AND p.proname IN ("+','.join("'"+n+"'" for n in names)+",\n     'historical_owner_roles_v1'")
assert core.count('CREATE FUNCTION ')==12 and core.count('REVOKE ALL ON FUNCTION')==12
for n,h in new: assert sha(body(core,n))==h
for text in ['public.canonical_actor_is_platform_admin','FOR UPDATE','FOR SHARE','LOCK TABLE','statement_timeout','lock_timeout','gridex_registry_import.lock_import_graph_v1()','auto_send_allowed','SECURITY DEFINER','UPDATE public.','INSERT INTO public.','DELETE FROM public.']:
 assert core.count(text)==base.count(text),text
new_defs={n:sha(body(core,n)) for n in list(defs)+names}
assert {n for n in defs if new_defs[n]!=defs[n]}=={'batch_route_source_v1','batch_ediel_verify_registry_grid_owner_v1','reviewed_owners_with_history_v1'}
assert len(new_defs)==16
P('guarded.sql').write_text(core)
P('defs.tsv').write_text(''.join(n+'\t'+h+'\n' for n,h in sorted(new_defs.items())))
P('args').write_text('fast1034/guarded.sql@'+sha(core)+' identity1006/declared.sql@10f47ad273c4386a4ea7fca87ee8a42504e74e70f2a421120a61cca1905d74fe')
print(sha(core),len(new_defs))
