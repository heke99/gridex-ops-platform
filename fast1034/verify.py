from pathlib import Path as P
from itertools import product
from hashlib import sha256
import re
assert __debug__
sql=P('guarded.sql').read_bytes().decode()
assert sha256(sql.encode()).hexdigest()=='3487357b4c6d5628b497dd73c013670f876c369c337e68955ae2aee4bc60ae58'
before=P('../batch1030/guarded.sql').read_bytes().decode()
schema=P('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes().decode()
# Require exact SQL expression. No different use of NULL, row casts or volatile changes.
for name in ['verified_grid_owner_family_v1','verified_grid_owner_group_v1','route_tuple_v1']:
 src=re.search(r'CREATE FUNCTION [a-z_]+\.'+name+r'\([^\n]+\n    LANGUAGE sql (\w+)\n    SET search_path TO .pg_catalog.\n    AS \$\$\s*SELECT (.*?)\s*\$\$;',schema,re.S)
 dst=re.search(r'CREATE FUNCTION gridex_registry_import\.batch_plan_'+name+r'\([^\n]+\n LANGUAGE plpgsql (\w+) SECURITY INVOKER SET search_path TO .pg_catalog. AS \$plan\$\nBEGIN\n RETURN (.*?);\nEND\n\$plan\$;',sql,re.S)
 assert src and dst and src.groups()==dst.groups()
 print(name,'exact',src[1])
# Every check executed on authority, locks, stored history and settings identical.
for expr in [r'.*canonical_actor_is_platform_admin.*',r'.*(?:FOR (?:SHARE|UPDATE)|LOCK TABLE|advisory_xact_lock|lock_(?:import|current)_graph).*',
             r'.*(?:auto_send_allowed|SET lock_timeout|statement_timeout|actor_registry_status|p_apply|RAISE EXCEPTION).*']:
 prev=re.findall(expr,before); curr=re.findall(expr,sql)
 curr=[x for x in curr if 'batch_plan_source_required' not in x]
 assert prev==curr,(expr,len(prev),len(curr))
 print('ordered retained',len(prev))
# Enumerate ELSE only. SQL AND / joins include TRUE only. Multiple matched rows still counted.
cases=0
def eq(a,b): return a is not None and b is not None and a==b
for a,ready,p,g,actor,path in product((None,1,2),repeat=6):
 if a is None or ready!=a or a!=p:continue
 cases+=1
 old=eq(ready,g) and eq(actor,ready) and (p is None or eq(actor,p))
 new=eq(actor,g) and eq(g,p) and eq(actor,p) and eq(g,ready)
 assert old==new
 assert (old and eq(actor,path))==(new and eq(actor,path) and eq(path,p))
print('matched join cases with nulls',cases)
