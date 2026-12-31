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

for dr in ('chain1086','price1120','lock1094','joint1128','bounds1108','plan1084','plan1125','context1102','session1098','constraint1099','both1118','credit1119','credit1119/v3','draft1081'):
 for f in P(dr).iterdir():
  if f.is_file() and f.suffix in ('.sql','.log','.cjs','.ts','.py','.sh','.md','.patch','.sha256','.json','.txt','.mjs'):add(f)
group('pg1075','post1103.log member31111.log ctx1102.log stateend1112.log')
group('pg1127','first.log credit3.log expand.py profile.py run.sh')
group('capture1105','verify.py pre.log')
group('shape1104','actual.py check.py normalize.js local-format.log norm.py')
group('both1118','work/__tests__/signed-contract-blocked-mail.test.ts')
group('pack1133','preserve.py')
previous=P('pack1090/segment1090.zip')
assert sha(previous.read_bytes())=='d2b4d31b2b4a96bf509c6fec47950d2484c0c3fe25f7cffb2d3086310021d132'
with zipfile.ZipFile(previous) as z:
 for name in list(files):
  if name in z.namelist() and files[name]==sha(z.read(name)):del files[name]
dest=P('pack1133/segment1133.zip')
with zipfile.ZipFile(dest,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
 for name,h in sorted(files.items()):z.write(name)
 z.writestr('inventory.sha256',''.join(h+'  '+n+'\n' for n,h in sorted(files.items())))
with zipfile.ZipFile(dest) as z:
 assert not z.testzip() and all(sha(z.read(n))==h for n,h in files.items())
print(len(files),dest.stat().st_size,sha(dest.read_bytes()))
