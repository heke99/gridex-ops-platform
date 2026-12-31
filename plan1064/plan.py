"""Reconstruct package A + local overlays in memory. No Git writes, no staging, no external calls."""
import csv, subprocess, re, hashlib, collections, json, os, difflib
from pathlib import Path
out=Path(__file__).resolve().parent
os.chdir(out.parent)
os.environ.update(GIT_OPTIONAL_LOCKS='0',GIT_ALLOW_PROTOCOL='',GIT_NO_LAZY_FETCH='1',LC_ALL='C')
def git(*a,stdin=None):return subprocess.check_output(['git','--no-lazy-fetch','-C','save1048',*a],input=stdin)
def sha(x):return hashlib.sha256(x).hexdigest()
def oid(x,kind='blob'):return hashlib.sha1(f'{kind} {len(x)}\0'.encode()+x).hexdigest()
def obj(f):return json.loads(Path(f).read_bytes())
def save(f,x):
 p=out/f
 p.parent.mkdir(parents=True,exist_ok=True)
 p.write_bytes(x if type(x)==bytes else (json.dumps(x,ensure_ascii=False,indent=2)+'\n').encode())
def tsv(f):return list(csv.reader(Path(f).read_text().splitlines(),delimiter='\t'))
def get(rev,p):return git('show',rev+':'+p)
def index(rev):
 return {p.decode():(info.split()[0].decode(),info.split()[2].decode()) for info,p in
 (r.split(b'\t',1) for r in git('ls-tree','-rz',rev).split(b'\0') if r)}
def diff(a,b):
 return set(git('diff','--name-only','--no-renames','-z',a,b).decode().split('\0')[:-1])
def tree(d):
 nested={}
 for p,entry in d.items():
  m=nested
  *dirs,f=p.split('/')
  for seg in dirs:m=m.setdefault(seg,{})
  m[f]=entry
 def build(m):
  items=[]
  for key,val in m.items():
   mode,h=('40000',build(val)) if type(val)==dict else val
   items.append((key.encode()+(b'/' if mode=='40000' else b''),f'{mode} {key}\0'.encode()+bytes.fromhex(h)))
  return oid(b''.join(b for _,b in sorted(items)),'tree')
 return build(nested)
def patch(f):
 d={}
 for segment in re.split('^--- ',Path(f).read_text(),flags=re.M)[1:]:
  first,second,*_=segment.splitlines()
  p=second.split('+++ b/')[1]
  assert first in ('a/'+p,'/dev/null') and p not in d,p
  d[p]=[]
  for hs in re.split(r'^@@ ',segment,flags=re.M)[1:]:
   head,*body=hs.splitlines(keepends=True)
   n,m,_,k=re.match(r'-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@',head).groups()
   old=[l[1:] for l in body if l[0] in ' -'];new=[l[1:] for l in body if l[0] in ' +']
   assert len(old)==int(m or 1) and len(new)==int(k or 1),(p,n)
   d[p].append((max(0,int(n)-1),old,new))
 return d
def patched(b,h):
 lines=b.decode().splitlines(keepends=True)
 for n,old,new in reversed(h):
  assert lines[n:n+len(old)]==old, (n,lines[n:n+1],old[:1])
  lines[n:n+len(old)]=new
 return ''.join(lines).encode()
for line in (out/'inputs.sha256').read_text().splitlines():
 h,p=line.split('  ',1);assert sha(Path(p).read_bytes())==h,p
t='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
b=obj('overlap1053/base.json'); a=b['A'];g=b['origin'];prev=b['tree']
assert a=='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
ops=[('206e96ead0d924cf971ac67209b93c79149343f1','e071cc99ed72108862adb90fce1931615df30be7',5), (g,'d3f1aea1773494a27ab22ff695850043c7acc5f6',3)]
T=index(t); A=index(a); assert tree(T)==t and tree(A)==git('rev-parse',a+'^{tree}').decode().strip()
delta=diff(g,a); rows={r['path']:r for r in b['rows']}
assert len(delta)==304 and delta==rows.keys()
assert len(diff(prev,t))==8 and not delta&diff(prev,t)
assert len(delta&diff(g,t))==14
data={}; records={}; held={}; skipped={}; i=dict(T)
def put(p,bts,via,mode='100644',source=None):
 assert not p.startswith('/') and '..' not in p.split('/') and mode in ('100644','100755')
 if p in data:assert records[p]['via']==['A'],(p,records[p])
 record=records.setdefault(p,dict(path=p,base=T.get(p,(None,None))[1],via=[]))
 record['via'].append(via)
 record.update(mode=mode,blob=oid(bts),sha256=sha(bts))
 if source:record['file']=source
 i[p]=mode,record['blob']
 data[p]=bts
def read(p):return data[p] if p in data else (get(t,p) if p in T else b'')
hist='scripts/migration-history-manifest.additions.json'; prefix='supabase/migrations/'
fix=patch('renumber1033/fixtures.patch'); fixhash={r[-1]:r for r in tsv('renumber1033/fixtures.tsv')}
ov=patch('overlap1053/four-tests-after-keys.patch'); states={r[0]:r for r in tsv('overlap1053/states.tsv')[1:]}
assert len(ov)==4 and len(fix)==23
for p,r in rows.items():
 assert r['base_blob']==T.get(p,('',None))[1] and r['A_blob']==A[p][1],p
 act=r['action']
 if act=='retain_A': put(p,get(a,p),'A',A[p][0])
 elif act=='hold_DB01' or act=='regenerate_from_frozen_export': held[p]=act
 elif act=='replace_by_sql_map':skipped[p]=r['target']
 elif act=='append_only_to_target_tree':assert p==hist
 elif act=='merge_tests_after_rpc934':
  before=read(p);after=patched(before,ov[p])
  assert sha(before)==states[p][-2] and sha(after)==states[p][-1]==r['sha256']
  put(p,after,r['source'])
 elif act=='repoint_fixture':
  first=p.endswith('/first-mail-gate.test.ts')
  before=Path('mail901/'+p).read_bytes() if first else get(a,p)
  after=patched(before,fix[p])
  assert sha(before)==fixhash[p][1] and sha(after)==fixhash[p][2]==r['sha256']
  if first:
   after=patched(after,patch('fixt1051/after-renumber.patch')[p]);assert after==Path('fixt1051/'+p).read_bytes()
  put(p,after,'mail901+renumber1033+fixt1051' if first else 'A+renumber1033',source='fixt1051/'+p if first else None)
 else: raise ValueError(act)
assert len(held)==9 and len(skipped)==17 and len(data)==277
print('A',len(delta),'overlap',len(delta&diff(g,t)),'prior SQL omitted',len(skipped),'unchanged A',250,'merged fixtures',len(ov)+len(fix),'pending DB01 and exports',len(held))
sql={}; old=json.loads(get(t,hist)); adjusted=obj('history1049/'+hist); prior=tsv('history1049/sources.tsv')
assert len(prior)==len(b['sql'])==19 and len(old['files'])==1041 and len(adjusted['files'])==1060
assert sha(get(t,hist))=='fda2e0a28801be7c4cc46b2634f38cba53485d9497f87d2f471ca0c70f76f2d8'
for r,(target,origin,detail,h) in zip(b['sql'],prior,strict=True):
 assert r['target']==prefix+target and origin==r['origin'] and h==r['sha256']==adjusted['files'][target]
 sql[target]=(r['source'],h)
assert dict(old['files'],**{n:h for n,(_,h) in sql.items()})==adjusted['files']
name='20270120679296_internal_offer_signature_lock.sql'
sql[name]=('order1063/forward.sql','2a5f7581fcfba55c467d5066f6ca1262fc174f258aaffc5c9d0b3b6aa688b206')
assert set(skipped.values())==set(prefix+n for n in list(sql)[:17])
assert [int(n.split('_')[0]) for n in sql]==list(range(20270120679277,20270120679297))
max_found=max(int(Path(p).name[:14]) for p in T if re.match(prefix+r'\d{14}_',p))
assert max_found==20270120679276
for n,(src,h) in sql.items():
 value=Path(src).read_bytes();assert sha(value)==h
 assert not any(p.startswith(prefix+n[:14]+'_') for p in T)
 assert not any(p.startswith(n[:14]+'_') for p in old['files'])
 assert b'proof912.' not in value and b'order1063_disposable' not in value
 put(prefix+n,value,'forward_sql',source=src)
adjusted['files'][name]=sql[name][1]
target=(json.dumps(adjusted,ensure_ascii=False,indent=2)+'\n').encode()
save(hist,target)
save('history.patch',''.join(difflib.unified_diff(get(t,hist).decode().splitlines(True),target.decode().splitlines(True),fromfile='a/'+hist,tofile='b/'+hist)).encode())
put(hist,target,'append_only',source='plan1064/'+hist)
print('target history',len(adjusted['files']),sha(target))
sign={r['path']:r for r in obj('sign1059/manifest.json')['files'] if r['changed']}
seen=set()
for k in ['app','tests']:
 for p,h in patch('sign1059/'+k+'.patch').items():
  assert p not in seen and p in sign
  assert A.get(p)==i.get(p),p
  after=patched(read(p),h);seen.add(p)
  assert sha(after)==sign[p]['sha256'] and after==Path('sign1059/work/'+p).read_bytes(),p
  put(p,after,'sign1059/'+k+'.patch',source='sign1059/work/'+p)
assert len(sign)==22 and seen==sign.keys()
extras={r['target']:r for r in obj('extra1050/app.json') if r['target'] not in seen}
status=patch('status930/status.patch')
assert extras.keys()==status.keys() and len(status)==2
for p,h in status.items():
 assert A.get(p)==i.get(p) and p not in data
 after=patched(read(p),h)
 assert sha(after)==extras[p]['patches'][0]['isolated_result_sha256']
 put(p,after,'status930/status.patch')
print('sign1059 17 app + 5 tests',len(sign),'status930',len(status))
for base,rev,expected in ops:
 d=diff(base,rev);assert len(d)==expected and not d & set(data) and not d & held.keys()
 assert not git('diff','--name-only',base,t,'--',*d)
 assert not git('diff','--name-only',base,a,'--',*d)
 O=index(rev)
 for p in sorted(d):
  assert not p.endswith('.sql') and not p.startswith('.github/')
  put(p,get(rev,p),rev,O[p][0])
 print('ops',rev,len(d))
assert not set(skipped)&data.keys()
for kind,p,line,before,after in tsv('history1049/remaining.tsv'):
 assert before in get(a,p).decode().splitlines()[int(line)-1],(p,line)
 if kind=='active':assert p in held and after in sql
for p in records:
 if 'db01' in p.lower() or p in ['__tests__/poa-native-profile-delta.test.ts','scripts/helpers/ediel-poa-contract-trigger-profile.native.ts']:
  records[p]['requires']='DB01_reconcile'
assert not any("proof912." in v.decode(errors='ignore') for v in data.values())
pending=[k for k in records if 'requires' in records[k]]
print('pending DB01-adjacent',len(pending))
staging=[]
for row in Path('verify891/patch.sha256').read_text().splitlines():
 h,path=row.split('  ');p=path.removeprefix('patch/')
 assert sha(Path('verify891/'+path).read_bytes())==h and p not in held
 staging.append(dict(path=p,base=i.get(p,(None,None))[1],source='verify891/'+path,sha256=h))
print('six staging files held separately',len(staging))
save('plan.json',dict(tree=t,A=a,origin=g,ops=ops,files=[records[p] for p in sorted(records)],skipOld=skipped,hold=held,conditionalStaging=staging,
    previewOnlyTreeWithoutDB01AndExports=tree(i)))
save('ready.tsv',(''.join(f"{r['mode']}\t{r['blob']}\t{r['sha256']}\t{r['path']}\t{r.get('file','+'.join(r['via']))}\n" for r in sorted(records.values(),key=lambda z:z['path']))).encode())
print('preview-only',tree(i),len(records),'files. Not a commit, submission or release.')
# Keep the separate receipt and staging candidates independently addressable.
variants={}
for line in (out/'variant.sha256').read_text().splitlines():
 h,f=line.split('  ',1);p=f.removeprefix('receipt1064/work/')
 assert sha(Path(f).read_bytes())==h and (p in seen or p=='lib/customer-contracts/receiptPayment.ts' and p not in i)
 if p in seen: assert Path('sign1059/work/'+p).read_bytes()==read(p)
 variants[p]=dict(base=i.get(p,(None,None))[1],source=f,sha256=h,blob=oid(Path(f).read_bytes()))
assert len(variants)==4
def project(files):
 x=dict(i)
 for p,r in files.items():
  assert x.get(p,(None,None))[1]==r['base']
  x[p]=('100644',r['blob'])
 return tree(x)
st={}
for r in staging:
 p=r['path'];assert i.get(p)==A.get(p) and p not in variants,p
 st[p]=dict(r,blob=oid(Path(r['source']).read_bytes()))
for p in ['e2e-staging-project.mjs','staging-c1-proof-findings.mjs']:
 assert (Path('verify891/patch/scripts/lib')/p).read_bytes()==read('scripts/lib/'+p)
save('variants.json',dict(receipt=variants,staging=st,receiptTree=project(variants),stagingTree=project(st),bothTree=project(dict(st,**variants))))
print('receipt1064',len(variants),'staging',len(st),'separate preview hashes valid')
# Exercise OPS on the selected implementation and tests. The canonical export is still outstanding.
code='scripts/gridex-ops-points-1-to-8-regression.cjs'
assert read(code)==get(ops[1][1],code)
node="""const {runInNewContext}=require('node:vm')
const input=JSON.parse(require('node:fs').readFileSync(0,'utf-8'))
const exists=p=>Object.hasOwn(input.files,p)
const fs={existsSync:exists,readFileSync:p=>{if(!exists(p))throw Error(p);return input.files[p]}}
runInNewContext(input.script,{require:key=>{if(key==='node:path')return {join:(root,name)=>name};if(key==='node:fs')return fs;throw Error(key)},process:{cwd:()=>'',exit:n=>{throw Error('OPS regression '+n)}},console})"""
references={p for p in re.findall(r"(?:assertAny|assertContains|assertNotContains|read)\('([^']+)'",read(code).decode()) if p in i}
references.update(p for p in re.findall(r"'([a-zA-Z0-9_/.\[\]()-]+[.](?:tsx|cjs|mjs|ts|sql))'",read(code).decode()) if p in i)
references.update(p for p in i if p.startswith('app/admin/customers/[id]/profile-actions') and p.endswith('.ts'))
print('OPS explicit sources',len(references),flush=True)
files={p:read(p).decode() for p in references}
for ref in (t,a):
 files['supabase/schema.sql']=get(ref,'supabase/schema.sql').decode()
 subprocess.run(['node','-e',node],input=json.dumps(dict(files=files,script=read(code).decode()),ensure_ascii=False).encode(),check=True)
 print('PASS OPS preview',ref,'with existing schema, rerun on canonical export',flush=True)
