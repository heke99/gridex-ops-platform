from pathlib import Path
import subprocess as sp,re,os,sys,hashlib,difflib
v='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def read(p): return sp.check_output(['git','--no-lazy-fetch','-C','../save1048','show',v+':'+p]).decode()
seen=set()
def seed(name):
 f=os.path.normpath(name)
 if f in seen: return
 seen.add(f)
 p=f+'.ts'
 if f=='lib/billing/monthlyMeteringWindows':
  src=Path('../'+sys.argv[1]+'/work/'+p).read_text()
 else: src=read(p)
 dest=Path('work')/p;dest.parent.mkdir(exist_ok=True,parents=True);dest.write_text(src)
 print(p,len(src))
 if f in mocks: return
 for dep in re.findall(r'''^import (?!type )[^'"]*?['"]([^'"]+)['"]''',src,re.M):
  if dep.startswith('@/'):seed(dep[2:])
  elif dep.startswith('.'):seed(str(Path(f).parent/dep))
  else:print('EXTERNAL',dep)
mocks=set(re.findall("vi.mock\\('@/([^']+)'",Path('base.ts').read_text()))
for x in ['lib/billing/monthlyMeteringWindows','lib/metering/monthlyAutopilot',*mocks]:seed(x)
