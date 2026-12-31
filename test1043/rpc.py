from pathlib import Path as P
import subprocess as sp,hashlib,tarfile,os
root=P(__file__).parent.resolve()
j=root.parent
def git(*a):return sp.check_output(['git','-C',str(j/'issuer973'),*a])
tree='dfda71d92085248244c6e6764aa66c4e2e03eb20'
out=P('/dev/shm/gridex-preview867/run1043')
os.chdir(out)
include=['__tests__/helpers/','__tests__/r4456-rpc-company-isolation.test.ts','supabase/migrations/','scripts/supabase-types-manifest.json','scripts/migration-history-manifest.additions.json','supabase/schema.sql','lib/admin/accessModel.ts','scripts/ediel-registry-owner-baseline-native.test.ts','scripts/sql/ediel-registry-owner-baseline.sql']
files={v.split('\t',1)[1]:v.split()[2] for v in git('ls-tree','-r',tree,'--',*include).decode().splitlines()}
assert len([p for p in files if p.startswith('supabase/migrations')])==2313
p=sp.Popen(['git','-C',str(j/'issuer973'),'cat-file','--batch'],stdin=sp.PIPE,stdout=sp.PIPE)
n=0
for f,h in files.items():
 path=P(f)
 def matches():
  if not path.is_file():return False
  b=path.read_bytes()
  return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()==h
 if matches():continue
 assert path.resolve().is_relative_to(out),f
 assert not path.is_file() or path.stat().st_nlink==1,f
 p.stdin.write(h.encode()+b'\n');p.stdin.flush()
 actual,kind,size=p.stdout.readline().split()
 assert actual.decode()==h and kind==b'blob'
 b=p.stdout.read(int(size))
 assert p.stdout.read(1)==b'\n'
 path.parent.mkdir(parents=True,exist_ok=True)
 path.write_bytes(b);assert matches()
 n+=1
p.stdin.close();assert p.wait()==0
assert {str(f) for f in P('supabase/migrations').glob('*.sql')}=={f for f in files if f.startswith('supabase/migrations/') and f.endswith('.sql')}
print(len(files),'checked',n,'updated')
