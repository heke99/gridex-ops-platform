from pathlib import Path
import json,hashlib
def read(n,h):
 b=Path(n).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h,n
 return b.decode()
xs=json.loads(read('../../summary1164/export.json','b6185336d294cb326df45bb608813dcab6c888739a988f5d1ea753b2e0356e69'))
check=read('../v4/check.sql','cd4e46bfda2e10a485eba7f30074b18a4040365ec012f3bfd733745ae443b58b')
last=read('../../last1164/last.sql','cdd06a3b91d00055aa55ae17a8dab7b44bd2a7fd6496da2a1ef00197e38d8891')
ddl="""
CREATE TABLE public.companies(id uuid primary key);
CREATE TABLE public.ediel_configuration_snapshots(id uuid,company_id uuid,snapshot_version bigint,configuration_hash text);
"""
Path('check.sql').write_text(check+ddl+last)
sql=''
assert len(xs)==2 and sorted(g['events'][0]['metadata']['previewMetadata']['selection']['messageCode'] for g in xs)==['Z01','Z13']
for i,g in enumerate(xs):
 assert len(g['events'])==2 and len(g['checks'])==4
 for role in ('supplier','esco'):
  g['expected'][role].update(actorRole=role,messageFamily='PRODAT',edielId='88881',productionMailboxId='00000000-0000-4000-8000-000000000082',receiverSubAddress='SCH' if not i else None,senderSubAddress=None)
 s=json.dumps(g,separators=(',',':'),ensure_ascii=False)
 assert '$data$' not in s and '\n' not in s
 sql+="""
 SAVEPOINT one_order;
 CREATE TEMP TABLE run AS SELECT $data$"""+s+"""$data$::jsonb AS a;
 INSERT INTO public.companies SELECT (a->>'companyId')::uuid FROM run;
 INSERT INTO public.ediel_configuration_snapshots SELECT (a->>'snapshotId')::uuid,(a->>'companyId')::uuid,42,a->>'hash' FROM run;
 INSERT INTO public.ediel_go_live_events SELECT e.* FROM run,jsonb_populate_recordset(NULL::public.ediel_go_live_events,a->'events') e;
 INSERT INTO public.ediel_production_readiness_checks SELECT c.* FROM run,jsonb_populate_recordset(NULL::public.ediel_production_readiness_checks,a->'checks') c;
 CREATE TEMP VIEW ok AS SELECT pg_temp.proven((a->>'companyId')::uuid,(a->>'actorUserId')::uuid,(a->>'snapshotId')::uuid,a->>'hash',(a->>'lastId')::uuid,a->'expected') AS v,
  pg_temp.last_checked((a->>'companyId')::uuid,(a->>'actorUserId')::uuid,(a->>'snapshotId')::uuid,(a->>'readinessId')::uuid,(a->>'lastId')::uuid,a->'expected') AS f FROM run;
 DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM true THEN RAISE EXCEPTION 'actual pair rejected'; END IF;
 IF (SELECT f FROM ok) IS DISTINCT FROM true THEN RAISE EXCEPTION 'last test failed'; END IF; END$$;
 SAVEPOINT primary_template;
 UPDATE public.ediel_production_readiness_checks SET readiness_snapshot=jsonb_set(readiness_snapshot,'{summary,activeProductionRouteProfileId}','"00000000-0000-4000-8000-000000000045"') WHERE id=(SELECT (a->>'readinessId')::uuid FROM run);
 DO $$BEGIN IF (SELECT f FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'old primary template accepted'; END IF; END $$;
 ROLLBACK TO SAVEPOINT primary_template;
 UPDATE run SET a=jsonb_set(a,'{expected,supplier,messageCode}','"Z03"');
 DO $$BEGIN IF (SELECT v OR f FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Z03 must stop'; END IF; END$$;
 ROLLBACK TO SAVEPOINT one_order;
 RELEASE SAVEPOINT one_order;
 DO $$BEGIN RAISE NOTICE 'PASS K1 D1 K2 K3 D2 K4, denied changed primary and false Z03, rolled back'; END$$;
 """
Path('fixtures.sql').write_text(sql+'ROLLBACK;')
Path('run.py').write_bytes(Path('../v4/run.py').read_bytes())
