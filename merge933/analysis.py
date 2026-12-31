from pathlib import Path
import tempfile,hashlib,subprocess as sp
r=Path(__file__).resolve().parent
def g(*args):return sp.check_output(['git','-C',str(r.parent/'claim888'),*args])
def files(p,q):return set(g('diff','--no-renames','--name-only',p,q).decode().splitlines())
def sha(b):return hashlib.sha256(b).hexdigest()
def read(ref,path):return g('show',ref+':'+path)
def tree(ref):
 return {n.split('\t',1)[1]:n.split()[2] for n in g('ls-tree','-r',ref).decode().splitlines()}
def merge(base,left,right):
 with tempfile.TemporaryDirectory(dir=r) as t:
  for name,data in [('base',base),('left',left),('right',right)]:
   (Path(t)/name).write_bytes(data)
  p=sp.run(['git','merge-file','-p','-L','combined','-L','699dced02','-L','75b659c47','left','base','right'],cwd=t,capture_output=True)
  assert 0<=p.returncode<127,(p.returncode,p.stderr)
  return p.stdout,p.returncode
v='56dbfd6ac e2a257a5e a296edc03 75b659c47 f2a8b02fe 173123200 699dced02'.split()
a,b,c,d,ab,ac,ad=v
for p,q,base in [(a,b,ab),(a,c,ac),(b,c,ab),(a,d,ad),(b,d,ad),(c,d,ad)]:
 assert g('merge-base',p,q).decode().startswith(base)
for p,q,base in [(a,b,ab),(a,c,ac),(b,c,ab)]:assert not(files(base,p)&files(base,q))
sources={ref:tree(ref) for ref in v}
joined=sources[a].copy()
origin={f:a for f in joined}
for rev,base in [(b,ab),(c,ac)]:
 for f in files(base,rev):
  assert joined.get(f)==sources[base].get(f)
  if f in sources[rev]:
   joined[f]=sources[rev][f];origin[f]=rev
  else:joined.pop(f,None);origin.pop(f,None)
pre={p for p in set(joined)|set(sources[ad]) if joined.get(p)!=sources[ad].get(p)}
shared=pre&files(ad,d)
skip={'scripts/supabase-types-manifest.json','supabase/database.types.ts','supabase/schema.fingerprint.json','supabase/schema.sql'}
import os,re,json,difflib,collections
os.umask(0o077)
def record(path,rows):
 data=''.join('\t'.join(map(str,row))+'\n' for row in rows)
 dst=r/path
 if dst.exists(): assert dst.read_text()==data,path
 else:dst.write_text(data)
def patch(path,parts):
 data=''.join(parts)
 dst=r/path
 if dst.exists():assert dst.read_text()==data,path
 else:dst.write_text(data)
record('sources.tsv', [('ref','commit','tree')]+[(ref,g('rev-parse',ref).decode().strip(),g('rev-parse',ref+'^{tree}').decode().strip()) for ref in v])
registry='scripts/migration-history-manifest.additions.json'
acts=files(ad,d)
paths=sorted(pre|acts)
assert len(shared)==14 and len(paths)==500
assert not any(f.startswith(('app/','lib/','components/')) for f in shared)
for previous,expected in [('join928/inputs.sha256','210a5533c3a49a5e88cb1dbeba3809b5c645f204747904d318955ae56b610d04'),('plan929/files.sha256','397bf4ce4200e07805003e129de0142e84e4d114b2533a97327db8b688268299')]:
 parent=r.parent/previous
 assert sha(parent.read_bytes())==expected
 for ln in parent.read_text().splitlines():
  h,p=ln.split('  ',1)
  assert sha((parent.parent/p).read_bytes())==h
source_manifest=read(c,registry)
target_manifest=(r.parent/'plan929/sample'/registry).read_bytes()
old=json.loads(source_manifest)['files'];new=json.loads(target_manifest)['files']
assert len(old)==1040 and len(new)==1059 and all(new[k]==h for k,h in old.items())
moved={}
for idx,ln in enumerate((r.parent/'release905/moves.tsv').read_text().splitlines()):
 ref,f,t,h=ln.split('\t')
 assert f in acts and f not in pre
 assert t.startswith('supabase/migrations/202701206'+str(79276+idx)+'_')
 moved[f]=t
assert len(moved)==17
for idx,f in enumerate(sorted((r.parent/'join928/sql').glob('*.sql'))):
 assert f.name.startswith('202701206'+str(79270+idx)+'_')
 assert sha(f.read_bytes())==new[f.name]
 if idx<=5:assert f.read_bytes()==read(c,'supabase/migrations/'+f.name)
assert idx==24
edits={}
for ln in (r.parent/'release905/fixtures.tsv').read_text().splitlines():
 ref,source,target,changes,path=ln.split('\t')
 assert path in acts and path not in pre
 data=read(d,path) if ref==d else (r.parent/'mail901'/path).read_bytes()
 assert sha(data)==source
 edits[path]=ref
assert len(edits)==23
tests=[]
results={}
for f in sorted(shared):
 ref=origin[f]
 if f in skip:
  results[f]=(ref,'-','new-export','-')
  continue
 base=read(ad,f); left=read(ref,f); right=read(d,f)
 merged,n=merge(base,left,right)
 assert merged.count(b'<<<<<<< combined')==n
 if n:
  results[f]=(ref,n,'plan929' if f==registry else 'hold-DB01',sha(target_manifest) if f==registry else '-')
  continue
 assert f.startswith('__tests__/')
 # No unmarked textual preference. Verify inverse merge byte for byte.
 inv,n2=merge(base,right,left)
 assert n2==0 and inv==merged and merged!=left and merged!=right
 assert not set(re.findall(rb'^  (\w+):',merged,re.M))-set(re.findall(rb'^  (\w+):',left+right,re.M))
 results[f]=(ref,n,'prepared-test',sha(merged))
 tests.extend(difflib.unified_diff(left.decode().splitlines(True),merged.decode().splitlines(True),fromfile='a/'+f,tofile='b/'+f))
patch('four-tests.patch',tests)
record('overlap.tsv',[('path','source','conflict_hunks','resolution','result_sha256')]+[(f,*results[f]) for f in sorted(results)])
def decision(f):
 if f in results:return results[f][2]
 if f in moved:return 'move+mail901+contact923' if f.endswith('_first_mail_gate.sql') else 'move'
 if f in edits:return 'release905+'+edits[f]
 if 'db01' in f.lower() or 'sc071' in f.lower():return 'keep-recheck'
 return 'take-A' if f in acts else 'take-pre-A'
record('paths.tsv',[('path','base_blob','pre_A_source','pre_A_blob','A_blob','action','destination')]+[(f,sources[ad].get(f,'-'),origin.get(f,'-') if f in pre else '-',joined.get(f,'-'),sources[d].get(f,'-'),decision(f),moved.get(f,f)) for f in paths])
record('summary.tsv',[('group','before_A','A','common','union')]+[(prefix,*[sum(f.split('/')[0]==prefix for f in group) for group in (pre,acts,shared,paths)]) for prefix in sorted({f.split('/')[0] for f in paths})])
record('workflow-size.tsv',[('ref','utf16_code_units','historical_profiles_reference')]+[(p,len((x:=read(p,'.github/workflows/ediel-db01-current-native.yml').decode()).encode('utf-16le'))//2,'db01-reviewed-historical-profiles.md' in x) for p in (a,b,c,d)])
print('No git updates. Prepared 500 path comparisons and 4 conflict-free fixture merges. Schema and DB01 unresolved.')
# Assert all prepared patch paths replay into the exact expected merged bytes in a temporary directory.
with tempfile.TemporaryDirectory(dir=r) as t:
 for f,(ref,n,kind,x) in results.items():
  if kind!='prepared-test':continue
  p=Path(t)/f;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(read(ref,f))
 sp.run(['patch','-s','--fuzz=0','-p1','-i',str(r/'four-tests.patch')],cwd=t,check=True)
 inputNames=[]
 for f,(ref,n,kind,x) in results.items():
  if kind!='prepared-test':continue
  assert sha((Path(t)/f).read_bytes())==x
  inputNames.append(f)
 sp.run(['/workspace/gridex-kontroll/runtime/node_modules/node/bin/node',str(r/'syntax.cjs'),*inputNames],cwd=t,check=True)
 for f in ('__tests__/helpers/rpcCompanyCases.ts','__tests__/helpers/rpcCompanyExceptions.ts','__tests__/r4456-rpc-company-isolation.test.ts'):
  s=(Path(t)/f).read_text()
  assert 'ediel_registry_recipient_candidates_v1' in s
  for newName in ('ediel_register_recipient_candidates_v1','ediel_registry_recipient_lookup_v1','ediel_registry_recipient_lookup_projection_v1','ediel_register_recipient_lookup_v1','ediel_registry_recipient_preview_v1','gridex_refresh_actor_certificate_statuses'):
   assert newName not in s
