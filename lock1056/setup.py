from pathlib import Path
import json
rows=json.loads(Path('pins.json').read_text())
rows.insert(0,dict(target='public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)',old='f02e5a0ca869a7b6a7f266e1e1c9bf72faee72a55ce9f8c76386d064f75c5e14',new='dafe0a15ebb8f5860cef51a2e282899d605647003ed55b1c2ed004a9e2fd4d8f'))
classes=','.join("('"+r['target']+"'::regprocedure,'"+r['old']+"','"+r['new']+"')" for r in rows)
Path('pre.sql').write_text("""-- Isolated synthetic PG17 only. Use one session across pre.sql, forward.sql, post.sql.
CREATE TEMP TABLE lock1056_old ON COMMIT PRESERVE ROWS AS
SELECT spec.*,p.proowner,p.proacl,p.proconfig,p.prorettype,
 encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS original
FROM (VALUES """+classes+""") AS spec(routine,was,want)
JOIN pg_proc p ON p.oid=spec.routine AND p.prosecdef;
DO $$BEGIN
 IF (SELECT count(*) FROM pg_temp.lock1056_old)<>6 OR EXISTS(SELECT FROM pg_temp.lock1056_old WHERE original IS DISTINCT FROM was)
 THEN RAISE EXCEPTION 'lock1056_unexpected_prerequisites'; END IF;
END $$;
""")
Path('post.sql').write_text("""DO $$BEGIN
 IF (SELECT count(*) FROM pg_temp.lock1056_old s JOIN pg_proc p ON p.oid=s.routine AND p.prosecdef
    AND p.proowner=s.proowner AND p.proacl IS NOT DISTINCT FROM s.proacl AND p.proconfig IS NOT DISTINCT FROM s.proconfig
    AND p.prorettype=s.prorettype AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=s.want)<>6
 THEN RAISE EXCEPTION 'lock1056_prosrc_or_acl_mismatch'; END IF;
END $$;
""")
