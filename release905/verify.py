"""Private, no checkout. Verify a fixture path patch on a compact ephemeral copy."""
from pathlib import Path
import collections, difflib, hashlib, json, os, re, subprocess as sp, sys, tempfile
ROOT=Path(__file__).resolve().parent
REPO=Path(os.environ.get("RELEASE905_REPO","/tmp/gridex-maintenance870"))
JOIN=ROOT.parent/'join904'
MAIL=ROOT.parent/'mail901'
base='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
registry='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
prefix='202701206'
M='supabase/migrations/'
fixture='__tests__/first-mail-gate.test.ts'
helper='__tests__/helpers/forwardMigration.ts'
capture='scripts/supabase-types-manifest.json'
node='/workspace/gridex-kontroll/runtime/node_modules/node/bin/node'
oldnums=list(range(79198,79214))+[79255]
old=prefix+'79(19[89]|20[0-9]|21[0-3]|255)'
def check(cond,label):
 if not cond: raise RuntimeError(label)
def git(*args):
 return sp.check_output(['git','--no-lazy-fetch','-C',str(REPO),*args],env={**os.environ,'GIT_OPTIONAL_LOCKS':'0','GIT_TERMINAL_PROMPT':'0'})
def blob(rev,path): return git('cat-file','blob',rev+':'+path)
def sha(b): return hashlib.sha256(b).hexdigest()
def sure(path,h):
 b=path.read_bytes()
 check(sha(b)==h,str(path))
 return b
prepare=sys.argv[1:]==['--prepare']
check(prepare or not sys.argv[1:],'usage: verify.py [--prepare]')
def artifact(name,data):
 f=ROOT/name
 if prepare: f.write_bytes(data)
 check(f.read_bytes()==data,'artifact '+name)
def migrations(rev):
 return {p[len(M):] for p in git('ls-tree','-r','--name-only',rev,M).decode().splitlines() if p.endswith('.sql') and p[len(M):len(M)+14].isdigit()}
prior,latest=map(migrations,[base,registry])
check(max(latest).startswith(prefix+'79275_'),'registry range')
rows=sure(JOIN/'sources.tsv','db397473fea3ccbc12cf3bcbaf6eed2f8eb9c06763a81d027c42b925d18b1ad7').decode().splitlines()
check(len(rows)==23,'23 rows')
mailhash={k:h for h,k in (r.split('  ') for r in sure(MAIL/'files.sha256','6f9e7c36ee594f411c0a777450e5ba8705853cafb7f6423e816043b8e93e46a2').decode().splitlines())}
mapping={};expected={};sqls={};moves=[]
for i,row in enumerate(rows):
 rev,oldno,name,digest=row.split('\t')
 check(name.startswith(prefix+str(79270+i)+'_'),name)
 data=sure(JOIN/'sql'/name,digest)
 if i<6:
  check(rev==registry[:9] and data==blob(registry,M+name),name)
  continue
 check(int(oldno)==oldnums[i-6],oldno)
 src=prefix+oldno+'_'+name.split('_',1)[1]
 if oldno=='79255':
  check(rev=='mail901',rev)
  before=sure(MAIL/M/src,mailhash[M+src])
 else:
  check(rev=='7c74706a1',rev)
  before=blob(base,M+src)
 check(before==data and src in prior and src not in latest and name not in prior|latest,src)
 check(not re.search(old,before.decode()),src+' embedded number')
 mapping[src[:-4]]=name[:-4];expected[name]=digest;sqls[name]=data
 moves.append('\t'.join([rev if oldno=='79255' else base[:9],M+src,M+name,digest]))
check({p for p in prior if p>=prefix+'79198'}=={s+'.sql' for s in mapping},'unexpected additions')
combined=latest|set(expected)
check(len({n[:14] for n in expected})==17 and all(sum(f[:14]==n[:14] for f in combined)==1 for n in expected),'target collision')
artifact('moves.tsv',('\n'.join(moves)+'\n').encode())
paths=['*.ts','*.tsx','*.mjs','*.cjs','*.js','*.py','*.sh','*.jsx','*.mts','*.cts','*.yml','*.yaml']
def scan(rev):
 p=sp.run(['git','--no-lazy-fetch','-C',str(REPO),'grep','--threads=1','-lE',old,rev,'--',*paths],
          stdout=sp.PIPE,env={**os.environ,'GIT_OPTIONAL_LOCKS':'0','GIT_TERMINAL_PROMPT':'0'})
 check(p.returncode in (0,1),'source scan')
 return {v.split(':',1)[1] for v in p.stdout.decode().splitlines()}
excluded={'.github/workflows/ediel-db01-current-native.yml','__tests__/ediel-db01-current-write-api-observation.test.ts',
 'scripts/helpers/ediel-db01-reader-catalog.py','scripts/helpers/ediel-poa-contract-trigger-profile.native.ts'}
raw=scan(base)
check(excluded<=raw,raw)
check(not scan(registry)-excluded,'new active registry references')
active=sorted(raw-excluded)
check(len(active)==23 and fixture in active,'active fixture set '+repr(active))
check(blob(base,helper)==blob(registry,helper),'forward migration helper changed')
pat=re.compile(r"(?<![A-Za-z0-9_])("+'|'.join(map(re.escape,mapping))+r")(\.sql)?(?=['`\"])")
sources={};changed={};calls=[];delta=[];identities=[]
for path in active:
 check(path.startswith(('__tests__/','scripts/')) and path.endswith('.ts') and 'db01' not in path.lower(),path)
 a=sure(MAIL/path,mailhash[path]) if path==fixture else blob(base,path)
 s=a.decode()
 edits=[]
 for m in pat.finditer(s):
  oldname=m[1];newname=mapping[oldname]
  line=s[s.rfind('\n',0,m.start())+1:m.start()]
  if 'supabase/migrations/' in line: kind='read'
  elif "isCaptured(" in line: kind='capture'
  elif 'applyForwardMigration(' in line or path=='__tests__/production-negative-spot-only.test.ts': kind='forward'
  else: raise RuntimeError('unclassified '+path)
  if path==fixture and oldname.startswith(prefix+'79209_'):
   check(".split('-- Keep automation preferences')[0]" in s,'Z03 fragment changed')
   kind='prefix'
  if kind!='forward': check(m[2]=='.sql',path)
  edits.append((m.start(),newname[:14]))
  calls.append(dict(path=path,kind=kind,name=newname+(m[2] or ''),hash=expected[newname+'.sql']))
 check(edits and len(edits)==len(list(re.finditer(old,s))),path)
 t=s
 for pos,num in reversed(edits): t=t[:pos]+num+t[pos+14:]
 check(len(s)==len(t) and not re.search(old,t),path)
 check(t==pat.sub(lambda m:mapping[m[1]]+(m[2] or ''),s),path)
 sources[path]=a;changed[path]=t.encode()
 delta.extend(difflib.unified_diff(s.splitlines(True),t.splitlines(True),'a/'+path,'b/'+path,n=2))
 identities.append('\t'.join(['mail901' if path==fixture else base[:9],sha(a),sha(t.encode()),str(len(edits)),path]))
dynamic={}
for label in ['ediel_message_session_metadata','ediel_unresolved_notice_columns']:
 path='__tests__/'+label.replace('_','-')+'.test.ts'
 s=blob(base,path).decode()
 match=re.search(r"filter\(name => /([^)]+)/\.test\(name\)\)",s)
 check(match and match[1]==r'^\d{14}_'+label+r'\.sql$',path)
 found=[name for name in combined if re.fullmatch(match[1],name)]
 check(len(found)==1 and found[0] in expected,label)
 dynamic[match[1]]=found[0]
 calls.append(dict(path=path,kind='dynamic',name=found[0],hash=expected[found[0]]))
check({c['name'].removesuffix('.sql')+'.sql' for c in calls}==set(expected),'fixture coverage')
artifact('fixtures.patch',''.join(delta).encode())
artifact('fixtures.tsv',('\n'.join(identities)+'\n').encode())
with tempfile.TemporaryDirectory(dir=ROOT,prefix='fixture-') as tmp:
 d=Path(tmp)
 def put(path,b):
  f=d/path
  f.parent.mkdir(exist_ok=True,parents=True)
  f.write_bytes(b)
 for path,data in sources.items():put(path,data)
 for name,b in sqls.items():put(M+name,b)
 put(helper,blob(base,helper))
 put(capture,blob(base,capture))
 def apply(reverse=False):
  sp.run(['patch','-s','-p1','-F0','--batch','--no-backup-if-mismatch','-R' if reverse else '-N'],
    cwd=d,input=(ROOT/'fixtures.patch').read_bytes(),check=True)
  for path,b in (sources if reverse else changed).items():check((d/path).read_bytes()==b,path)
 apply()
 payload=dict(calls=calls,dynamic=dynamic,expected=expected,fixtures=active)
 sp.run([node,'--no-warnings','--experimental-strip-types',str(ROOT/'resolve.mjs')],cwd=d,
        input=json.dumps(payload).encode(),check=True)
 apply(True)
print('Exact path-only patch and inverse verified for',len(active),'files. No SQL changes. Excluded DB01, historical comment and manifests.')
print('SQL inventory',len(mapping),'direct/forward/capture literals',len(calls)-2,'dynamic',len(dynamic))
print('Call kinds',dict(collections.Counter(c['kind'] for c in calls)))
print('Patch SHA-256',sha((ROOT/'fixtures.patch').read_bytes()))
