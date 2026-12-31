from pathlib import Path
import json
raw=Path("export.json").read_text()
groups=json.loads(raw)
assert len(groups)==2 and '$events$' not in raw
query="""-- Private PG17 exercise only, append after check.sql in a fresh, isolated joint1162 test transaction.
DO $$
BEGIN
 IF to_regclass('public.companies') IS NOT NULL OR inet_server_addr() IS NOT NULL OR
    NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname='proven')
 THEN RAISE EXCEPTION 'isolated pg_temp.proven exercise only'; END IF;
END $$;
CREATE TEMP TABLE pair1163 AS SELECT d AS g FROM jsonb_array_elements($events$"""+raw+"""$events$::jsonb) q(d);
"""
for key,table in [('checks','ediel_production_readiness_checks'),('events','ediel_go_live_events')]:
 cols=list(groups[0][key][0])
 assert all(list(item)==cols for group in groups for item in group[key])
 query+='INSERT INTO public.'+table+' ('+','.join(cols)+')\n SELECT '+','.join('r.'+c for c in cols)+' FROM pair1163, LATERAL jsonb_populate_recordset(NULL::public.'+table+",g->'"+key+"') r;\n"
query+="""DO $$
DECLARE n int;
BEGIN
 SELECT count(*) INTO n FROM pair1163 WHERE pg_temp.proven((g->>'companyId')::uuid,(g->>'actorUserId')::uuid,
  (g->>'snapshotId')::uuid,g->>'hash',(g->>'lastId')::uuid,g->'expected') IS TRUE;
 IF n<>2 THEN RAISE EXCEPTION 'expected two valid pairs, got %',n; END IF;
 IF EXISTS (SELECT FROM pair1163 WHERE pg_temp.proven((g->>'companyId')::uuid,(g->>'actorUserId')::uuid,
  (g->>'snapshotId')::uuid,g->>'hash',(g->>'lastId')::uuid,jsonb_set(g->'expected','{supplier,messageCode}','"Z03"')) IS DISTINCT FROM false)
 THEN RAISE EXCEPTION 'mismatched Z03'; END IF;
 RAISE NOTICE 'PASS pair1163, TS metadata Z01+Z13 and Z13+Z01, Z03 rejected for both';
END $$;
ROLLBACK;
"""
Path('insert.sql').write_text(query)
