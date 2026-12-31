"""Generate SQL to append to the two empty model tables of joint1162/link/run.py. No DB connection."""
from pathlib import Path
import json, hashlib
here=Path('../../last1164').resolve()
def read(n,h):
 b=(here/n).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h,n
 return b.decode()
xs=json.loads(read('../summary1164/export.json','b6185336d294cb326df45bb608813dcab6c888739a988f5d1ea753b2e0356e69'))
check=read('../joint1162/v4/check.sql','cd4e46bfda2e10a485eba7f30074b18a4040365ec012f3bfd733745ae443b58b')
last=read('last.sql','cdd06a3b91d00055aa55ae17a8dab7b44bd2a7fd6496da2a1ef00197e38d8891')
assert len(xs)==2
for i,g in enumerate(xs):
 for role in ('supplier','esco'):
  g['expected'][role].update(actorRole=role,messageFamily='PRODAT',edielId='88881',productionMailboxId='00000000-0000-4000-8000-000000000082',receiverSubAddress='SCH' if not i else None,senderSubAddress=None)
for g in xs:
 assert len(g['checks'])==4 and len(g['events'])==2
 assert g['checks'][-1]['id']==g['readinessId'] and g['events'][-1]['id']==g['lastId']
 for n,c in enumerate(g['checks']):
  ev=g['events'][n//2]; m=ev['metadata']['previewMetadata']; v=c['readiness_snapshot']; s=v['summary']
  assert v['configurationSnapshot']=={'hash':g['hash'],'id':g['snapshotId']}
  assert v['status']==c['status'] and v['blockingIssues']==[] and c['blocking_issues']==[]
  assert c['checked_at']==c['created_at'] and c['target_state']=='ediel_production_live'
  assert g['actorUserId']==c['checked_by'] and g['companyId']==c['company_id']
  assert m['selection']['routeProfileId']==m['productionRouteProfileId']==m['productionProdatRouteProfileId']==s['activeProductionRouteProfileId']==s['activeProductionProdatRouteProfileId']
  for x in ('edielId','productionMailboxId','senderSubAddress','receiverSubAddress'): assert m[x]==s[x]
  if n%2==0: assert ev['readiness_check_id']==c['id']
  if n:
   assert v['latestCheck']['id']==g['checks'][n-1]['id']
   prev=g['events'][int(n==3)]
   assert v['latestDryRun']['id']==prev['id'] and v['latestDryRun']['metadata']==prev['metadata'] and v['latestDryRun']['status']==prev['to_status']
print("""DO $$ BEGIN
 IF inet_server_addr() IS NOT NULL OR to_regclass('public.companies') IS NOT NULL OR
    to_regclass('public.ediel_configuration_snapshots') IS NOT NULL OR to_regclass('public.ediel_outbox') IS NOT NULL
 THEN RAISE EXCEPTION 'synthetic two table fixture only'; END IF;
END $$;
CREATE TABLE public.companies(id uuid PRIMARY KEY);
CREATE TABLE public.ediel_configuration_snapshots(id uuid PRIMARY KEY,company_id uuid REFERENCES public.companies(id),snapshot_version bigint,configuration_hash text);
ALTER TABLE public.ediel_go_live_events ADD FOREIGN KEY (company_id) REFERENCES public.companies(id);
ALTER TABLE public.ediel_production_readiness_checks ADD FOREIGN KEY (company_id) REFERENCES public.companies(id);
""")
print(check,last)
for g in xs:
 s=json.dumps(g,separators=(',',':'),ensure_ascii=False)
 assert '$data$' not in s and '\n' not in s
 print('SAVEPOINT one_order; CREATE TEMP TABLE run AS SELECT $data$'+s+'$data$::jsonb AS a;')
 print("""INSERT INTO public.companies SELECT (a->>'companyId')::uuid FROM run;
 INSERT INTO public.ediel_configuration_snapshots SELECT (a->>'snapshotId')::uuid,(a->>'companyId')::uuid,4,a->>'hash' FROM run;
 INSERT INTO public.ediel_production_readiness_checks SELECT r.* FROM run,jsonb_populate_recordset(NULL::public.ediel_production_readiness_checks,a->'checks') r;
 INSERT INTO public.ediel_go_live_events SELECT r.* FROM run,jsonb_populate_recordset(NULL::public.ediel_go_live_events,a->'events') r;
 CREATE TEMP VIEW ok AS SELECT pg_temp.last_checked((a->>'companyId')::uuid,(a->>'actorUserId')::uuid,
 (a->>'snapshotId')::uuid,(a->>'readinessId')::uuid,(a->>'lastId')::uuid,a->'expected') AS v FROM run;
 DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM true THEN RAISE EXCEPTION 'full chain rejected'; END IF; END$$;""")
 C='public.ediel_production_readiness_checks'
 E='public.ediel_go_live_events'
 changes=[
 "UPDATE run SET a=jsonb_set(a,'{expected,supplier,messageCode}','\"Z03\"')",
 "UPDATE run SET a=jsonb_set(a,'{readinessId}',a#>'{checks,2,id}')",
 "UPDATE run SET a=jsonb_set(a,'{lastId}',a#>'{events,0,id}')",
 "UPDATE run SET a=jsonb_set(a,'{actorUserId}',to_jsonb(gen_random_uuid()))",
 "UPDATE public.ediel_configuration_snapshots SET configuration_hash=repeat('0',64)",
 "INSERT INTO public.ediel_configuration_snapshots SELECT gen_random_uuid(),id,5,repeat('e',64) FROM public.companies",
 "INSERT INTO "+C+"(company_id,status,blocking_issues) SELECT id,'blocked','[1]' FROM public.companies",
 "INSERT INTO "+C+"(company_id,status) SELECT id,'ready' FROM public.companies",
 "INSERT INTO "+E+"(company_id,event_type,to_status) SELECT id,'production_dry_run','blocked' FROM public.companies",
 "INSERT INTO "+E+"(company_id,event_type,to_status) SELECT id,'production_dry_run','allowed' FROM public.companies",
 "INSERT INTO "+C+"(company_id,status,checked_at) SELECT company_id,'ready',min(checked_at) FROM "+C+" GROUP BY company_id",
 "INSERT INTO "+E+"(company_id,event_type,created_at) SELECT company_id,'production_dry_run',min(created_at) FROM "+E+" GROUP BY company_id",
 "UPDATE "+E+" SET metadata=jsonb_set(metadata,'{previewMetadata,receiverSubAddress}','\"WRONG\"')",
 ]
 for i in range(4):
  for change in ["status='blocked'","is_stale=true","checked_by=NULL","blocking_issues='[1]'","configuration_hash=repeat('e',64)","readiness_snapshot=jsonb_set(readiness_snapshot,'{blockingIssues}','[1]')","readiness_snapshot=jsonb_set(readiness_snapshot,'{summary,receiverSubAddress}','\"OLD\"')"]+([] if not i else ["readiness_snapshot=readiness_snapshot-'latestCheck'","readiness_snapshot=readiness_snapshot-'latestDryRun'"]):
   changes.append("UPDATE "+C+" SET "+change+" FROM run WHERE id=(a#>>'{checks,"+str(i)+",id}')::uuid")
 for i,change in enumerate(changes):
  print("SAVEPOINT step;"+change+"; DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM false THEN RAISE EXCEPTION 'negative "+str(i+1)+"'; END IF; END$$; ROLLBACK TO SAVEPOINT step; RELEASE SAVEPOINT step;")
 print("DO $$BEGIN IF (SELECT v FROM ok) IS DISTINCT FROM true THEN RAISE EXCEPTION 'restore failed'; END IF; RAISE NOTICE 'PASS valid pair, "+str(len(changes))+" negative cases, restored'; END$$; ROLLBACK TO SAVEPOINT one_order; RELEASE SAVEPOINT one_order;")
print('ROLLBACK;')
