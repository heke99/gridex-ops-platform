import os,hashlib,zipfile,stat
from pathlib import Path as P
def sha(x):return hashlib.sha256(x).hexdigest()
prior=P('paket902/isolated1072.zip')
assert sha(prior.read_bytes())=='0469e93697142292f08d26be1bcf9ec2feac2d7a03960104a8ab567db31874bb'
files={}
def add(f):
 p=P(f)
 assert p.is_file() and p.resolve()==p.absolute() and p.stat().st_size<2000000
 assert not set(['node_modules','.git','tmp','out'])&set(p.parts)
 files[str(p)]=sha(p.read_bytes())
def group(d,paths):
 for f in paths.split():add(P(d)/f)
for dr in ('chain1080','agent1076','refs1082','first1076/v2','complaint1080','hold1078'):
 m=P(dr)/('final.sha256' if dr in ('first1076/v2','agent1076') else 'files.sha256')
 add(m)
 for l in m.read_text().splitlines():
  h,p=l.split('  ',1)
  f=m.parent/p
  assert sha(f.read_bytes())==h
  if '..' in f.parts:f=f.resolve().relative_to(P.cwd())
  if not f.is_symlink() and f.resolve()==f.absolute():add(f)
for dr in ('draft1081','lock1087','contract1074','contract1076','f27pg1077/origin'):
 for f in P(dr).iterdir():
  if f.is_file() and f.suffix in ('.sql','.log','.cjs','.ts','.py','.sh','.md','.patch','.sha256'):add(f)
group('pg1075','boundary.sql build.py profile.py run.sh combined.sql install1076.sql matrix1083.log omit1083.log strict1089.log race.log first.log')
group('fakemail1072','analysis.md profile.cjs profile-result.log partial.cjs partial-result.log f27-final.cjs mirror-final.cjs f27-final.log mirror-final.log f27-final.sha256 mirror-final.sha256 mkmirror.py mkf27.py verify-profile.py run-f27-final.sh run-mirror-final.sh')
group('pack1090','receipt.txt reuse.py preserve.py')
dest=P('pack1090/segment1090.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
