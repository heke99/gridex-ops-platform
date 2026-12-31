"""Static in-memory checks, no working tree or index edits. Run through bash run.sh."""
from pathlib import Path
import tempfile,hashlib,subprocess as sp,socket,sys,re,difflib,collections,json,os,csv,io
root=Path.cwd()
assert root==Path(__file__).resolve().parent and root.name=='overlap1053' and __debug__
assert sys.argv[1:] in ([],['--prepare'])
os.environ.update(GIT_OPTIONAL_LOCKS='0',GIT_ALLOW_PROTOCOL='',GIT_NO_LAZY_FETCH='1')
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('run bash run.sh')
def sha(b):return hashlib.sha256(b).hexdigest()
def pin(path,digest):
 p=root.parent/path
 assert p.resolve()==p and p.is_file()
 data=p.read_bytes()
 assert sha(data)==digest,path
 return data
def write(name,data):
 assert '/' not in name
 if sys.argv[1:] and not Path(name).exists():
  with Path(name).open('xb') as f:f.write(data)
 assert pin(root.name+'/'+name,sha(data))==data
def git(*args):return sp.check_output(['git','--no-lazy-fetch','-C',str(root.parent/'issuer973'),*args])
def blob(ref,path):return git('cat-file','blob',ref+':'+path)
def oid(b,kind=b'blob'):return hashlib.sha1(kind+b' '+str(len(b)).encode()+b'\0'+b).hexdigest()
def tree(ref,changes):
 b=b''
 for x in git('ls-tree','-z',ref).split(b'\0')[:-1]:
  head,path=x.split(b'\t');mode,kind,h=head.split()
  b+=mode.lstrip(b'0')+b' '+path+b'\0'+bytes.fromhex(changes.get(path.decode(),h.decode()))
 return oid(b,b'tree')
T='dfda71d92085248244c6e6764aa66c4e2e03eb20'
K='70d8a7917c31c5fc59a3e0458009061b11b2ca90'
base='699dced02487443afde1e68a1ce422246035cb75'
A='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
pr='33dd3589afe4df806f624860ce55c13aff644928'
P=pin('overlap1035/four-tests-after-rpc934.patch','d1b9b7ea18e8669e4e07a1ce862ee0b1a8b1663a279f999baeebdd8ed63e6cc9')
P0=pin('overlap1035/four-tests-before-rpc934.patch','00995fcc27ba4d5594103b73134ce5181e5a0ee3d8523e2e2a1c92a9080a0f03')
Q=pin('ca1051/keys.patch','c4882d0512b7df29ef8ace65648faafd043cde6ba8f2998501f3ca0146d3f90d')
table=list(csv.DictReader(io.StringIO(pin('overlap1035/states.tsv','f408c9ebc2a3fa18c4e480ce7fd13c1f8f2cc460bd3f1568da1fac21f2d7f0bf').decode()),delimiter='\t'))
paths=[r['path'] for r in table]
assert len(paths)==len(set(paths))==4
def diff(left,right):
 return ''.join(''.join(difflib.unified_diff(left[p].decode().splitlines(True),right[p].decode().splitlines(True),'a/'+p,'b/'+p)) for p in paths).encode()
def apply(files,delta,reverse=False):
 # Parse unified diffs, accepting exactly the given context bytes and coordinates.
 sep=re.split(rb'^--- a/',re.sub(rb'^(?:diff --git|index )[^\n]*\n',b'',delta,flags=re.M),flags=re.M)
 assert not sep[0] and len(sep)>1
 output=dict(files);seen=set()
 for section in sep[1:]:
  path,dest,hs=section.split(b'\n',2)
  assert dest==b'+++ b/'+path
  path=path.decode();assert path in paths and path not in seen;seen.add(path)
  original=files[path].splitlines(True);cursor=0;out=[]
  hunks=re.split(rb'^@@ ',hs,flags=re.M);assert not hunks[0]
  for hunk in hunks[1:]:
   head,text=hunk.split(b'\n',1)
   i,n,j,m=map(int,re.fullmatch(rb'-(\d+),(\d+) \+(\d+),(\d+) @@.*',head).groups())
   chunk=text.splitlines(True);assert all(l[0] in b'+- ' for l in chunk)
   a=[l[1:] for l in chunk if l[0] in b'- '];b=[l[1:] for l in chunk if l[0] in b'+ ']
   assert len(a)==n and len(b)==m
   if reverse:i,j,n,m,a,b=j,i,m,n,b,a
   assert i-1>=cursor and original[i-1:i-1+n]==a,(path,i)
   out.extend(original[cursor:i-1]);assert len(out)==j-1;out.extend(b)
   cursor=i-1+n
  output[path]=b''.join(out+original[cursor:])
 return output
def refuse(files,delta):
 try:apply(files,delta)
 except AssertionError:return
 raise AssertionError('duplicate or stale patch accepted')
def edits(src,ref):
 for tag,i,j,k,l in difflib.SequenceMatcher(None,src,ref,autojunk=False).get_opcodes():
  if tag!='equal':yield i,j,ref[k:l]
def compose(common,first,second):
 # Derive non-overlapping edits from each side. Apply to first by offset, without a fuzzy patch.
 result={}
 for p in paths:
  src=common[p].splitlines(True);target=first[p].splitlines(True)
  lhs=list(edits(src,target));rhs=list(edits(src,second[p].splitlines(True)))
  for i,j,add in reversed(rhs):
   assert all((b<=i and a<i) or (a>=j and a>i) for a,b,_ in lhs),(p,i,j,[(a,b) for a,b,_ in lhs])
   off=sum(len(v)-(b-a) for a,b,v in lhs if b<=i)
   assert target[i+off:j+off]==src[i:j]
   target[i+off:j+off]=add
  result[p]=b''.join(target)
 return result
def load(ref):return {p:blob(ref,p) for p in paths}
s=load(base);a=load(A);prfiles=load(pr);old=load(T)
both=apply(prfiles,P0);oldA=apply(old,P);fixed=apply(old,Q)
final=compose(old,fixed,oldA)
assert final==compose(old,oldA,fixed)
assert final==compose(s,fixed,a)==compose(s,a,fixed)
states=dict(base=s,a=a,pre=prfiles,both=both,withrpc=old,all=oldA,withkeys=fixed,final=final)
for row in table:
 for name,dig in row.items():
  if name!='path':assert sha(states[name][row['path']])==dig
assert tree(T,{})==T
def tree4(contents):
 helper=tree(T+':__tests__/helpers',{Path(p).name:oid(data) for p,data in contents.items() if '/helpers/' in p})
 tests=tree(T+':__tests__',dict(helpers=helper,**{Path(p).name:oid(data) for p,data in contents.items() if '/helpers/' not in p}))
 return tree(T,{'__tests__':tests})
assert tree4(fixed)==K
pa=diff(fixed,final)
# Keep both insertions in exactly their authored order, including repeated test separators.
def strict_key_delta():
 result=[]
 for path,part in zip(paths[2:],Q.split(b'diff --git ')[1:],strict=True):
  plus=[line[1:] for line in part.splitlines(True) if line.startswith(b'+') and not line.startswith(b'+++')]
  orig=oldA[path].splitlines(True);out=final[path].splitlines(True)
  i,=[index for index in range(len(out)) if out[index:index+len(plus)]==plus]
  assert orig[:i]+plus+orig[i:]==out and i>3 and i+3<len(orig)
  result.append(f'--- a/{path}\n+++ b/{path}\n@@ -{i-2},6 +{i-2},{6+len(plus)} @@\n'.encode())
  result.extend(b' '+x for x in orig[i-3:i]);result.extend(b'+'+x for x in plus)
  result.extend(b' '+x for x in orig[i:i+3])
 return b''.join(result)
qk=strict_key_delta()
assert apply(apply(old,Q),pa)==apply(apply(old,P),qk)==final
for x,y,patch in [(old,oldA,P),(old,fixed,Q),(fixed,final,pa),(oldA,final,qk)]:
 assert apply(y,patch,True)==x
 refuse(y,patch)
for x,patch in [(fixed,P),(oldA,Q),(old,pa),(old,qk)]:refuse(x,patch)
def edits_only(p):return [l for l in p.splitlines(True) if l.startswith((b'+',b'-')) and not l.startswith((b'+++',b'---'))]
assert edits_only(pa)==edits_only(P) and edits_only(qk)==edits_only(Q)
assert len(edits_only(qk))==37 and all(l.startswith(b'+') for l in edits_only(qk))
assert len(edits_only(pa))==277 and sum(l.startswith(b'-') for l in edits_only(pa))==4
assert not any(re.search(rb'(?:\.skip|\.only|\.todo)\b',l) for l in edits_only(pa)+edits_only(qk))
for item in [fixed,final]:
 assert b'present.size).toBeGreaterThanOrEqual(254)' in item[paths[-1]]
 assert item[paths[-1]].count(b'b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef')==1
 assert item[paths[-2]].count(b'gridex_grid_owner_name_key:')==1
helper={name:blob(A,'__tests__/helpers/'+name+'.ts').decode() for name in ['firstZ03CompanyCases','signedSourceCompanyCases']}
node='/workspace/gridex-kontroll/runtime/node_modules/node/bin/node'
ast=pin('overlap1035/check.cjs','7377f6228b64189df44633af47793af7d4ddd30398fca4ebedaedc5a70ffb9ac').decode()
assert ast.count("['withrpc','all']")==1
ast=ast.replace("['withrpc','all']","['withrpc','all'],['withkeys','final']")
sp.run([node,'-e',ast],input=json.dumps({'states':{k:{p:v.decode() for p,v in vals.items()} for k,vals in states.items()},'helpers':helper}).encode(),check=True)
m=json.loads(pin('extra1050/base.json','5932a1a272661ad54b98539a3b2cf2965e55c4a80bf5bd0b94641df24890d2d5'))
assert m['tree']==T and m['A']==A and m['origin']==base and m['overlap_count']==14 and len(m['rows'])==304
m['tree']=K
assert {p for p in paths if fixed[p]!=old[p]}==set(paths[2:])
assert [r['path'] for r in m['rows'] if r['action']=='merge_tests_after_rpc934']==paths
for row in m['rows']:
 p=row['path']
 if p not in paths:continue
 assert row['base_blob']==oid(old[p]) and row['A_blob']==oid(a[p]) and row['sha256']==sha(oldA[p])
 row.update(base_blob=oid(fixed[p]),source='overlap1053/four-tests-after-keys.patch',sha256=sha(final[p]))
write('base.json',(json.dumps(m,ensure_ascii=False,indent=2)+'\n').encode())
write('four-tests-after-keys.patch',pa)
write('keys-after-four-tests.patch',qk)
rows=['path\t'+'\t'.join(states)]
for p in paths:rows.append(p+'\t'+'\t'.join(sha(s[p]) for s in states.values()))
write('states.tsv',('\n'.join(rows)+'\n').encode())
print('In memory only. Both three-way merges and both strict patch directions match. Reverse, stale and duplicate checks passed.')
print('New input tree',K,'four test files after merge',tree4(final),'(does not include other A files)')
