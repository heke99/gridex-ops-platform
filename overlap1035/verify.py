from pathlib import Path
import tempfile,hashlib,subprocess as sp, socket,sys,re,difflib,collections,json
root=Path.cwd()
assert root==Path(__file__).resolve().parent and root.name=='overlap1035' and __debug__
assert sys.argv[1:] in ([],['--prepare'])
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('run bash run.sh')
def sha(b):return hashlib.sha256(b).hexdigest()
def pin(path,digest):
 p=root.parent/path
 assert p.resolve()==p and p.is_file() and p.stat().st_nlink==1
 data=p.read_bytes()
 assert sha(data)==digest,path
 return data
def git(*args):return sp.check_output(['git','--no-lazy-fetch','-C',str(root.parent/'issuer973'),*args])
def blob(ref,path):return git('cat-file','blob',ref+':'+path)
def patch(d,b,reverse=False,check=False):
 argv=['patch','-s','-p1','-F0','--batch','--no-backup-if-mismatch','-R' if reverse else '-N']
 if check:argv+=['--dry-run']
 task=sp.run(argv,cwd=d,input=b,capture_output=True)
 assert task.returncode==(1 if check else 0),task.stdout[:190]
def unite(d,p,q,r):
 for name,data in [('prior',p),('base',q),('new',r)]:
  (d/name).write_bytes(data)
 for seq in [('prior','base','new'),('new','base','prior')]:
  result=sp.check_output(['git','--no-lazy-fetch','merge-file','-p',*seq],cwd=d)
  if seq[0]=='prior':answer=result
  else:assert answer==result
 return answer
def write(name,data):
 assert '/' not in name
 if sys.argv[1:] and not Path(name).exists():
  with Path(name).open('xb') as f:f.write(data)
 assert pin(root.name+'/'+name,sha(data))==data
base='699dced02487443afde1e68a1ce422246035cb75'
A='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
main='e2a257a5ed104f7287323b155971d06dfa58a1ba'
pr='33dd3589afe4df806f624860ce55c13aff644928'
extra='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
overlap=pin('merge933/overlap.tsv','ae44f932a3d41b912c279a4087c12b1a35ecc800621e93faa1af1dfec932f59e')
orig={row.split('\t')[0]:row.split('\t')[-1] for row in overlap.decode().splitlines() if '\tprepared-test\t' in row}
assert len(orig)==4
rpc=pin('rpc934/rpc934.patch','5e0e7183bda4ae8b1e0ec4e2c40b71789510db27b87e154e459d98289eb3efad').split(b'\ndiff --git ',1)[0]+b'\n'
assert rpc.count(b'\n+++ b/')==1
combined=dict(reversed(line.split(' ',1)) for line in pin('rpc934/combination.log','3e20872bae361321fe487ab50b9ba5b99defe71871e6f4ac031f06838b69a470').decode().splitlines()[1:])
def check_input(ref):
 assert git('merge-base',A,ref).decode().strip()==base
check_input(main);check_input(pr);check_input(extra)
def paths(x,y):
 return set(git('diff','--name-only',x,y,'--',*orig).decode().splitlines())
assert not paths('f2a8b02fe1e81d93e22fcf3c0939b41795c756dc',main)
assert not paths(pr,extra)
node='/workspace/gridex-kontroll/runtime/node_modules/node/bin/node'
case='__tests__/helpers/rpcCompanyCases.ts'
isolation='__tests__/r4456-rpc-company-isolation.test.ts'
def build(d):
 states={kind:{} for kind in ('base','a','pre','both','withrpc','all')}
 for path in orig:
  s=states['base'][path]=blob(base,path)
  a=states['a'][path]=blob(A,path)
  p=states['pre'][path]=blob(pr,path)
  assert p==blob(extra,path)
  t=states['both'][path]=unite(d,p,s,a)
  assert sha(t)==orig[path]
  for x,y in [(s,p),(a,t)]:
   assert collections.Counter(x.splitlines())<=collections.Counter(y.splitlines())
  f=d/path
  f.parent.mkdir(exist_ok=True,parents=True)
  f.write_bytes(p)
 patch(d,rpc)
 for path in orig:
  v=states['withrpc'][path]=(d/path).read_bytes()
  z=states['all'][path]=unite(d,v,states['base'][path],states['a'][path])
  assert sha(z)==combined[path]
  if path!=isolation:assert v==states['pre'][path]
  else:assert v!=states['pre'][path]
 def compare(key):assert all((d/p).read_bytes()==v for p,v in states[key].items())
 def diff(left,right):
  return ''.join(''.join(difflib.unified_diff(states[left][p].decode().splitlines(True),states[right][p].decode().splitlines(True),'a/'+p,'b/'+p)) for p in orig).encode()
 exact=diff('withrpc','all'); plain=diff('pre','both')
 assert plain==pin('merge933/four-tests.patch','00995fcc27ba4d5594103b73134ce5181e5a0ee3d8523e2e2a1c92a9080a0f03')
 for delta in [exact,plain]:
  minus=[l for l in delta.splitlines() if l.startswith(b'-') and not l.startswith(b'---')]
  assert len(minus)==4 and all(b'prepare:' in l or b'update ' in l for l in minus)
  assert not any(re.search(rb'(?:\.skip|\.only|\.todo)\b',l) for l in delta.splitlines() if l.startswith(b'+'))
  assert sum(l.startswith(b'+') and not l.startswith(b'+++') for l in delta.splitlines())==273
 patch(d,exact);compare('all');patch(d,exact,check=True)
 patch(d,exact,reverse=True);compare('withrpc');patch(d,rpc,reverse=True);compare('pre')
 patch(d,plain);compare('both');patch(d,plain,check=True)
 patch(d,rpc);compare('all')
 patch(d,rpc,reverse=True);compare('both');patch(d,plain,reverse=True);compare('pre')
 helper={name:blob(A,'__tests__/helpers/'+name+'.ts').decode() for name in ['firstZ03CompanyCases','signedSourceCompanyCases']}
 sp.run([node,str(root/'check.cjs')],input=json.dumps({'states':{k:{p:v.decode() for p,v in vals.items()} for k,vals in states.items()},'helpers':helper}).encode(),cwd=d,check=True)
 write('four-tests-after-rpc934.patch',exact)
 write('four-tests-before-rpc934.patch',plain)
 rows=['path\t'+'\t'.join(states)]
 for path in orig:rows.append(path+'\t'+'\t'.join(sha(s[path]) for s in states.values()))
 write('states.tsv',('\n'.join(rows)+'\n').encode())
 print('4 files, 273 insertions and 4 replaced fixture lines. Both merge directions, both patch orders and duplicate refusal verified.')
with tempfile.TemporaryDirectory(dir=root) as tmp:build(Path(tmp))
