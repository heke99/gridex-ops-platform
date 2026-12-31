#!/usr/bin/env python3
"""Read already local Git objects and immutable release978 files. Never create a merge."""
import argparse, hashlib, json, os, re, subprocess, sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
BASE='699dced02487443afde1e68a1ce422246035cb75'
STAGE='f2a8b02fe1e81d93e22fcf3c0939b41795c756dc'
MAIN='e2a257a5ed104f7287323b155971d06dfa58a1ba'
PR='c73cd0bbe99caf09f5c4703756372574031e15e1'
TREE='3708985c7883a249cb214b342e8a2b6e9577d12c'
MAIN_REF='refs/remotes/origin/main'
files={
 'manifest.tsv':'a5cc950667e4d19f636fb657090a8c5f0f33962a5804516a7e5f03327e759f5c',
 'before.sql':'bbfb94438daa2c76a7a90b97bbf4b600d8399475b2078a76f95a1bcf85c74289',
 'after.sql':'d6c971d380117b0f3e224655c9062af61f7096358d7d8c51b7b5e075ca9fb590',
}
schemas={
 BASE:'bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716',
 MAIN:'8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734',
 TREE:'e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88',
}
def require(cond,code):
 if not cond: raise ValueError(code)
def digest(b):return hashlib.sha256(b).hexdigest()
def evidence(file):
 data=(HERE.parent/'release978'/file).read_bytes()
 require(digest(data)==files[file],'release978:'+file)
 return data.decode()
def git(repo,*args):
 env={'PATH':'/usr/bin:/bin','LANG':'C','GIT_OPTIONAL_LOCKS':'0','GIT_NO_LAZY_FETCH':'1',
      'GIT_TERMINAL_PROMPT':'0','GIT_ALLOW_PROTOCOL':'','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null'}
 return subprocess.check_output(['git','--no-replace-objects','--no-lazy-fetch','-C',str(repo),*args],
   env=env,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15)
def check_oid(kind,raw,oid):
 header=f'{kind} {len(raw)}\0'.encode()
 require(hashlib.sha1(header+raw).hexdigest()==oid,'object_id_mismatch')
def check_merge(data):
 header,sep,_=data.partition(b'\n\n')
 lines=[line.decode('ascii') for line in header.splitlines() if line.startswith((b'tree ',b'parent '))]
 require(sep and lines==['tree '+TREE,'parent '+MAIN,'parent '+PR],'wrong_tree_or_parents')
def check_ref(repo,sha):
 require(git(repo,'rev-parse','--verify',MAIN_REF).decode().strip()==sha,'local_origin_main_mismatch')
def check_merger(repo,sha,ref):
 require(re.fullmatch('[a-f0-9]{40}',sha),'need_full_commit_id')
 require(git(repo,'cat-file','-t',sha)==b'commit\n','not_commit')
 data=git(repo,'cat-file','commit',sha)
 check_oid('commit',data,sha)
 check_merge(data)
 if ref:check_ref(repo,sha)
def body(schema,sig):
 key=b'CREATE FUNCTION '+sig.partition('(')[0].encode()+b'('
 at=schema.find(key)
 require(at>=0 and schema.find(key,at+1)==-1,'function_not_unique:'+sig)
 pos=re.compile(rb'(?m)^    AS (\$[a-zA-Z0-9_]*\$)').search(schema,at,at+1500)
 require(pos,'missing_body:'+sig)
 end=schema.find(pos[1],pos.end())
 require(end>=0 and schema[end+len(pos[1]):].startswith(b';'),'invalid_body:'+sig)
 return digest(schema[pos.end():end])
def signatures(file):
 pairs=re.findall(r"\('([a-z0-9_.(),]+)','([a-f0-9]{64})'\)",evidence(file))
 require(len(pairs)==len(dict(pairs))==5,'need_five_bodies')
 return dict(pairs)
def check_plan(repo):
 def blob(ref,name):return git(repo,'cat-file','blob',ref+':'+name)
 check_oid('tree',git(repo,'cat-file','tree',TREE),TREE)
 for ref in (BASE,STAGE,MAIN,PR):
  check_oid('commit',git(repo,'cat-file','commit',ref),ref)
 require(git(repo,'rev-parse',PR+'^{tree}').strip()==b'7afffa179f65c71ad47815b637c68ae6d621b217','pr_tree')
 records=[line.split('\t') for line in evidence('manifest.tsv').splitlines()]
 names=[row[0] for row in records]
 require([int(name[9:14]) for name in names]==[n for n in range(79240,79270) if n!=79255],'migration_order')
 manifest='scripts/migration-history-manifest.additions.json'
 prior=json.loads(blob(BASE,manifest))['files']
 expected=json.loads(blob(TREE,manifest))['files']
 require(expected=={**prior,**{f:h for f,h,n in records}} and set(names).isdisjoint(prior),'history_manifest')
 for origin,offset in ((BASE,0),(STAGE,2),(MAIN,2),(PR,29)):
  changed=git(repo,'diff','--no-ext-diff','--no-textconv','--no-renames','--name-status',
              origin,TREE,'--','supabase/migrations').decode().splitlines()
  require(changed==['A\tsupabase/migrations/'+name for name in names[offset:]],'not_additive:'+origin)
 mutate=None
 for name,h,size in records:
  content=blob(TREE,'supabase/migrations/'+name)
  require(digest(content)==h and len(content)==int(size) and content.strip().endswith(b'COMMIT;'),'migration:'+name)
  require(len(re.findall(rb'(?mi)^BEGIN;',content))==len(re.findall(rb'(?mi)^COMMIT;',content))==1,'transactions:'+name)
  if name.startswith('20270120679259_'):mutate=content
 pre,post=signatures('before.sql'),signatures('after.sql')
 require(pre.keys()==post.keys() and all(pre[k]!=post[k] for k in pre),'bad_pairs')
 for src,dst in ((STAGE,MAIN),(PR,TREE)):
  require(git(repo,'rev-parse',src+':supabase/schema.sql')==git(repo,'rev-parse',dst+':supabase/schema.sql'),'schema_binding')
 for ref,expected_hash in schemas.items():
  schema=blob(ref,'supabase/schema.sql')
  require(digest(schema)==expected_hash,'schema_sha:'+ref)
  for sig,h in (post if ref==TREE else pre).items():
   require(body(schema,sig)==h,'body_mismatch:'+sig)
   if ref==TREE and '.mutate_v1(' in sig: require(h.encode() in mutate,'mutate_pin')
  del schema
 return {'tree':TREE,'expected_parents':[MAIN,PR],'manifest_sha256':files['manifest.tsv'],
  'verified_migrations':len(names),'added_vs_main':len(names)-2,'function_pairs':len(post),'schema_sha256':schemas[TREE]}
def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--repo',type=Path,default=HERE.parent/'issuer973')
 group=parser.add_mutually_exclusive_group(required=True)
 group.add_argument('--plan',action='store_true',help='Only check the reviewed tree and pinned SQL')
 group.add_argument('--sha',help='Exact local merge commit, must match local origin/main')
 group.add_argument('--object',help='Check the exact merge object only, without confirming origin/main')
 args=parser.parse_args()
 sha=args.sha if args.sha is not None else args.object
 if not args.plan:check_merger(args.repo,sha,args.sha is not None)
 info=check_plan(args.repo)
 if args.sha is not None:check_ref(args.repo,sha)
 print(json.dumps({**info,'commit':sha,'status':'PLAN_ONLY' if args.plan else
  'MATCH_LOCAL_ORIGIN_MAIN' if args.sha is not None else 'MATCH_OBJECT_ONLY',
  'github_checked':False,'database_checked':False,'deployment_authorized':False},sort_keys=True))
if __name__=='__main__':
 try:main()
 except (ValueError,KeyError,IndexError,OSError,subprocess.SubprocessError,TypeError) as err:
  print('STOP',str(err) if type(err) is ValueError else type(err).__name__,file=sys.stderr)
  sys.exit(1)
