from pathlib import Path
import os,json,re,subprocess,hashlib,collections,difflib
root=Path(__file__).parent.resolve()
os.chdir(root)
j=root.parent
a='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def sha(x):return hashlib.sha256(x).hexdigest()
def git(*x):return subprocess.check_output(['git',*x],cwd=j/'issuer973',env=dict(os.environ,GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL=''))
def raw(p):return git('show',a+':'+p)
def save(p,b):
 p=Path(p)
 p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
 assert p.resolve().is_relative_to(root) and not p.is_symlink()
 if p.exists():assert p.read_bytes()==b,p
 else:
  with p.open('xb') as f:f.write(b)
source={'contact923/integration.diff':'3d921c791cdd79f4dc967de9245ab0fdca1c00793100e1fb95e8b414779a5c14',
'contact923/lib/customer-contracts/signatureContact.ts':'12245b02ec8449f59bc07997455a7c9ba41d5400eff3a7b5492984780c787d6f',
'start935/app.patch':'13af9e7975af759f18be24b5e3e0606597deface6bb27ae129ced698885843af',
'start939/app.patch':'7ab0402ab4dafeec8fb6831d3074e3af960d6973e870bc27546c2769e1ee01a2'}
def apply(data,hunks):
 s=data.decode().splitlines(keepends=True)
 for n,before,after in reversed(hunks):
  assert s[n:n+len(before)]==before
  s[n:n+len(before)]=after
 return ''.join(s).encode()
def patches(b):
 for section in re.split('^--- ',b.decode(),flags=re.M)[1:]:
  p=section.splitlines()[1].split('+++ b/')[1]
  hs=[]
  for chunk in re.split(r'^@@ ',section,flags=re.M)[1:]:
   head,*lines=chunk.splitlines(keepends=True)
   n,m,_,k=re.match(r'-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@',head).groups()
   old=[l[1:] for l in lines if l[0] in ' -'];new=[l[1:] for l in lines if l[0] in ' +']
   assert len(old)==int(m or 1) and len(new)==int(k or 1)
   hs.append((max(0,int(n)-1),old,new))
  yield p,section.startswith('/dev/null'),hs
inputs={};files={};sources=collections.defaultdict(list)
online='lib/customer-contracts/onlineSigning.ts'
for s,digest in source.items():
 b=(j/s).read_bytes();assert sha(b)==digest
 if s.endswith('.ts'):
  p=s.split('/',1)[1]
  inputs[p]=b'';files[p]=b;sources[p].append(s)
  assert not git('ls-tree',a,p)
  continue
 for p,empty,hs in patches(b):
  if s.startswith('contact923/') and p!=online:continue
  if empty:assert not git('ls-tree',a,p)
  base=b'' if empty else raw(p)
  inputs[p]=base
  x=apply(base,hs)
  if not s.startswith('contact923/'):assert x==(j/s.split('/')[0]/'work'/p).read_bytes()
  if p in files:
   assert p==online
   # Only the two imports have the same starting position. Preserve both once.
   assert hs[0][0]==0 and hs[0][2][1:]==hs[0][1]
   # Verify both assembly directions byte-for-byte, also after the 2 contact changes.
   previous=next(pat for name,_,pat in patches((j/'contact923/integration.diff').read_bytes()) if name==p)
   merged=apply(files[p],[(n+sum(len(y)-len(z) for m,z,y in previous if m<=n),bef,aft) for n,bef,aft in hs])
   reverse=apply(x,[(0,previous[0][1][:0],previous[0][2][:1])]+[(n+sum(len(y)-len(z) for m,z,y in hs if m<n),bef,aft) for n,bef,aft in previous[1:]])
   assert reverse==merged
   x=merged
  files[p]=x;sources[p].append(s)
for s in ('start935/work/__tests__/takeover-stockholm-calendar-defaults.test.ts','start939/work/__tests__/r4456-early-start-request.test.ts'):
 p=s.split('/work/')[1]
 assert raw(p)==(j/s).read_bytes()
 files[p]=inputs[p]=raw(p);sources[p].append(s)
manifest=[];diff=''
for p,x in sorted(files.items()):
 save('work/'+p,x)
 app=not p.startswith('__tests__/')
 manifest.append(dict(path=p,deliver=app,base=sha(inputs[p]) if inputs[p] else None,sha256=sha(x),source=sources[p]))
 if app:diff+=''.join(difflib.unified_diff(inputs[p].decode().splitlines(True),x.decode().splitlines(True),fromfile='a/'+p if inputs[p] else '/dev/null',tofile='b/'+p,n=3))
assert sum(r['deliver'] for r in manifest)==9 and len(files)==13
assert {p:apply(inputs[p],h) for p,new,h in patches(diff.encode())}=={p:v for p,v in files.items() if not p.startswith('__tests__')}
save('app.patch',diff.encode())
save('manifest.json',(json.dumps(dict(A=a,source=source,files=manifest,patch=sha(diff.encode())),indent=2)+'\n').encode())
print('Nine app files, four unchanged test copies. Both orders match. SHA-256',sha(diff.encode()),sha(files[online]))
