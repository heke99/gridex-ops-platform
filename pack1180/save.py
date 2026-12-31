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





for dr in "preferred1178 scope1179 toggle1176 closure1180".split():
 assert P(dr).is_dir()
 for f in P(dr).rglob('*'):
  if f.is_file() and not set(['node_modules','.git','tmp','out'])&set(f.parts) and f.resolve()==f.absolute() and f.stat().st_size<2000000:
   assert not f.name.endswith(('.xml','.pem','.p12','.key','.env'))
   add(f)
add('pack1180/save.py')
add('pack1180/status.md')
previous=P('pack1177/segment1177.zip')
assert sha(previous.read_bytes())=='026331480a2f1651bd9b8917bed0f9ec5ed1c47f33c90213aa1f510357b29d57'
for path,digest in [
 ('scope1179/v4/proposal.patch','fb0cd891102cd2b164abcc49becceb1ad9b3e051ca2ebe8bdf7aa70dd7cf5f25'),
 ('scope1179/v4/suite.log','7afe8ce8c5f782649ba5ef37ca92a1af14ef2b03e059fe9c477e57c11b7d9564'),
 ('scope1179/types/four.log','258d928b6a6e1e5deda5b8c896975a7939d15a281e72b44a5f5176db6cf80f2a'),
 ('toggle1176/files.sha256','64d03d83130feb326d4ce5b56b7362301e8669a8bc907f7061069a84a652c38b')]:
 assert files[path]==digest,path
dest=P('pack1180/segment1180.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
