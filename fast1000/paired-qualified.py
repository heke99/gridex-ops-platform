"""Private differential phase, only for a later isolated regression if the coordinator chooses."""
from pathlib import Path
import hashlib,re
text=Path('qualified.sql').read_text()
assert hashlib.sha256(text.encode()).hexdigest()=='41780e908425ba2b11c10d25481648ba78bdf36044b1ceb98098a68419654a57'
out="""-- NOT a migration. Compare original and optimized source readers on the same isolated fixture.
-- This phase repeats all expensive old calls and is not a timing test.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
END $guard$;
"""
for name,arg in [('route_source_v1','rid'),('current_el_actor_source_v1','p_actor_id')]:
 schema='gridex_registry_import.'
 old=schema+'batch_'+name
 ref=schema+name
 base=schema+'pair_'+name
 pos=text.index('CREATE FUNCTION '+old+'(')
 source=text[pos:text.index('END$_$;',pos)+7]
 assert source.endswith('END$_$;')
 signature='(uuid,jsonb)'
 original_body=source.split('$_$')[1]
 digest=hashlib.sha256(original_body.encode()).hexdigest()
 out+="""
DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='%s'::regprocedure)
      IS DISTINCT FROM '%s' THEN RAISE EXCEPTION 'comparison_source_changed'; END IF;
END $guard$;
"""%(old+signature,digest)
 out+=source.replace('CREATE FUNCTION '+old+'(','CREATE FUNCTION '+base+'(')+'\n'
 out+=f"""REVOKE ALL ON FUNCTION {base}{signature} FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION {old}({arg} uuid,p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $compare$
DECLARE expected jsonb; actual jsonb;
BEGIN
 expected:={ref}({arg});
 actual:={base}({arg},p_scope);
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'comparison_failed_{name}' USING ERRCODE='GX999'; END IF;
 RETURN actual;
END $compare$;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid IN ('{old}{signature}'::regprocedure,'{base}{signature}'::regprocedure)
    AND (a.grantee<>p.proowner OR p.prosecdef))
 THEN RAISE EXCEPTION 'private_scope_required'; END IF;
END $acl$;
"""
Path('paired-qualified.sql').write_text(out+'COMMIT;\n')
