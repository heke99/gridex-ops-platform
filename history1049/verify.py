from pathlib import Path
import hashlib,subprocess as sp, json, re, difflib,os
assert __debug__
pwd=Path(__file__).parent.resolve()
j=pwd.parent
assert Path.cwd()==pwd and pwd.name=='history1049'
def git(*a):return sp.check_output(['git','--no-lazy-fetch','-C',str(j/'issuer973'),*a])
def blob(ref,path):return git('cat-file','blob',ref+':'+path)
def sha(b):return hashlib.sha256(b).hexdigest()
def pin(path,h):
 p=j/path
 assert p.resolve()==p and p.stat().st_nlink==1
 b=p.read_bytes()
 assert sha(b)==h,path
 return b
def store(path,b):
 p=pwd/path
 assert p.resolve()==p and p.is_relative_to(pwd)
 p.parent.mkdir(parents=True,exist_ok=True)
 if not p.exists():
  with p.open('xb') as f:f.write(b)
 assert p.read_bytes()==b and p.stat().st_nlink==1
def unique(items):
 d=dict(items)
 assert len(d)==len(items)
 return d
def files(data):
 d=json.loads(data,object_pairs_hook=unique)
 assert list(d)==['files']
 return d['files']
def refs(ref):
 names=git('ls-tree','-r','--name-only',ref,'supabase/migrations/').decode().splitlines()
 assert [n for n in names if not n.endswith('.sql')]==['supabase/migrations/migration-history-manifest.additions.snippet.json']
 return {Path(n).name for n in names if n.endswith('.sql')}
def dump(d):return (json.dumps(d,ensure_ascii=False,indent=2)+'\n').encode()
tree='dfda71d92085248244c6e6764aa66c4e2e03eb20'
parent='699dced02487443afde1e68a1ce422246035cb75'
first='7c74706a18778d3b53c7ea43f669d62cd0914c45'
second='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
hist='scripts/migration-history-manifest.additions.json'; m='supabase/migrations/'
prefix='202701206'
assert git('cat-file','-t',tree)==b'tree\n'
assert git('merge-base',first,second).strip().decode()==first
assert git('rev-parse',first+'^2').decode().strip()==parent
old=blob(tree,hist); initial=files(old)
assert sha(old)=='fda2e0a28801be7c4cc46b2634f38cba53485d9497f87d2f471ca0c70f76f2d8'
assert dump({'files':initial})==old and len(initial)==1041
assert blob(first,hist)==blob(second,hist)
a=files(blob(first,hist)); previous=files(blob(parent,hist))
assert len(previous)==1005 and len(a)==1021 and previous.items()<=a.items() and previous.items()<=initial.items()
prot='20270120679276_registry_review_owner_history.sql'
assert initial[prot]=='f4fc2e90130c044f0f07430c15c3eff232d2c158cd4c55141f6ba52c84c77fc8'
nr=refs(tree)
assert max(n[:14] for n in nr if re.match(r'^\d{14}_',n))==prefix+'79276'
ren='renumber1033/'
manifest=pin(ren+'files.sha256','3915ce2ea1970c350682821fef12fce331eb1b4cc15ee649222fa8459c0fcdc4')
frozen=unique([(fn,h) for h,fn in [row.split('  ') for row in manifest.decode().splitlines()]])
for file,h in frozen.items():pin(ren+file,h)
extra=files(pin(ren+'append-only.json',frozen['append-only.json']))
assert len(extra)==19 and len(set(extra.values()))==19
assert [n[:14] for n in extra]==[prefix+str(k) for k in range(79277,79296)]
assert {n[:14] for n in extra}.isdisjoint(n[:14] for n in nr)
assert set(extra.values()).isdisjoint(initial.values())
assert len(nr)==2312
join=pin('join928/inputs.sha256','210a5533c3a49a5e88cb1dbeba3809b5c645f204747904d318955ae56b610d04')
joined=unique([(fn,h) for h,fn in [row.split('  ') for row in join.decode().splitlines()]])
mail=pin('mail901/files.sha256','6f9e7c36ee594f411c0a777450e5ba8705853cafb7f6423e816043b8e93e46a2')
mailed=unique([(fn,h) for h,fn in [row.split('  ') for row in mail.decode().splitlines()]])
mapping={}; sourcefiles=[]; labels=[]
for i,row in enumerate(pin(ren+'moves.tsv',frozen['moves.tsv']).decode().splitlines()):
 orig,copy,name,digest=row.split('\t')
 assert name==list(extra)[i] and extra[name]==digest==frozen[name]==joined['sql/'+copy]
 b=pin(ren+name,digest)
 assert pin('join928/sql/'+copy,digest)==b
 if i<17:
  fname=Path(orig).name
  assert fname[:14]==prefix+str(79198+i if i<16 else 79255)
  assert fname[14:]==name[14:] and fname not in nr and fname not in initial
  sourcefiles.append(fname)
  mapping[fname.removesuffix('.sql')]=name.removesuffix('.sql')
  if i<16:
   assert b==blob(first,orig)==blob(second,orig) and a[fname]==digest
   label='7c74706a187=75b659c47'
  else:
   assert fname not in a and sha(blob(second,orig))=='6421019c3cd1ad62f0c4829c0181c479415f7518327d311839245e0a40a633f3'
   prior=pin('mail901/'+orig,mailed[orig])
   assert b.count(pin('contact923/contact.sql','233872da7a9bafa2c86241ac3c9d548fcb19247e38ea4db326275f69dbdd360a'))==1
   assert ''.join(difflib.unified_diff(prior.decode().splitlines(True),b.decode().splitlines(True),'a/'+orig,'b/'+m+copy)).encode()==pin('plan929/mail.diff','cd7605dfe9b6c30725dd84fc8391668c4af1d5a8cd79444c501ab45166a576f3')
   label='mail901+contact923'
 else:
  assert orig==['terms918/version.sql','scan921/version.sql'][i-17] and pin(orig,digest)==b
  label=orig.split('/')[0]
 labels.append('\t'.join([name,orig,label,digest]))
assert len(labels)==19 and len(mapping)==17
assert set(sourcefiles[:16])==refs(first)-refs(parent)==set(a)-set(previous)
assert set(sourcefiles)==refs(second)-refs(parent)
assert not set(f[:14] for f in sourcefiles)&set(n[:14] for n in nr)
assert previous.items()<=initial.items()
combined=dump({'files':{**initial,**extra}})
assert combined.startswith(old[:-7]) and len(files(combined))==1060
assert list(files(combined).items())[:1041]==list(initial.items())
assert list(files(combined).items())[1041:]==list(extra.items())
store(hist,combined)
store('sources.tsv',('\n'.join(labels)+'\n').encode())
patch=''.join(difflib.unified_diff(old.decode().splitlines(True),combined.decode().splitlines(True),'a/'+hist,'b/'+hist,n=2))
store('history.patch',patch.encode())
print('Base tree',tree, '79276 SHA256',initial[prot])
print('Existing',len(initial),sha(old),'new',len(extra),'final',len(files(combined)),sha(combined),len(combined),'bytes')
# Verify the existing reference patch using both historical Git inputs.
rx=re.compile('(?<![A-Za-z0-9_])('+'|'.join(map(re.escape,mapping))+r''')(\.sql)?(?=['`"])''')
delta=[];count=0;fixtures=set()
for line in pin(ren+'fixtures.tsv',frozen['fixtures.tsv']).decode().splitlines():
 ref,source,final,n,path=line.split('\t')
 assert path not in fixtures
 fixtures.add(path)
 if ref=='75b659c47':
  before=blob(second,path)
  assert before==blob(first,path)
 else:
  assert ref=='mail901' and path=='__tests__/first-mail-gate.test.ts'
  before=pin('mail901/'+path,mailed[path])
  assert before!=blob(second,path)
 assert sha(before)==source
 after,replaced=rx.subn(lambda m:mapping[m[1]]+(m[2] or ''),before.decode())
 assert sha(after.encode())==final and replaced==int(n)
 count+=replaced
 delta.extend(difflib.unified_diff(before.decode().splitlines(True),after.splitlines(True),'a/'+path,'b/'+path,n=2))
assert len(fixtures)==23 and count==36
assert ''.join(delta).encode()==pin(ren+'fixtures.patch',frozen['fixtures.patch'])
assert not fixtures & set(git('diff','--name-only',parent,tree).decode().splitlines())
for stem in ['ediel_message_session_metadata','ediel_unresolved_notice_columns']:
 f='__tests__/'+stem.replace('_','-')+'.test.ts'
 assert blob(first,f)==blob(second,f)
 expr=r'^\d{14}_'+stem+r'\.sql$'
 assert expr.encode() in blob(second,f)
 assert [n for n in nr|set(extra) if re.fullmatch(expr,n)]==[n for n in extra if re.fullmatch(expr,n)] and len([n for n in extra if re.fullmatch(expr,n)])==1
cap='scripts/supabase-types-manifest.json'
for ref in (tree,first,second):
 assert blob(ref,'__tests__/helpers/forwardMigration.ts')==blob(first,'__tests__/helpers/forwardMigration.ts')
 print(ref[:11],'capture',json.loads(blob(ref,cap))['latest_migration'])
print('23 fixture sources, 36 exact changes and 2 dynamic references. Old 79255 missing from A additions. 79293 bound to mail901+contact923.')
print('Git-only history. No assertion about applied migrations in any environment.',flush=True)
sp.run(['/workspace/gridex-kontroll/runtime/node_modules/node/bin/node','check.cjs'],check=True)
def delta(ref):return set(git('diff','--no-renames','--name-only',parent,ref).decode().splitlines())
both=delta(tree)&delta(second)
overlap=pin('merge933/overlap.tsv','ae44f932a3d41b912c279a4087c12b1a35ecc800621e93faa1af1dfec932f59e')
assert both=={x.split('\t')[0] for x in overlap.decode().splitlines()[1:]} and len(both)==14
# Separate the historical capture comments from still-active DB01 bindings.
def references(ref):
 r=sp.run(['git','--no-lazy-fetch','-C',str(j/'issuer973'),'grep','-nE','202701206(7919[89]|7920[0-9]|7921[0-3]|79255)',ref,'--','__tests__','scripts','app','lib','.github',':!scripts/*manifest*.json'],stdout=sp.PIPE)
 assert r.returncode in (0,1)
 return [row.split(':',3)[1:] for row in r.stdout.decode().splitlines()]
assert references(tree)==[]
remaining=[];actual=0;comments=0
for path,num,text in references(second):
 if path in fixtures:continue
 if text.lstrip().startswith(('#','//')):
  remaining.append('comment\t'+path+'\t'+num+'\t'+re.search(r'202701206\d{5}',text)[0]+'\t-')
  comments+=1
 else:
  assert path in both
  hits=rx.findall(text)
  assert len(hits)==1,(path,num)
  stem,sfx=hits[0];assert sfx=='.sql'
  remaining.append('active\t'+path+'\t'+num+'\t'+stem+sfx+'\t'+mapping[stem]+sfx)
  actual+=1
assert actual==6 and comments==4
store('remaining.tsv',('\n'.join(remaining)+'\n').encode())
print('14 Git overlaps remain. Outside the 23 fixture files, 6 active DB01 references and 4 comments referring to prior history.')
