"""Read-only proof of the already computed tree. No Git objects written."""
from pathlib import Path as P
import os,subprocess,re,json,hashlib,csv,collections
assert __debug__
os.environ.update(GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='')
def git(*a):return subprocess.check_output(['git',*a],cwd='../issuer973')
def lines(*a):return git(*a).decode().splitlines()
def get(rev,f):return git('show',rev+':'+f)
def sha(b):return hashlib.sha256(b).hexdigest()
def diff(x,y):return set(lines('diff','--no-renames','--name-only',x,y))
def blob(rev,f):return git('rev-parse',rev+':'+f).decode().strip()
def pin(f,h):
 x=P(f).read_bytes()
 assert sha(x)==h,f
 return x
a='33dd3589afe4df806f624860ce55c13aff644928'
b='e2a257a5ed104f7287323b155971d06dfa58a1ba'
c='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
d='12cde8061cf15458751979e0ebda303064cc2211'
o='173123200db6a0d5e114ba0df1b8d69812a1a4ef'
t='8469e72c4f6baf2413afac4d96bae3046b59235e'
f=lines('merge-base','--all',a,b)
assert f==lines('merge-base','--all',b,c)==['f2a8b02fe1e81d93e22fcf3c0939b41795c756dc']
assert lines('merge-base','--all',a,c)==[o]
assert not (diff(f[0],a)&diff(f[0],b))
assert not (diff(o,d)&diff(o,c))
print('first tree',d,'second tree',t)
def delta(x,y):return git('diff','--raw','--no-abbrev','--no-renames',x,y)
assert delta(f[0],a)==delta(b,d) and delta(f[0],b)==delta(a,d)
assert delta(o,c)==delta(d,t) and delta(o,d)==delta(c,t)
assert not git('diff','--check',b,t)
u=diff(b,t);v=diff(d,t);w=diff(b,d)
assert len(u)==158 and len(w)==120 and len(v)==43 and u==v|w
assert sorted(v)==P('../bind879/complete884.txt').read_text().splitlines()
print('all raw mode and blob pairs identical vs their common bases, no whitespace errors')
print('files over e2a',len(u),'over 12cde',len(v),'refined from pre-capture branch',sorted(v&w))
print('file groups',dict(sorted(collections.Counter(k.split('/')[0] for k in u).items())))
P('delta.tsv').write_text('change\tmode\tgitBlob\tpath\n'+''.join(('recipient' if f in v else 'issuer')+'\t'+z.split()[1]+'\t'+z.split()[3]+'\t'+f+'\n' for z in delta(b,t).decode().splitlines() for f in [z.split('\t',1)[1]]))
m='scripts/migration-history-manifest.additions.json'
man=lambda rev:json.loads(get(rev,m))['files']
new=man(t);prev=man(d)
assert len(new)==1040 and len(prev)==1034
assert {k:new[k] for k in prev}==prev
raw=P('../pg1029/params').read_text().split()
assert len(raw)==6
for k,z in enumerate(raw,79270):
 p,h=z.split('@')
 name=P(p).name
 assert name.startswith('202701206'+str(k)) and new[name]==h and name not in prev
 assert get(t,'supabase/migrations/'+name)==pin('../'+p,h)
print('six exact migrations confirmed in pg1029 and manifest. No 79276')
types=json.loads(get(t,'scripts/supabase-types-manifest.json'))
print('type manifest still',types['latest_migration'],'receipt',types['active_generated_outputs_origin']['workflow_run_id'])
assert sha(get(t,'supabase/schema.sql'))=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
# Verify all patch hunks in memory; no offset or fuzzy matching.
patch=pin('../rpc934/rpc934.patch','5e0e7183bda4ae8b1e0ec4e2c40b71789510db27b87e154e459d98289eb3efad').decode()
made={}
for section in patch.split('diff --git ')[1:]:
 f=section.splitlines()[0].split()[0][2:]
 old='' if '--- /dev/null' in section else get(t,f).decode()
 if old=='': assert not git('ls-tree',t,'--',f)
 xs=old.splitlines(True);cursor=0;ys=[]
 for item in section.split('\n@@ ')[1:]:
  header,hunk=item.split('\n',1)
  a1,n1,a2,n2=map(int,re.match(r'-(\d+),(\d+) \+(\d+),(\d+) @@',header).groups())
  start=max(0,a1-1)
  assert cursor<=start
  ys.extend(xs[cursor:start])
  assert len(ys)==a2-1
  body=hunk.splitlines(True)
  if not hunk.endswith('\n'): body[-1]+='\n'
  assert all(q[0] in ' +-' for q in body)
  before=[q[1:] for q in body if q[0]!='+']
  after=[q[1:] for q in body if q[0]!='-']
  assert before==xs[start:start+n1] and len(after)==n2 and len(before)==n1
  ys.extend(after);cursor=start+n1
 ys.extend(xs[cursor:])
 made[f]=''.join(ys).encode()
states=list(csv.DictReader(P('../overlap1035/states.tsv').read_text().splitlines(),delimiter='\t'))
for row in states:
 path=row['path'];current=get(t,path)
 assert sha(current)==row['pre'] and sha(made.get(path,current))==row['withrpc']
refs={r.split()[1]:r.split()[0] for r in P('../rpc934/combination.log').read_text().splitlines()[1:]}
for path,val in made.items():
 print('withrpc',path,sha(val))
 if '/helpers/' in path:assert sha(val)==refs[path]
 else:assert sha(val)=='ab559430f6e68934938f22d12a785de04808562df84d7f359d1b960f5eb23afa'
assert len(made)==3
# Standard Git file representation. Recompute just the 3 tree objects in memory.
def oid(kind,val):return hashlib.sha1(kind+b' '+str(len(val)).encode()+b'\0'+val).hexdigest()
def tree(path,overlay):
 rows={}
 for line in git('ls-tree','-z',t+(':'+path if path else '')).split(b'\0'):
  if line:
   inf,label=line.split(b'\t',1);mode,kind,h=inf.split()
   rows[label]=(mode.lstrip(b'0'),h.decode())
 groups={}
 for k,v in overlay.items():
  label,sep,rest=k.partition('/')
  if sep:groups.setdefault(label,{})[rest]=v
  else:rows[label.encode()]=(b'100644',oid(b'blob',v))
 for label,sub in groups.items():
  rows[label.encode()]=(b'40000',tree((path+'/' if path else '')+label,sub))
 return oid(b'tree',b''.join(rows[k][0]+b' '+k+b'\0'+bytes.fromhex(rows[k][1]) for k in sorted(rows,key=lambda label:label+(b'/' if rows[label][0]==b'40000' else b''))))
assert tree('',{})==t
assert tree('',{f:get(t,f) for f in made if '/registryRpcIsolation' not in f})==t
print('projected with RPC934 only, not written',tree('',made))
for stage in ['test1012','execution879']:
 root=P('../'+stage)
 files={str(f.relative_to(root)):f for sub in ('app','lib','__tests__') for directory,_,filenames in os.walk(root/sub,followlinks=True) for file in filenames for f in [P(directory)/file] if f.is_file() and f.suffix in ('.tsx','.ts')}
 names={f for f in files if git('ls-tree',t,'--',f)}
 bad=sorted(f for f in names if files[f].read_bytes()!=get(t,f))
 print(stage,len(names)-len(bad),'/',len(files),'byte identical to merged tree. Changed',bad,'absent',sorted(files.keys()-names))
print('Test inputs in types909/new.txt that changed vs 12cde',sorted(set(P('../types909/new.txt').read_text().splitlines()) & v))
assert 'lint=0\ntypes=0\nvitest=0' in P('../bind879/exit883').read_text()
assert len(set(P('../types909/new.txt').read_text().splitlines()))==52
assert len([x for x in v if x.endswith(('.ts','.tsx'))])==35
for group,ext,change in [('test1012/fixed.log','12cde8061cf1',v), ('bind879/test884.log','a296edc03',diff(c,t))]:
 text=re.sub(r'\x1b\[\d+m','',P('../'+group).read_text())
 paths=set(re.findall(r'(__tests__/[^\s]+\.test\.tsx?)\s+\(',text))
 print('prior',ext,len(paths),'test files, changed cases on disk vs tree',sorted(paths&change))
assert len([n for n in u if n.startswith('supabase/migrations/')])==33
assert all(not x.startswith('supabase/migrations/20270120679255') for x in u)
print('migration-source count from original',types['active_generated_outputs_origin']['migration_source']['count'],'+6 = 2412; 2413 once 79276 added if all other input paths are held')
x=set()
for group in ['test1012/fixed.log','bind879/test884.log']:
 text=re.sub(r'\x1b\[\d+m','',P('../'+group).read_text())
 x.update(re.findall(r'(__tests__/[^\s]+\.test\.tsx?)\s+\(',text))
x.update(k for k in v if k.endswith(('.test.ts','.test.tsx')))
known=set(lines('ls-tree','-r','--name-only',t,'__tests__/'))
assert x<=known
P('focused.txt').write_text(''.join(f+'\n' for f in sorted(x)))
print('focused sources',len(x),'plus full R4456 after applied rpc934 and completed canonical schema')
