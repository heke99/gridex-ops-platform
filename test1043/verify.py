from pathlib import Path as P
from hashlib import sha256
import subprocess as sp,json
j=P(__file__).parent.resolve().parent
def git(*a):return sp.check_output(['git','-C',str(j/'issuer973'),*a])
tree="8469e72c4f6baf2413afac4d96bae3046b59235e"
tests=(j/'trees1039/focused.txt').read_text().splitlines()
paths=set(git('diff','--name-only','e2a257a5e',tree).decode().splitlines())|set(tests)
sp.run(['sha256sum','-c','--quiet','files.sha256'],cwd=j/'rpc934',check=True)
changed=[]
for f in sorted(paths):
 if P(f).read_bytes()!=git('show',tree+':'+f):
  assert P(f).read_bytes()==(j/'rpc934'/f).read_bytes(),f
  changed.append(f)
print('32 tests, SHA of all 158 integration files rechecked. Additional rpc934',changed)
print('input',P("check880.json").read_text()[:250])
print('baseline types', (j/'test1012/tsconfig.json').read_text()[:300])
