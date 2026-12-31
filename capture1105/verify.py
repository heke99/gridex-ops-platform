from pathlib import Path
import sys,os,io,zipfile,types,hashlib,subprocess
assert __debug__ and sys.flags.isolated and sys.flags.dont_write_bytecode
D=Path(__file__).parent
assert D.is_absolute() and D.resolve()==D and D.stat().st_mode & 0o077==0
def sha(x): return hashlib.sha256(x).hexdigest()
prior=Path('/tmp/export388-YkPIDdFr/review.py')
raw=prior.read_bytes()
assert sha(raw)=='a4b09f02af43af30cb291e052fa45fd8450bd6efbcc34235c6d0a2287513764a'
v=types.ModuleType('prior');v.__file__=str(prior)
assert raw.count(b"pr['number']==1634 and pr['id']==6082040118")==1
import re
test=sys.argv[1:]==['preflight']
tree='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
btree='12cde8061cf15458751979e0ebda303064cc2211'
if test:
 src='8086b53799787a6a09cf5288bd355f9aef66bd94'
 base='c4ac008a4e61cb84b532b76e445dbd37523478f3'
else:
 assert len(sys.argv)==10 and sys.argv[1] in ('archive','final')
 _,_,repo,base,src,number,prid,branch,runid,jobid=sys.argv
 assert re.fullmatch('codex/gridex-[a-z0-9-]+',branch)
 assert all(re.fullmatch('[1-9][0-9]+',v) for v in [number,prid,runid,jobid])
 assert int(number)>1652
 assert re.fullmatch('[0-9a-f]{80}',base+src) and len(base)==len(src)
 raw=raw.replace(b"pr['number']==1634 and pr['id']==6082040118",f"pr['number']=={number} and pr['id']=={prid}".encode()).replace(b'PR #1634',f'PR #{number}'.encode())
exec(compile(raw,str(prior),'exec'),vars(v))
v.REPO=D.parent/'save1048' if test else Path(repo).resolve()
v.M=base
v.commit(base,btree,['e2a257a5ed104f7287323b155971d06dfa58a1ba','33dd3589afe4df806f624860ce55c13aff644928'])
if test: v.commit(src,tree,[base,'f0c7384808ea6886ad12f92671aa5cb3ad5f3a49'])
else:
 v.BRANCH=branch
 v.commit(src,tree,[base])
 assert v.git('merge-base','origin/main',base).decode().strip()==base
 assert base!='c4ac008a4e61cb84b532b76e445dbd37523478f3'
prior=base
cur=v.entries(src)
assert v.trees['tree'](cur)==tree
proof,inputs=v.projection(cur)
print(proof,flush=True)
assert proof=={'algorithm':'gridex-supabase-replay-source-v2','count':2413,'sha256':'3c6818a0a6d95ab2d5d267a93ab21cd1a2ae9d54b36f8daa45eaafa57854030c'}
baseProof,baseInputs=v.projection(v.entries(prior))
assert baseProof=={'algorithm':'gridex-supabase-replay-source-v2','count':2406,'sha256':'49d035a8f54ae864925f1d0a2442f479a015a6d041cb36a946da4f5e25c09f61'}
assert {k for k in inputs if inputs[k]!=baseInputs[k]}=={v.HISTORY}
history=v.parse(v.blob(prior,v.HISTORY))
old=v.entries(prior)
added=sorted(f for f in cur if f.startswith(v.MIG) and f not in old)
assert all(cur.get(k)==z for k,z in old.items() if k.startswith(v.MIG))
assert [int(Path(f).name[:14]) for f in added]==list(range(20270120679270,20270120679277))
for path in added:
 name=Path(path).name
 assert name not in history['files']
 h=v.MIG+name
 history['files'][name]=sha(v.blob(src,h))
assert history==v.parse(v.blob(src,v.HISTORY))
MAN='scripts/supabase-types-manifest.json'
CAP='active_generated_outputs_origin'
OUTPUTS={MAN,*('supabase/'+n for n in v.FILES)}
GATES=('native_tests','browser_tests','type_schema_comparison','upgrade_parity')
before={f:v.blob(prior,f) for f in OUTPUTS}
assert all(v.blob(src,k)==x for k,x in before.items())
assert v.parse(before[MAN])[CAP]['migration_source']==baseProof
b=v.pure('adopt337/adopt.py','f795fbcac6680ac7c6482cdbfbec43b5ab936f0fbcfca5f682373cb2ec302fcb',{'sha','update_manifest','replacement'})
b.update(v=v,MAN=MAN,CAP=CAP,OUTPUTS=OUTPUTS,GATES=GATES)
print('source verified',src,tree,proof,flush=True)
if test: print('PREFLIGHT ONLY, NO EXPORT');sys.exit(0)
assert sys.argv[1] in ('archive','final')
meta=[v.parse(v.regular(D/(k+'.json'))) for k in ('run','job','artifacts')]
entry,=meta[2]['artifacts']
t=types.SimpleNamespace(source=src,main=base,run=int(runid),job=int(jobid),artifact=entry['id'],digest=entry['digest'].removeprefix('sha256:'),folder=D)
artifact=v.github(t,*meta)
raw=v.regular(D/'artifact.zip')
assert len(raw)==artifact['size_in_bytes'] and 0<len(raw)<64*1024*1024 and sha(raw)==t.digest
with zipfile.ZipFile(io.BytesIO(raw)) as z:
 assert len(z.infolist())==4 and not z.comment
 assert all(0<e.file_size<64*1024*1024 and e.compress_type in (0,8) and not e.flag_bits&1 for e in z.infolist())
 assert sum(e.file_size for e in z.infolist())<96*1024*1024
files,fp=v.archive(t,cur,tree,(proof,inputs),h)
assert set(files)=={*v.FILES,v.RECEIPT}
assert raw==v.regular(D/'artifact.zip')
for k,m in zip(('run','job','artifacts'),meta):assert m==v.parse(v.regular(D/(k+'.json')))
after=b['replacement'](before,files,t.job,artifact,' 79270–79276 bind recipient checks to the approved source and verify the owner history without granting send rights.')
for n in v.FILES:assert after['supabase/'+n]==files[n]
man=v.parse(after[MAN]);o=man[CAP]
assert man['latest_migration']==Path(h).name and man['sha256']==sha(files['database.types.ts'])
assert o['migration_source']==proof and o['source_head']==src and o['source_tree']==tree
assert o['capture_receipt_sha256']==sha(files[v.RECEIPT]) and o['artifact_archive_sha256']==t.digest
assert o['artifact_archive_bytes']==len(raw) and o['artifact_id']==t.artifact and o['workflow_job_id']==t.job and o['workflow_run_id']==t.run
assert o['schema_fingerprint']==fp['sha256'] and o['raw_output_sha256']=={name:sha(files[name]) for name in v.FILES}
assert all(o[g]=='NOT_RUN' for g in GATES) and o['whole_approval'] is False
for name in ('xml_previews','xml_file_decisions'):
 assert ('CREATE TABLE gridex_registry_import.'+name).encode() in files['schema.sql']
 assert ('ALTER TABLE gridex_registry_import.'+name+' ENABLE ROW LEVEL SECURITY').encode() in files['schema.sql']
for name in ('ediel_registry_recipient_comparison_v1','ediel_registry_recipient_candidates_v1','ediel_confirm_registry_changes_v1','ediel_commit_registry_changes_v1','ediel_record_ca_root_decision_v1','ediel_list_ca_root_decisions_v1','ediel_revoke_ca_root_decision_v1','ediel_ca_recipient_review_v1','ediel_preview_registry_changes_v1','ediel_registry_review_snapshot_v1','ediel_archive_registry_preview_v1','ediel_read_registry_preview_v1','ediel_registry_review_source_v1','ediel_registry_file_decision_v1','ediel_approve_registry_preview_v1'):
 assert name.encode() in files['database.types.ts'] and name.encode() in files['schema.sql']
for name in ('commit_registry_write_v1','simulate_registry_write_v4','require_published_dispatch_v1','registry_ca_evidence_v1','require_preview_admin_v1','review_snapshot_core_v1','review_effects_v1','simulate_registry_write_v2','published_route_hold_v1'):
 assert name.encode() not in files['database.types.ts']
for name in ('ediel_register_recipient_candidates_v1','ediel_registry_recipient_lookup_v1','ediel_registry_recipient_lookup_projection_v1','ediel_register_recipient_lookup_v1','ediel_registry_recipient_preview_v1'):
 assert name.encode() in files['database.types.ts'] and name.encode() in files['schema.sql']
def check_forced(schema,name):
 table=b'gridex_certificate_trust.'+name
 assert schema.splitlines().count(b'ALTER TABLE ONLY '+table+b' FORCE ROW LEVEL SECURITY;')==1
 assert schema.splitlines().count(b'ALTER TABLE '+table+b' ENABLE ROW LEVEL SECURITY;')==1
 assert b'ALTER TABLE '+table+b' DISABLE ROW LEVEL SECURITY;' not in schema
 assert b'ALTER TABLE ONLY '+table+b' NO FORCE ROW LEVEL SECURITY;' not in schema
check_forced(files['schema.sql'],b'registry_recipient_registrations')
extra=(D.parent/'constraint1099/predicates.py').read_bytes()
assert sha(extra)=='86a16740c497d6668da09c7fcec2a9cdbf717d86f82d0ad59507d0b525eb724a'
checks={}
exec(compile(extra,'constraint1099/predicates.py','exec'),checks)
checks['check_authenticated'](files['schema.sql'],tree,o['raw_output_sha256']['schema.sql'])
for name,data in sorted(after.items()):
 print(name,len(data),sha(data))
 if sys.argv[1]=='archive': (D/('verified-'+Path(name).name)).open('xb').write(data)
 else:assert (v.REPO/name).read_bytes()==data
print('RAW3 + manifest checked, no runtime or deployment approval')
