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




for dr in "switch1171 switch1172 writer1174 same1169 version1170 integration1173 exclusion1175 assert1175".split():
 assert P(dr).is_dir()
 for f in P(dr).rglob('*'):
  if f.is_file() and not set(['node_modules','.git','tmp','out'])&set(f.parts) and f.resolve()==f.absolute() and f.stat().st_size<2000000:
   assert not f.name.endswith(('.xml','.pem','.p12','.key','.env'))
   add(f)
add('pack1177/save.py')
add('pack1177/status.md')
previous=P('pack1168/segment1168.zip')
assert sha(previous.read_bytes())=='a16ffa608e62c8cfab7c7bf7b5748facdd3a7ad33efaa0c7b0ba0516abc3bb85'
for path,digest in [
 ('same1169/Frozen.sha256','e57108fd7fd26b6e1fd8f2da9f7c34972f436de24019598de28e5de97b4e06ba'),
 ('version1170/verified.sha256','76c3c8d4c2fdf1aa8c18c1e2bbc44d6e207c4eab2bfaec5b2c7931f3ec9cc857'),
 ('integration1173/full.log','fd0ea5feccdb345166d11f7f058535f92a8cb3f4948e8374671be293d2992404')]:
 assert files[path]==digest,path
for name,source in zip(['switch1172/v2/verifiedGridOwnerRoutes.ts','switch1171/v2.sql','exclusion1175/witness/writer.sql','exclusion1175/witness/guard.sql','exclusion1175/scope.sql','integration1173/final/frozen.ts'],P('integration1173/final/sources2').read_text().splitlines(),strict=True):
 assert files[name]==source.split()[-1],name
dest=P('pack1177/segment1177.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
