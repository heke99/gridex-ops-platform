from pathlib import Path
import hashlib,json,subprocess,re,difflib
q=Path(__file__).parent.resolve()
j=q.parent
base=Path('/tmp/gridex-validate873')
def g(*a):return subprocess.check_output(['git',*a])
def h(data):return hashlib.sha256(data).hexdigest()
trusted='scripts/migration-history-manifest.additions.json'
orig=g('show','a296edc03:'+trusted)
assert (base/trusted).read_bytes()==orig
plan=json.loads(orig)
assert set(plan)=={'files'}
files=plan['files']
moves=[r.split('\t') for r in (j/'release905/moves.tsv').read_text().splitlines()]
assert len(moves)==17 and len(set(t for _,_,t,_ in moves))==17
out=q/'sample'
(out/'scripts').mkdir(exist_ok=True,parents=True)
(out/'supabase/migrations').mkdir(exist_ok=True,parents=True)
def bind(x,y):
 if not y.is_symlink():y.symlink_to(x.resolve(strict=True))
 assert y.resolve(strict=True)==x.resolve(strict=True)
for path in ('docs','.github','node_modules'):bind(base/path,out/path)
for path in ('scripts','supabase','supabase/migrations'):
 for x in (base/path).iterdir():
  y=out/path/x.name
  if y not in [out/trusted,out/'supabase/migrations']:bind(x,y)
for path in ('scripts/check-migration-versions.cjs','scripts/gridex-aud-003-migration-provenance-regression.cjs'):
 assert g('show','a296edc03:'+path)==(out/path).read_bytes()
for i,(ref,before,after,sha) in enumerate(moves):
 t=Path(after).name
 assert t.startswith('202701206'+str(79276+i)+'_') and t not in files and Path(before).name not in files
 assert not (out/before).exists()
 x=j/'join904/sql'/t
 assert h(x.read_bytes())==sha
 data=g('show','75b659c47:'+before) if i<16 else (j/'mail901'/before).read_bytes()
 assert data==x.read_bytes()
 files[t]=sha
 bind(x,out/after)
result=(json.dumps(plan,indent=2,ensure_ascii=False)+'\n').encode()
assert orig[:orig.rindex(b'"')]==result[:orig.rindex(b'"')]
assert not (out/trusted).is_symlink()
(out/trusted).write_bytes(result)
diff=''.join(difflib.unified_diff(orig.decode().splitlines(keepends=True),result.decode().splitlines(keepends=True),'a/'+trusted,'b/'+trusted))
(q/'history.patch').write_text(diff)
print('preserved',len(files)-17,'added',len(moves),'before',h(orig),'after',h(result))
