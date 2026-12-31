from pathlib import Path
import json,hashlib
def read(n,h):
 b=Path(n).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h,n
 return b.decode()
xs=json.loads(read('../../pair1163/export.json','3511a406bda787ff2c23ae467b11562b64cb051787921bdb24339ab3e3420a2b'))
read('check.sql','538d4cd0cd493b65bae8f9f1800ee97b9768477d8d3431fcefaf66928b6a4c7a')
assert len(xs)==2
sql=''
assert sorted([g['events'][0]['metadata']['previewMetadata']['selection']['messageCode'] for g in xs])==['Z01','Z13']
for i,g in enumerate(xs):
 s=json.dumps(g,separators=(',',':'),ensure_ascii=False)
 assert '$data$' not in s and '\n' not in s
 sql+="""
 SAVEPOINT one_order;
 CREATE TEMP TABLE run AS SELECT $data$"""+s+"""$data$::jsonb AS a;
 INSERT INTO public.ediel_go_live_events SELECT e.* FROM run,jsonb_populate_recordset(NULL::public.ediel_go_live_events,a->'events') e;
 INSERT INTO public.ediel_production_readiness_checks (id,company_id,checked_at,checked_by,status,configuration_hash,configuration_snapshot_id,blocking_issues,is_stale)
 SELECT c.id,c.company_id,c.checked_at,c.checked_by,c.status,c.configuration_hash,c.configuration_snapshot_id,c.blocking_issues,c.is_stale FROM run,jsonb_populate_recordset(NULL::public.ediel_production_readiness_checks,a->'checks') c;
 CREATE TEMP VIEW ok AS SELECT pg_temp.proven((a->>'companyId')::uuid,(a->>'actorUserId')::uuid,(a->>'snapshotId')::uuid,a->>'hash',(a->>'lastId')::uuid,a->'expected') AS v FROM run;
 DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM true THEN RAISE EXCEPTION 'actual pair rejected'; END IF; END$$;
 UPDATE run SET a=jsonb_set(a,'{expected,supplier,messageCode}','"Z03"');
 DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Z03 must stop'; END IF; END$$;
 ROLLBACK TO SAVEPOINT one_order;
 RELEASE SAVEPOINT one_order;
 DO $$BEGIN RAISE NOTICE 'PASS TS preview pair, rejected false Z03, rolled back'; END$$;
 """
Path('fixtures.sql').write_text(sql+'ROLLBACK;')
Path('run.py').write_bytes(Path('../v3/run.py').read_bytes())
