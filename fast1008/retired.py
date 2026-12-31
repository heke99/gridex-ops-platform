"""Generate an optional isolated model. Do not execute SQL."""
from pathlib import Path
import hashlib
assert __debug__
def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()
raw=Path('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes().decode('utf8')
assert sha(raw)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
fn='gridex_registry_import.retired_el_route_v1'
key='CREATE FUNCTION '+fn+'(r public.platform_actor_routes) RETURNS boolean'
assert raw.count(key)==1
source=raw[raw.index(key):].split('$$;',1)[0]
body=source.split('$$')[1]
assert body.startswith('\n SELECT EXISTS(') and body.endswith('\n )\n')
predicate="""r.registry_market='EL' AND r.environment='production'
     AND NOT r.auto_send_allowed AND NOT r.is_verified AND r.status='needs_review'"""
assert body.count(predicate)==1
sig=fn+'(public.platform_actor_routes)'
sql=f"""-- Optional isolated benchmark, no persistent changes outside disposable PG.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE x regprocedure:='{sig}'::regprocedure;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_language l ON p.prolang=l.oid WHERE p.oid=x
  AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='{sha(body)}'
  AND p.provolatile='s' AND l.lanname='sql' AND NOT p.prosecdef)
  OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x AND a.grantee<>p.proowner)
  THEN RAISE EXCEPTION 'private_frozen_retired_required'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION {fn}(r public.platform_actor_routes) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF ({predicate}) IS NOT TRUE THEN
  RETURN false;
 END IF;
 RETURN {body.strip()[7:]};
END
$$;
COMMIT;
"""
assert (' RETURN '+body.strip()[7:]+';') in sql
assert sql.count(predicate)==2
Path('retired.sql').write_text(sql)
print('prosrc',sha(body))
print('retired.sql',sha(sql))
