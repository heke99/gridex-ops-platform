"""Private correctness/performance fixture. SQL generation only."""
import hashlib
from pathlib import Path
assert __debug__
def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()
def get(path,pin):
    body=Path(path).read_bytes().decode('utf8')
    assert sha(body)==pin
    return body
qualified=get('../fast1000/qualified.sql','41780e908425ba2b11c10d25481648ba78bdf36044b1ceb98098a68419654a57')
readiness=get('../readiness1000/model.sql','8e06c39fa954c37b01630c8f163edf4edd2a9fa5a41e5f208f46711df24a9a8b')
assert readiness.count('owner_name_key:=public.gridex_grid_owner_name_key(a.name);')==1
def extract(text,name):
    anchor='CREATE OR REPLACE FUNCTION gridex_registry_import.'+name+'('
    assert text.count(anchor)==1
    src=text[text.index(anchor):].split('$_$;',1)[0]+'$_$;'
    assert src.count('$_$')==2
    return src,sha(src.split('$_$')[1])
base,base_sha=extract(qualified,'reviewed_owners_with_history_v1')
other,other_sha=extract(readiness,'batch_ediel_verify_registry_grid_owner_v1')
changes=[
("""  FOR candidate IN
   SELECT i.normalized_payload rec,""",
"""  FOR candidate IN
   WITH claim_counts AS MATERIALIZED (
    SELECT d.value->>'edielId' AS claim_party, count(*) AS n_claims
      FROM jsonb_array_elements(verified_batch_source.records) AS d(value)
     GROUP BY d.value->>'edielId'
   )
   SELECT i.normalized_payload rec,"""),
("""    (SELECT count(*) FROM jsonb_array_elements(records) d WHERE d->>'edielId'=i.normalized_payload->>'edielId') claims
   FROM public.actor_registry_import_items i""",
"""    coalesce(cc.n_claims,0::bigint) claims
   FROM public.actor_registry_import_items i
   LEFT JOIN claim_counts cc ON cc.claim_party=i.normalized_payload->>'edielId'""")]
final=base
for src,target in changes:
    assert final.count(src)==1
    final=final.replace(src,target)
check=final
for src,target in reversed(changes):
    assert check.count(target)==1
    check=check.replace(target,src)
assert check==base
fn='gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'
otherfn='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'
header=f"""-- Isolated measurement only, after qualified.sql and readiness1000/model.sql
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE x text;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='{fn}'::regprocedure)
      IS DISTINCT FROM '{base_sha}' THEN RAISE EXCEPTION 'frozen_qualified_required'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='{otherfn}'::regprocedure)
      IS DISTINCT FROM '{other_sha}' THEN RAISE EXCEPTION 'frozen_readiness_required'; END IF;
 FOREACH x IN ARRAY ARRAY['{fn}','{otherfn}'] LOOP
  IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x::regprocedure AND a.grantee<>p.proowner)
   OR (SELECT prosecdef FROM pg_proc WHERE oid=x::regprocedure) IS NOT FALSE
  THEN RAISE EXCEPTION 'private_scope_required'; END IF;
 END LOOP;
END $guard$;
"""
text=header+final+'\nCOMMIT;\n'
Path('model.sql').write_text(text)
print('prosrc',base_sha,other_sha)
print('model.sql',sha(text))
