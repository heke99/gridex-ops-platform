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



for dr in "route1150 missing1150 missing1152 missing1158 reload1150 reload1153 read1154 e731152 evidence1157 issue1158 joint1162 choice1160 gap1161 role1156 utilts1161 pair1163 summary1164 focused1165 expected1164 last1164 sources1166 race1167 capsule1168".split():
 assert P(dr).is_dir()
 for f in P(dr).rglob('*'):
  if f.is_file() and not set(['node_modules','.git','tmp','out'])&set(f.parts) and f.resolve()==f.absolute() and f.stat().st_size<2000000:
   assert not f.name.endswith(('.xml','.pem','.p12','.key','.env'))
   add(f)
add('pack1168/save.py')
previous=P('pack1149/segment1149.zip')
assert sha(previous.read_bytes())=='19d6ef2f56cc6c411032a940caa479e53813c132420b48788261e6396bfe7e34'
for path,digest in [
 ('expected1164/four/Frozen.sha256','88dd221801bc120c77f439422c5106226679672d4b4201594d5e260364d33419'),
 ('race1167/files.sha256','25e1b852506a58011688d756acf8c7d629054b4290d4627b84b12ddef212d9ef'),
 ('capsule1168/roles.patch','14100131caa7fe96d371df1594ab93332ca98be2a51684960ad015e0e1b182c5'),
 ('capsule1168/receipt.patch','d2b4a359da64b14911b5f6f7462a3b7a67c8ad9acfa492db91f19ddd3b769f22')]:
 assert files[path]==digest,path
dest=P('pack1168/segment1168.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
