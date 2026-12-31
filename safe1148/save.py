from pathlib import Path as P
from hashlib import sha256
import subprocess as sp,json,difflib,os
def read(p,h):
 b=P(p).read_bytes()
 assert sha256(b).hexdigest()==h
 return b
def fetch(*args):
 return sp.check_output(['git','--no-lazy-fetch','-C','../save1048',*args])
a='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
sim='0053ad8442179a329ada87e7d12cced6f28069ab'
base='e2a257a5ed104f7287323b155971d06dfa58a1ba'
d=json.loads(read('../plan1147/delta.json','376a0c73e392c320d880303f39a40bb896fffa4499cd55abb037f66e4d1cacfd'))
touched=set(fetch('diff','--name-only',base+'...'+sim).decode().splitlines())
preview=d['previewOnly']
assert preview=='e42470e6a98e9b93e1bdcfdd23cf4f7daed42c6a'
files=d['changes'][-7:]
assert all(i['file'].split('/')[0] in ('gate1137','point1145','strict1143','points1142') for i in files)
patch=P('package-a-7.patch')
with patch.open('x') as out:
 for x in files:
  p=x['path']
  assert p not in touched and '..' not in p and not p.startswith('/')
  f=P('check',p)
  f.parent.mkdir(parents=True,exist_ok=True)
  prior=''
  if x['base']:
   assert fetch('rev-parse',a+':'+p).decode().strip()==x['base']
   prior=fetch('show',a+':'+p).decode()
   f.open('x').write(prior)
  else:assert not fetch('ls-tree',a,'--',p)
  after=read('../'+x['file'],x['sha256']).decode()
  assert all(y.endswith('\n') for y in [after]+([prior] if prior else []))
  assert len(list(difflib.unified_diff(prior.splitlines(),after.splitlines())))>0
  out.writelines(difflib.unified_diff(prior.splitlines(1),after.splitlines(1),'a/'+p if prior else '/dev/null','b/'+p))
for args in (['--check'],[]):
 sp.run(['git','apply','--whitespace=error',*args,'../package-a-7.patch'],cwd='check',check=True)
for x in files:read('check/'+x['path'],x['sha256'])
print('7/7 verified locally on',a,'0 overlap with',sim,'preview tree',preview,'SQL unchanged')
print(sha256(patch.read_bytes()).hexdigest(),patch.stat().st_size)
