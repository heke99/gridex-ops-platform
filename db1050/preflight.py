"""Static expectations only. Neither creates nor accepts an export, DB01 fixture or approval."""
import os,sys,hashlib,json,re,subprocess
from pathlib import Path
assert __debug__ and sys.flags.isolated and sys.flags.dont_write_bytecode
D=Path(__file__).resolve().parent
assert D.name=='db1050' and not D.stat().st_mode & 0o077
os.chdir(D.parent/'issuer973')
os.umask(0o077)
os.environ.update(GIT_OPTIONAL_LOCKS='0',GIT_ALLOW_PROTOCOL='',GIT_NO_LAZY_FETCH='1')
B='12cde8061cf15458751979e0ebda303064cc2211'
T='dfda71d92085248244c6e6764aa66c4e2e03eb20'
def git(*a):return subprocess.check_output(['git',*a])
def get(t,p):return git('show',t+':'+p)
def sha(x):return hashlib.sha256(x if isinstance(x,bytes) else x.encode()).hexdigest()
def emit(file,text):
 p=D/file
 assert not p.is_symlink()
 if p.exists():assert p.read_bytes()==text.encode(),file
 else:p.open('xb').write(text.encode())
 print(file,len(text.encode()),sha(text))
def dump(x):return json.dumps(x,indent=2,ensure_ascii=False)+'\n'
def sig(x):return sha(json.dumps(x,separators=(',',':'),ensure_ascii=False))
for tree in [B,T]:assert git('cat-file','-t',tree)==b'tree\n'
manifest='scripts/supabase-types-manifest.json'
m=json.loads(get(B,manifest))
assert get(T,manifest)==get(B,manifest) and m['latest_migration'].startswith('20270120679269_')
origin=m['active_generated_outputs_origin']
for name,h in origin['raw_output_sha256'].items():assert sha(get(B,'supabase/'+name))==h
assert not git('diff','--name-only',B,T,'--','supabase/schema.sql','supabase/schema.fingerprint.json','supabase/database.types.ts')
schema=get(B,'supabase/schema.sql').decode()
assert sha(schema)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
history='scripts/migration-history-manifest.additions.json'
hist=json.loads(get(B,history))
delta=git('diff','--name-only',B,T,'--','supabase').decode().splitlines()
assert [int(Path(f).name[:14]) for f in delta]==list(range(20270120679270,20270120679277))
sql={f:get(T,f).decode() for f in delta}
for f,body in sql.items():
 assert Path(f).name not in hist['files']
 hist['files'][Path(f).name]=sha(body)
assert hist==json.loads(get(T,history))

# Read exact committed Git blobs via a streamed local batch. No filesystem checkout.
tool=get(B,'scripts/lib/supabase-migration-provenance.cjs').decode()
def replay(t):
 trees={i.split('\t',1)[1]:i.split('\t',1)[0].split() for i in git('ls-tree','-r',t,'--','supabase/migrations','supabase/bootstrap').decode().splitlines()}
 files=[]
 for kind,d in [('migration','supabase/migrations/'),('bootstrap','supabase/bootstrap/')]:
  files.extend((kind,p) for p in sorted(trees) if p.startswith(d) and p.endswith('.sql') and '/' not in p[len(d):])
 rows=[]
 with subprocess.Popen(['git','cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as cat:
  for kind,path in files:
   mode,typ,oid=trees[path]
   assert mode in ('100644','100755') and typ=='blob'
   cat.stdin.write((oid+'\n').encode());cat.stdin.flush()
   header=cat.stdout.readline().decode().split()
   assert header[:2]==[oid,'blob']
   raw=cat.stdout.read(int(header[2]));assert len(raw)==int(header[2]) and cat.stdout.read(1)==b'\n'
   rows.append([kind,path,sha(raw)])
  cat.stdin.close()
  assert cat.wait()==0
 def paths(var):return re.findall("'([^']+)'",tool.split('const '+var+' = [',1)[1].split(']',1)[0])
 for name,kind in [('requiredReplayInputs','replay-policy'),('optionalReplayInputs','replay-policy'),('captureTooling','capture-tool')]:
  for path in paths(name):
   absent=name=='optionalReplayInputs' and not git('ls-tree',t,'--',path)
   rows.append([kind,path,None if absent else sha(get(t,path))])
 scripts=json.loads(get(t,'package.json'))['scripts']
 rows.append(['capture-command','package.json#scripts.db:schema:snapshot',sig([scripts.get(x+'db:schema:snapshot') for x in ('pre','','post')])])
 algorithm='gridex-supabase-replay-source-v2'
 return dict(algorithm=algorithm,count=len(rows),sha256=sig([algorithm,rows]))
assert replay(B)==origin['migration_source']
inputs=replay(T)
assert inputs['count']==2413
print('Static replay inputs only',inputs)
# Preserve CR bytes in prosrc. Use the same DB01 object keys as the workflow.
pat=re.compile(r'^-- Name: (.*?); Type: (.*?); Schema: (.*?); Owner: (.*?)\n--\n',re.M)
headers=list(pat.finditer(schema))
catalog={}
for i,h in enumerate(headers):
 key=(h[3],h[2],h[1])
 if key[1] not in ('ACL','FUNCTION'):continue
 body=schema[h.end():headers[i+1].start() if i+1<len(headers) else len(schema)].strip().removesuffix('--').strip()
 assert key not in catalog,key
 catalog[key]=body
def clean(x):return ' '.join(x.split())
def acl_text(name,args):
 stmt='REVOKE ALL ON FUNCTION '+name+'('+args+') FROM PUBLIC;'
 return stmt+('\nGRANT ALL ON FUNCTION '+name+'('+args+') TO service_role;' if name.startswith('public.') else '')
P=re.compile(r'^create (or replace )?function ([\w.]+)\(([^;]*?)\)\s+returns\s+(\S+)\s+(language [^;]*?)\s+as (\$[\w]*\$)(.*?)\6;',re.M|re.S|re.I)
changed=[];added=[];records=[];priv=[];services=[]
for path,src in sql.items():
 for f in P.finditer(src):
  replace=bool(f[1]);name=f[2];sch,short=name.split('.')
  args=clean(f[3]).replace('timestamptz','timestamp with time zone')
  args=re.sub(r" default 'certificate_refresh'$","",args)
  args=', '.join(x.strip() for x in args.split(','))
  types=', '.join(x.split(' ',1)[1] for x in args.split(', ')) if args else ''
  desc=short+'('+types+')'
  fn=(sch,'FUNCTION',desc)
  acl=(sch,'ACL','FUNCTION '+short+'('+args+')')
  expected_acl=acl_text(name,args)
  prosrc=sha(f[7]);before=None;oldattrs=None
  attrs=clean(f[5])
  if replace:
   assert catalog[acl]==expected_acl,(acl,catalog.get(acl))
   old=catalog[fn]
   x=re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',old,re.S)
   before=sha(x[2]); assert before!=prosrc
   oldattrs=clean(old[:x.start()].split('LANGUAGE ',1)[1])
   oldattrs='LANGUAGE '+oldattrs
   changed.append(fn)
  else:
   assert fn not in catalog and acl not in catalog
   added.extend([fn,acl])
   assert re.search(r'^REVOKE ALL ON FUNCTION '+re.escape(name)+r'\([^;]*?\)\s+FROM PUBLIC,anon,authenticated,service_role;',src,re.M)
   (services if sch=='public' else priv).append(name)
  assert bool(re.search(r'^GRANT EXECUTE ON FUNCTION '+re.escape(name)+r'\([^;]*?\)\s+TO service_role;',src,re.M|re.I))==(sch=='public')
  records.append(dict(path=path,line=src[:f.start()].count('\n')+1,signature=sch+'.'+desc,prosrc_before_sha256=before,prosrc_expected_sha256=prosrc,old_dump_attributes=oldattrs,expected_return=f[4],migration_attributes=attrs,acl_expected=expected_acl,acl_action='unchanged' if replace else 'new'))
assert len(records)==30 and len(set(r['signature'] for r in records))==30
assert len(priv)==16 and len(services)==5 and len(changed)==9
s='gridex_certificate_trust';tab='registry_recipient_registrations'
other=[(s,'TABLE',tab),(s,'ROW SECURITY',tab),(s,'CONSTRAINT',tab+' '+tab+'_pkey'),(s,'CONSTRAINT',tab+' '+tab+'_evidence_sha256_key'),(s,'TRIGGER',tab+' immutable_registration'),('public','TRIGGER','ediel_certificates registry_recipient_insert_guard')]
assert len(set(other+added+changed))==57
expectations=dict(kind='STATIC_EXPECTATIONS_ONLY_NOT_A_CAPTURE_OR_AUTHORIZATION',base_tree=B,target_tree=T,base_schema_sha256=sha(schema),expected_replay_inputs=inputs,migrations={p:sha(text) for p,text in sql.items()},functions=records,expected_added_objects=sorted(added+other),expected_modified_objects=sorted(changed),expected_removed_objects=[],private_additions=priv,service_additions=services)
emit('expected-static.json',dump(expectations))
tsv=['migration:line\tsignature\tbefore_sha256\texpected_prosrc_sha256\tacl']
for r in records:
 tsv.append('\t'.join([Path(r['path']).name[9:14]+':'+str(r['line']),r['signature'],r['prosrc_before_sha256'] or 'NEW',r['prosrc_expected_sha256'],r['acl_action']+' '+('service_role' if r['signature'].startswith('public.') else 'owner only')]))
emit('prosrc.tsv','\n'.join(tsv)+'\n')
print('Static expectation only, no schema capture, no live database, no authorization.')
# Pure static DB01 reader and writer projection, matching the frozen logic.
wf='.github/workflows/ediel-db01-current-native.yml'
w=get(B,wf).decode()
assert get(B,wf)==get(T,wf)
names=['accepted_source_basis_v1','accepted_source_projection_current_v1']
tables={'public.ediel_messages','gridex_ediel_transport.attempts','gridex_outbound_dispatch.attempts','gridex_outbound_dispatch.events','gridex_outbound_dispatch.originals'}
ns={x.split('.')[0] for x in tables}
keys=set()
for name in names:
 keys.add(('gridex_ediel_transport','FUNCTION',name+'(public.ediel_messages)'))
 keys.add(('gridex_ediel_transport','ACL','FUNCTION '+name+'(p_message public.ediel_messages)'))
for n in ns:keys.update({('-','SCHEMA',n),('-','ACL','SCHEMA '+n)})
for item in tables:
 n,t=item.split('.');keys.update({(n,'TABLE',t),(n,'ACL','TABLE '+t),(n,'ROW SECURITY',t)})
obj={k:[] for k in keys}
for i,h in enumerate(headers):
 name,kind,n,owner=h.groups()
 key=(n,kind,name)
 if key in keys or (kind=='DEFAULT ACL' and n in ns|{'-'}) or (kind=='POLICY' and n+'.'+name.split()[0] in tables):
  body=schema[h.end():headers[i+1].start() if i+1<len(headers) else len(schema)].strip().removesuffix('--').strip()
  obj.setdefault(key,[]).append([owner,body])
reader=sha(json.dumps(sorted(obj.items()),separators=(',',':')))
assert reader=='bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b'
assert set(obj).isdisjoint(changed+added+other)
source={}
for key,body in catalog.items():
 if key[1]!='FUNCTION':continue
 x=re.search(r'CREATE FUNCTION ([\w.]+)\((.*?)\)\s*RETURNS .*?\bAS (\$[\w]*\$)(.*?)\3;',body,re.S)
 assert x,key
 source.setdefault(x[1],[]).append((key,x[4]))
writers=set();pending=['public.gridex_enqueue_normal_supplier_switch_v1'];missing=set()
while pending:
 name=pending.pop()
 if name in writers or name=='auth.uid':continue
 if name not in source:
  missing.add(name)
  continue
 writers.add(name)
 for key,body in source[name]:
  pending.extend(re.findall(r'\b((?:public|gridex_[a-z0-9_]+|auth)\.[a-z0-9_]+)\s*\(',body))
assert (writers|missing).isdisjoint({r['signature'].split('(')[0] for r in records}|{s+'.'+tab})
defs=[{'identity':key,'body_sha256':sha(body)} for name in sorted(writers) for key,body in source[name]]
digest=sha(json.dumps(defs,sort_keys=True,separators=(',',':')))
assert digest in w,digest
units=len(w.encode('utf-16-le'))//2
pins=w.count(",'"+sha(schema)+"'")
assert pins==45 and w.count("last='"+sha(schema)+"'")==2
assert units+67*pins==510405
print('Base and expected reader scope',reader,'writer names',len(writers),'definitions',len(defs),digest)
print('Workflow UTF-16 code units',units,'after 45 pins',units+67*pins)
