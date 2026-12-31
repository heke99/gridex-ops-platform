"""Generate private, byte-identical copies only. No database or git changes."""
from pathlib import Path
import os, re, hashlib, subprocess as sp, socket, sys, json, difflib, tempfile, collections
root=Path(__file__).resolve().parent
assert __debug__ and root.name=='renumber1033' and Path.cwd()==root
assert sys.argv[1:] in ([],['--prepare'])
create=bool(sys.argv[1:])
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('run with bash run.sh')
j=root.parent
h=lambda b:hashlib.sha256(b).hexdigest()
def pin(path,digest):
 p=j/path
 assert p.is_file() and p.resolve()==p and p.stat().st_nlink==1,p
 b=p.read_bytes()
 assert h(b)==digest,p
 return b
def frozen(name,digest):
 lines=pin(name,digest).decode().splitlines()
 d={path:hash for hash,path in (row.split('  ') for row in lines)}
 assert len(d)==len(lines)
 return d
def git(*args):
 return sp.check_output(['git','--no-lazy-fetch','-C',str(j/'issuer973'),*args])
def blob(ref,p):return git('cat-file','blob',ref+':'+p)
def changed(ref):return set(git('diff','--no-renames','--name-only','699dced02487443afde1e68a1ce422246035cb75',ref).decode().splitlines())
cap='scripts/supabase-types-manifest.json'
helper='__tests__/helpers/forwardMigration.ts'
M='supabase/migrations/'
prefix='202701206'
a='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
r='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
pre=(r,'33dd3589afe4df806f624860ce55c13aff644928','e2a257a5ed104f7287323b155971d06dfa58a1ba')
prior=set.union(*(changed(ref) for ref in pre))
A=changed(a)
overlap=pin('merge933/overlap.tsv','ae44f932a3d41b912c279a4087c12b1a35ecc800621e93faa1af1dfec932f59e')
assert prior&A=={row.split('\t')[0] for row in overlap.decode().splitlines()[1:]}
def numbers(ref):
 return {Path(p).name for p in git('ls-tree','-r','--name-only',ref,M).decode().splitlines() if re.fullmatch(r'\d{14}_.+\.sql',Path(p).name)}
before=set.union(*(numbers(ref) for ref in pre))
assert max(before).startswith(prefix+'79275_')
assert not any(f[:14]>=prefix+'79276' for f in before|numbers(a))
registry=json.loads(blob(r,'scripts/migration-history-manifest.additions.json'))['files']
assert len(registry)==1040
join=frozen('join928/inputs.sha256','210a5533c3a49a5e88cb1dbeba3809b5c645f204747904d318955ae56b610d04')
rel=frozen('release905/files.sha256','1484e468d72bdaf194fb25b4606484a3a059a94dd166ba74bca4d05964f4920f')
mail=frozen('mail901/files.sha256','6f9e7c36ee594f411c0a777450e5ba8705853cafb7f6423e816043b8e93e46a2')
rows=pin('join928/sources.tsv',join['sources.tsv']).decode().splitlines()
lm=pin('release905/moves.tsv',rel['moves.tsv']).decode().splitlines()
assert len(rows)==25 and len(lm)==17
moves=[];mapping={};previous={};files={};generated={}
for i,line in enumerate(rows):
 source,orig,key,digest=line.split('\t')
 assert key.startswith(prefix+str(79270+i)+'_') and join['sql/'+key]==digest
 data=pin('join928/sql/'+key,digest)
 if i<6:
  assert data==blob(r,M+key)==pin('pg1029/'+key,digest)
  assert key in before and registry[key]==digest
  continue
 name=prefix+str(79271+i)+key[14:]
 assert re.fullmatch(r'\d{14}_[a-z0-9_]+\.sql',name)
 assert name not in files and not re.search(rb'(?m)^\s*\\',data)
 if i<23:
  revision,old,priorname,priorhash=lm[i-6].split('\t')
  assert priorname==M+key and old in A-prior and old==M+prefix+str(79198+i-6 if i<22 else 79255)+key[14:]
  if i<22:
   assert revision==a[:9] and data==blob(a,old) and priorhash==digest and orig==old[len(M)+9:len(M)+14]
  else:
   assert revision=='mail901' and source=='mail901+contact923' and priorhash==mail[old]
   oldmail=pin('mail901/'+old,priorhash)
   patch=''.join(difflib.unified_diff(oldmail.decode().splitlines(True),data.decode().splitlines(True),'a/'+old,'b/'+priorname)).encode()
   assert patch==pin('plan929/mail.diff','cd7605dfe9b6c30725dd84fc8391668c4af1d5a8cd79444c501ab45166a576f3')
   assert data.count(pin('contact923/contact.sql','233872da7a9bafa2c86241ac3c9d548fcb19247e38ea4db326275f69dbdd360a'))==1
  stem=old[len(M):-4]
  mapping[stem]=name[:-4];previous[stem]=key[:-4]
 else:
  assert source==('terms918' if i==23 else 'scan921')
  old=source+'/version.sql'
  assert pin(old,digest)==data
 files[name]=digest;generated[name]=data
 moves.append('\t'.join([old,key,name,digest]))
assert len(files)==19 and len(set(files.values()))==19 and len(mapping)==len(previous)==17
assert {n for n in numbers(a) if n>=prefix+'79198'}=={k+'.sql' for k in mapping}
assert [int(f[9:14]) for f in files]==list(range(79277,79296))
assert not any(x[:14] in {f[:14] for f in files} for x in registry)
generated['moves.tsv']=('\n'.join(moves)+'\n').encode()
generated['params']=(' '.join(root.name+'/'+k+'@'+v for k,v in files.items())+'\n').encode()
generated['append-only.json']=(json.dumps({'files':files},indent=2)+'\n').encode()
def pattern(m):
 return re.compile(r"(?<![A-Za-z0-9_])("+'|'.join(map(re.escape,m))+r")(\.sql)?(?=['`\"])")
rx=pattern(mapping)
inverse={v:k for k,v in mapping.items()}
back=pattern(inverse)
def apply(s,lookup,regexp):
 return regexp.subn(lambda m:lookup[m[1]]+(m[2] or ''),s)
def diff(src,dst,path):
 return ''.join(difflib.unified_diff(src.splitlines(True),dst.splitlines(True),'a/'+path,'b/'+path,n=2))
srcs={};final={};delta=[];index=[];calls=[];original_delta=[]
for line in pin('release905/fixtures.tsv',rel['fixtures.tsv']).decode().splitlines():
 ref,oldsha,older,count,path=line.split('\t')
 assert path in A-prior and path not in srcs
 if ref==a[:9]:source=blob(a,path)
 else:
  assert ref=='mail901' and path=='__tests__/first-mail-gate.test.ts' and mail[path]==oldsha
  source=pin('mail901/'+path,oldsha)
 assert h(source)==oldsha
 text=source.decode()
 check,n=apply(text,previous,rx)
 assert h(check.encode())==older and n==int(count)>0
 original_delta.append(diff(text,check,path))
 result,n2=apply(text,mapping,rx)
 assert n2==n and len(text)==len(result)
 assert apply(result,inverse,back)==(text,n) and apply(result,mapping,rx)==(result,0)
 assert not re.search(r'20270120679(?:19[89]|20[0-9]|21[0-3]|255)',result)
 for m in rx.finditer(text):
  line=text[text.rfind('\n',0,m.start())+1:m.start()]
  if 'supabase/migrations/' in line:kind='read'
  elif 'isCaptured(' in line:kind='capture'
  elif 'applyForwardMigration(' in line or path=='__tests__/production-negative-spot-only.test.ts':kind='forward'
  else:raise ValueError(path)
  if path=='__tests__/first-mail-gate.test.ts' and m[1].startswith(prefix+'79209_'):
   assert ".split('-- Keep automation preferences')[0]" in result
   kind='prefix'
  if kind!='forward':assert m[2]=='.sql'
  newname=mapping[m[1]]
  calls.append(dict(path=path,kind=kind,name=newname+(m[2] or ''),hash=files[newname+'.sql']))
 index.append('\t'.join([ref,oldsha,h(result.encode()),count,path]))
 srcs[path]=source;final[path]=result.encode()
 delta.append(diff(text,result,path))
assert ''.join(original_delta).encode()==pin('release905/fixtures.patch',rel['fixtures.patch'])
assert len(calls)==36 and len(final)==len(srcs)==23
assert collections.Counter(c['kind'] for c in calls)==dict(read=7,capture=1,prefix=1,forward=27)
generated['fixtures.patch']=''.join(delta).encode()
generated['fixtures.tsv']=('\n'.join(index)+'\n').encode()
dynamic={}
for label in ['ediel_message_session_metadata','ediel_unresolved_notice_columns']:
 path='__tests__/'+label.replace('_','-')+'.test.ts'
 expression=re.search(r"filter\(name => /([^)]+)/\.test\(name\)\)",blob(a,path).decode())[1]
 assert expression==r'^\d{14}_'+label+r'\.sql$'
 found=[name for name in before|set(files) if re.fullmatch(expression,name)]
 assert len(found)==1 and found[0] in files
 dynamic[expression]=found[0]
 calls.append(dict(path=path,kind='dynamic',name=found[0],hash=files[found[0]]))
assert {c['name'].removesuffix('.sql')+'.sql' for c in calls}==set(list(files)[:17])
assert all(blob(ref,helper)==blob(a,helper) for ref in pre)
with tempfile.TemporaryDirectory(dir=root,prefix='probe-') as name:
 d=Path(name)
 def put(path,data):
  p=d/path
  p.parent.mkdir(parents=True,exist_ok=True)
  with p.open('xb') as f:f.write(data)
 for key in files:put(M+key,generated[key])
 for k,data in srcs.items():put(k,data)
 put(helper,blob(a,helper));put(cap,blob(a,cap))
 put('resolve.mjs',pin('release905/resolve.mjs',rel['resolve.mjs']))
 def patch(reverse=False,dry=False):
  command=['patch','-s','-p1','-F0','--batch','--no-backup-if-mismatch','-R' if reverse else '-N']
  if dry:command+=['--dry-run']
  proc=sp.run(command,cwd=d,input=generated['fixtures.patch'],capture_output=True)
  assert proc.returncode==(1 if dry else 0),proc.stdout[:160]
  assert all((d/p).read_bytes()==v for p,v in (srcs if reverse else final).items())
 patch();patch(dry=True)
 payload={'calls':calls,'dynamic':dynamic,'expected':files,'fixtures':list(final)}
 sp.run(['/workspace/gridex-kontroll/runtime/node_modules/node/bin/node','--no-warnings','--experimental-strip-types','resolve.mjs'],cwd=d,input=json.dumps(payload).encode(),check=True)
 patch(reverse=True)
def write_or_check(path,data):
 p=root/path
 assert p.parent==root and p.name==path
 if create and not p.exists():
  with p.open('xb') as f:f.write(data)
 assert pin(root.name+'/'+path,h(data))==data
for path,data in generated.items():write_or_check(path,data)
assert sorted(p.name for p in root.glob('*.sql'))==list(files)
assert all(re.fullmatch(r'renumber1033/[A-Za-z0-9._-]+\.sql@[0-9a-f]{64}',s) for s in generated['params'].decode().split())
print('19 byte-identical copies 79277..79295. 17 covered by fixture resolution, 2 by locked sources only.')
print('23 fixture files, 36 one-pass references plus 2 suffix lookups. Duplicate patch refused. Original restored in temporary copy.')
print('14 Git overlaps unchanged. No old migration status or SQL installation checked.')
print('params sha256',h(generated['params']))
