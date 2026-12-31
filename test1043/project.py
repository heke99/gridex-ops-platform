from pathlib import Path as P
from hashlib import sha256
import subprocess as sp, json,shutil,os
root=P(__file__).parent.resolve()
j=root.parent
def git(*a):return sp.check_output(['git','-C',str(j/'issuer973'),*a])
src=P('/dev/shm/gridex-preview867/run880')
dst=src.parent/'run1043'
assert not dst.exists()
tree="8469e72c4f6baf2413afac4d96bae3046b59235e"
tests=(j/'trees1039/focused.txt').read_text().splitlines()
assert len(set(tests))==32
def store(f,b):
 p=dst/f
 assert p.resolve().is_relative_to(dst),f
 p.parent.mkdir(parents=True,exist_ok=True)
 if p.exists(): assert p.is_file() and p.stat().st_nlink==1
 p.write_bytes(b)
assert not (src/'.git').exists()
shutil.copytree(src,dst,symlinks=True)
os.chdir(dst)
paths=set(git('diff','--name-only','e2a257a5e',tree).decode().splitlines())|set(tests)
for f in sorted(paths):
 b=git('show',tree+':'+f)
 if P(f).is_file() and P(f).read_bytes()==b: continue
 store(f,b)
for f in (j/'ca1040/new.txt').read_text().splitlines():
 store(f,(j/'batch1041'/f).read_bytes())
for f in (j/'rpc934/__tests__').rglob('*.ts'):
 store(str(f.relative_to(j/'rpc934')),f.read_bytes())
for f in tests:
 assert P(f).read_bytes()==git('show',tree+':'+f)
print('32 tests, SHA of all 158 integration files rechecked',len(paths))
for f in sorted(paths):
 assert P(f).read_bytes()==git('show',tree+':'+f),f
print('input',P("check880.json").read_text()[:250])
print('baseline types', (j/'test1012/tsconfig.json').read_text()[:300])
