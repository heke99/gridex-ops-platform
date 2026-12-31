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





for dr in "inbound1181 inbound1182 inbound1183 receive1184 fields1187 first1189/v2 hold1190".split():
 assert P(dr).is_dir()
 for f in P(dr).rglob('*'):
  if f.is_file() and not set(['node_modules','.git','tmp','out'])&set(f.parts) and f.resolve()==f.absolute() and f.stat().st_size<2000000:
   assert not f.name.endswith(('.xml','.pem','.p12','.key','.env'))
   add(f)
add('pack1197/save.py')
add('pack1197/status.md')
previous=P('pack1180/segment1180.zip')
assert sha(previous.read_bytes())=='718957af3825b8358910cd05af4ca314d0466ed3c937d4d81ff0ab0bde23ff70'
for path,digest in [
 ('first1189/v2/proposal.patch','f9f9d4599974e8c9f6b524dbce95666810b30ac6eae5ad35b466bd2f334f86b6'),
 ('hold1190/guard.sql.txt','d33a01604753e9f1804ef95550b7e126b57df0d7e3249c0baad51023060b51c8'),
 ('fields1187/first12.log','af20e4d085faad0176cab1dd28df157220fdd7bde5e5ae30062c9e7c781d0ec0'),
 ('receive1184/ordinary.log','1b9a7a1977bbfe2904bbd9544cc3362a47b363e7e72f36bb00fb551528675904')]:
 assert files[path]==digest,path
dest=P('pack1197/segment1197.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
