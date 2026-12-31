"""Re-use all 34 original isolated scenarios; add a complete, valid replacement."""
from pathlib import Path
import hashlib,datetime
src=Path('race.py').read_bytes()
assert hashlib.sha256(src).hexdigest()=='2f90395b4d58481f84bde8f03b3ddb55b01e943ec583882c59f6f09817f16a55'
init,sep,end=src.decode().partition('with tempfile.TemporaryDirectory(')
assert sep and end
exec(compile(init,'race.py','exec'))
def sample():
 # Sum PSS in the complete local process tree (including PostgreSQL workers).
 ids=[str(os.getpid())]
 for pid in ids:
  try:ids+=Path('/proc/'+pid+'/task/'+pid+'/children').read_text().split()
  except OSError:pass
 total=0
 for pid in set(ids):
  try:total+=int(Path('/proc/'+pid+'/smaps_rollup').read_text().split('Pss:')[1].split()[0])
  except OSError:pass
 return (total//1024,sum(p.stat().st_size for p in Path(tmp).rglob('*') if p.is_file())//1048576)
def replace_receipts(c,g):
 # Reuse the same configuration, evidence, profiles and route versions. Change
 # attempt ids and receipt timestamps, including the copies in the JSON snapshots.
 raw=json.dumps(g)
 old=g['checks']+g['events']
 for r in old:raw=raw.replace(r['id'],uid())
 for e in g['events']:
  sel=e['metadata']['previewMetadata']['selection']
  for key in ['trialGroupId','trialId']:raw=raw.replace(sel[key],uid())
 start=one(c,"select clock_timestamp() - interval '100 milliseconds'")
 for i,t in enumerate(sorted(set(r['created_at'] for r in old))):
  fresh=start+datetime.timedelta(milliseconds=i)
  def stamp(n):return n.astimezone(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
  raw=raw.replace(t,stamp(fresh))
 for e in g['events']:
  raw=raw.replace(e['expires_at'],stamp(start+datetime.timedelta(hours=24)))
 new=json.loads(raw)
 prior=g['events'][-1]
 new['checks'][0]['readiness_snapshot'].update(
   latestCheck={'id':g['readinessId'],'checkedAt':g['checks'][-1]['checked_at'],'checkedBy':g['actorUserId']},
   latestDryRun={'id':g['lastId'],'createdAt':prior['created_at'],'status':prior['to_status'],'metadata':prior['metadata']})
 assert new['readinessId']!=g['readinessId'] and new['lastId']!=g['lastId']
 assert new['checks'][0]['checked_at']>g['checks'][-1]['checked_at']
 for key,t in [('checks','ediel_production_readiness_checks'),('events','ediel_go_live_events')]:
  one(c,'INSERT INTO public.'+t+' SELECT * FROM jsonb_populate_recordset(NULL::public.'+t+',%s)',Json(new[key]))
 return new
original=run
def run(a,b,pool):
 original(a,b,pool)
 for src in groups:
  g=plant(a,src);first_read(a,g)
  new=replace_receipts(b,g)
  f=pool.submit(verify,a,g);wait_for(b,a,f)
  b.commit()
  assert f.result(timeout=3) is False and verify(a,new) is True
  a.rollback()
  print('PASS committed valid replacement between initial read and final lock: prior refused, replacement accepted')
  g=plant(a,src);assert verify(a,g)
  f=pool.submit(replace_receipts,b,g);wait_for(a,b,f)
  assert verify(a,g) is True
  a.rollback()
  new=f.result(timeout=3);b.commit()
  assert verify(a,g) is False and verify(a,new) is True
  a.rollback()
  print('PASS final lock first: replacement waits, prior stable while held, only replacement accepted after commit')
  g=plant(a,src);first_read(a,g)
  new=replace_receipts(b,g)
  f=pool.submit(verify,a,g);wait_for(b,a,f)
  b.rollback()
  assert f.result(timeout=3) is True and verify(a,new) is False
  a.rollback()
  print('PASS rolled back valid replacement: previous recovered, replacement refused')
  g=plant(a,src);other=plant(a,src);assert verify(a,g)
  new=replace_receipts(b,other);b.commit()
  assert verify(a,g) is True and verify(a,other) is False and verify(a,new) is True
  a.rollback()
  print('PASS another tenant can replace proofs concurrently without changing original verdict')
 print('sample PSS / cluster disk MiB',sample())
 print('PASS 42 cases total, two role orders, no real data, queue, app or activation.')
exec(compile(sep+end,'race.py','exec'))
