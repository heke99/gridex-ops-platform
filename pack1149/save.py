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


for dr in ('session1132','group1132','month1136','plan1139','plan1147','path1132','group1138','choice1136','wire1137','bill1136','bill1139','bill1141','bill1145','combined1142','combined1146','point1145','gate1137','issuer1136','strict1143/work','receipt1134','safe1148'):
 for f in P(dr).iterdir():
  if f.is_file() and f.suffix in ('.sql','.log','.cjs','.ts','.py','.sh','.md','.patch','.sha256','.json','.txt','.mjs','.inc'):
   if f.name not in ['part2.py','part2.sh','append.patch','with-append.patch','append.log','append.sh']:add(f)
group('points1142','base.ts append.patch final1141.log final1144.log final1145.log load.py both.sh vitest.config.mjs')
group('pack1149','save.py')
import json
for x in json.loads(P('plan1147/delta.json').read_text())['changes'][-7:]:
 add(x['file'])
 assert files[x['file']]==x['sha256']
for dr in ['issuer1136/__tests__']:
 for f in P(dr).glob('*.ts*'):add(f)
assert files['safe1148/package-a-7.patch']=='490c71dfd0c36306326b32b512d53cb4b8bee6c076a2af11a10675be8f5149df'
previous=P('pack1133/segment1133.zip')
assert sha(previous.read_bytes())=='b8d33f1ebd2da1f1a4c6e64c9118f3f166f439d120b9a137b2e1acb9fd82857a'
assert 'bill1145/result.log' in files and 'combined1146/types.log' in files
dest=P('pack1149/segment1149.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
