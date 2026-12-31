"""Private DB01 preparation. No capture, installation, Git writes, database or network.
bash run.sh  # static only
bash run.sh /absolute/path/to/verified/dir HEAD PRIOR PR_NUMBER PR_ID BRANCH RUN JOB
Only AFTER independent ordinary verification. Otherwise no output candidate.
"""
from pathlib import Path
import ast,collections,difflib,gzip,hashlib,io,json,os,re,socket,subprocess,sys,textwrap,types,zipfile
D=Path(__file__).resolve().parent
assert D==Path.cwd() and D.name=='db1061' and not D.stat().st_mode & 0o077
assert __debug__ and sys.flags.isolated and sys.flags.dont_write_bytecode and len(sys.argv) in (1,9)
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('run bash run.sh')
os.environ.update(GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='',NODE_PATH='/tmp/gridex-legacy722/node_modules')
J=D.parent
def git(*a):return subprocess.check_output(['git','--no-lazy-fetch','-C',str(J/'save1048'),*a])
def sha(x):return hashlib.sha256(x).hexdigest()
def blob(c,p):return git('show',c+':'+p)
def rev(c):return git('rev-parse','--verify',c).decode().strip()
def read(p):
 assert p.is_absolute() and p.resolve()==p and p.is_file()
 return p.read_bytes()
def pin(p,h):
 x=read(p);assert sha(x)==h,p
 return x.decode()
def js(p):return json.loads(read(p))
# Use only checked fragments of the earlier private adapter. No top-level actions.
prev=pin(Path('/tmp/rot759-798/next/db01_next.py'),'eefc18df0b7988164ce4fe5c1012d2b114d73dc110eb78ac8b6cccc984396122')
def take(a,z):
 i=prev.index(a);j=prev.index(z,i+len(a))
 return prev[i:j]
expected=json.loads(pin(J/'db1050/expected-static.json','e8f417d9e228ab94e26240040093d2a74b248def49ed0465e81757032769e011'))
B=expected['base_tree'];T=expected['target_tree'];K='70d8a7917c31c5fc59a3e0458009061b11b2ca90'
assert git('diff','--name-only',T,K).decode().splitlines()==['__tests__/helpers/rpcCompanyExceptions.ts','__tests__/r4456-rpc-company-isolation.test.ts']
# The new 8 files are exclusively two runtime files, five tests and one company-filter inventory.
K0=K;K='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
changes=git('diff','--raw','--no-abbrev',K0,K)
assert sha(changes)=='40462b3a581dc2d4bafcfa7150386b1dba148ac0094c56380700bf8acfd48e70'
approved=pin(J/'ca1060/both.patch','4e79468a47eb46f5b132a0348dcdaa441e6a19a3d30b60dd2b0c88b44d197794')
assert git('diff','--no-color','--abbrev=9',K0,K).decode()==approved
files=git('diff','--name-only',K0,K).decode().splitlines()
assert len(files)==8 and all(x.startswith('__tests__/') and x.endswith('.test.ts') for x in files[:5])
assert files[5:]==['lib/ediel/certificates/proactiveRecipientRefresh.ts','lib/ediel/security/recipientCertificatePlaintext.ts','scripts/ediel-service-role-company-filter-baseline.json']
assert files[-1] not in blob(K,'scripts/lib/supabase-migration-provenance.cjs').decode()
print('Exact eight reviewed files 70d8a7917 ->',K,'outside DB01 and replay sources.')
for p,h0 in expected['migrations'].items():assert sha(blob(K,p))==h0
proof=expected['expected_replay_inputs']
assert proof['count']==2413
wf='.github/workflows/ediel-db01-current-native.yml'
wt='__tests__/ediel-db01-current-write-api-observation.test.ts'
nt='__tests__/ediel-db01-native-source-basis.test.ts'
cfg='scripts/ediel-db01-current-native.config.ts'
cat='scripts/helpers/ediel-db01-reader-catalog.py'
M='scripts/supabase-types-manifest.json'
C='active_generated_outputs_origin'
oldm=json.loads(blob(K,M));old_origin=oldm[C]
assert old_origin['workflow_run_id']==52844561775 and oldm['latest_migration'].startswith('20270120679269_')
b=expected['base_schema_sha256'];e='a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912'
earlier='bab8cb3dde2f7bd469d9b5b5ec0a40f58bf93d6a'
earlierSQL=blob(earlier,'supabase/schema.sql')
priorSQL=blob(K,'supabase/schema.sql')
assert sha(priorSQL)==b and sha(earlierSQL)==e
assert read(J/'capture839/verified-schema.sql')==priorSQL
assert oldm==js(J/'capture839/verified-supabase-types-manifest.json')
fx0='__tests__/fixtures/db01-capture-e43a5f62-changed-objects.json'
def old(p):
 val=blob(K,p)
 assert val==blob(B,p),p
 return val.decode()
w,n,t,config,observer=map(old,(wf,nt,wt,cfg,cat))
assert [sha(x.encode()) for x in (w,t,n,config,observer)]==[
'e946720595657a41c0c536bb2b5a32f1b49cade8f240248ff5a2ce2fbea4ecd3',
'1a91c1a99411183da7f13a96a5732cda64685263baf7d473e0a90b02708e938e',
'5654ae5932181dc4e68377b8547a68d0954f8417901a967d629099fe80d7f946',
'c0f96914f8d424f98fe4c7b6538cc3a4d23e5820278ac21c8635c32fc0f76ae5',
'96db74ee80be32f06b304c588d740ed5af1bf29be18a7858f1c31056b2931cfb']
exec(take('w=old(wf);scope=', 'old6={k for k in a'))
exec(take('def sub(t,k,v,n=1):','notes=[]'))
exec(take('def static_writer(', 'old_writer=static_writer(').replace('old6.isdisjoint','impact.isdisjoint'))
exec(take('def syntax(doc,sources):','syntax(w,{nt:n,wt:t,cfg:config})').replace("['node','-e',js]","['/workspace/gridex-kontroll/runtime/node_modules/node/bin/node','-e',js]"))
changed={tuple(x) for x in expected['expected_modified_objects']}
added={tuple(x) for x in expected['expected_added_objects']}
impact=changed|added
assert (len(changed),len(added),len(impact))==(9,48,57) and changed<=a.keys() and added.isdisjoint(a)
newfn={k for k in added if k[1]=='FUNCTION'}
records={r['signature']:r for r in expected['functions']}
assert len(newfn)==21 and {k[0]+'.'+k[2] for k in newfn|changed}==records.keys()
def attr(rec):
 raw=rec['migration_attributes'].lower()
 lang=raw.split()[1];assert lang in ('sql','plpgsql')
 s='LANGUAGE '+lang
 if ' immutable' in raw:s+=' IMMUTABLE'
 elif ' stable' in raw:s+=' STABLE'
 if 'security definer' in raw:s+=' SECURITY DEFINER'
 assert re.search(r"search_path(?:\s*=\s*| to '?)pg_catalog",raw)
 s+=" SET search_path TO 'pg_catalog'"
 if 'timezone' in raw:s+=' SET "TimeZone" TO \'UTC\''
 lock=re.search(r"lock_timeout(?:=| to )'(\ds)'",raw)
 if lock:s+=" SET lock_timeout TO '"+lock[1]+"'"
 return s
for key in changed:
 rec=records[key[0]+'.'+key[2]]
 assert extract(a[key])[1]==rec['prosrc_before_sha256']
 prior_attrs=rec['old_dump_attributes']
 if key[2].startswith('gridex_refresh_actor_certificate_statuses('):prior_attrs=prior_attrs.replace("'public'","'pg_catalog'")
 if key[2].startswith('retired_el_route_v1('):prior_attrs=prior_attrs.replace('LANGUAGE sql','LANGUAGE plpgsql')
 assert prior_attrs==attr(rec),(key,prior_attrs,attr(rec))
writer=static_writer(w,a,b,priorSQL)
assert len(writer[0])==338 and writer[0].isdisjoint({fname(k) for k in changed|newfn})
assert reader=='bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b'
assert units(w)==507390 and units(w)+67*45==510405<510935
syntax(w,{nt:n,wt:t,cfg:config})
print('Base 79269 checked including previous object fixture, TypeScript, YAML, 338 writers, 1223 selected, 23 absent and reader pin.')
# Keep all archive, digest, run, attempt, immutable source and output checks.
rc=take('def receipt(d,head):','assert receipt(PREV,')
rc=sub(rc,'def receipt(d,head):','def receipt(d,head,pr,pid,branch,runid,jobid):')
rc=sub(rc,"=='codex/gridex-issuer752'","==branch")
rc=sub(rc,"p['number']==1652 and p['id']==6150748523","p['number']==pr and p['id']==pid")
rc=sub(rc,"art,=arts['artifacts']","art,=arts['artifacts']\n assert art['expired'] is False and r['id']==runid and j['id']==jobid")
exec(rc)
assert receipt(J/'capture839',old_origin['source_head'],1652,6150748523,'codex/gridex-issuer752',52844561775,163586436811)==oldm
print('Genuine previous capture 52844561775 rebound to prior manifest, 4 members, run and source.')
def anchors():
 assert observer.count('\n}\nMIGRATION =')==1
 assert t.count('captured52844561775Schema]')==2
 assert t.count('expect(schemaSha256).toBe(captured52844561775Schema)')==1
 assert t.count("  "+repr(earlier)+",\n ):")==1
 assert t.count('s65, s66=results')==t.count('del results[-88:]')==1
 assert 's67Schema' not in t
 for start,end in [
  ('// Capture 52844561775 through 20270120679269.', 'const changed52036754023 ='),
  ("  it('retains the register and CA review CONTRL capture'", "  it('accepts the exact candidate schema"),
  ("   's66Schema':","   's27Schema':"),('    s66Schema: captured','    s21WriterNamesAndAclUnchanged:')]:
  assert t.count(start)==t.count(end)==1 and t.index(start)<t.index(end)
 assert t.count("changed_objects(s65,s66)")==3
 return n[n.index("if current_capture['sha'](current_capture['schema_source'])=="+repr(b)):].split(' current_capture=prior_capture\n',1)[0]+' current_capture=prior_capture\n'
guard=anchors()
assert n.count(guard)==1 and earlier in guard and e in guard and 'the registry commit capture against the prior register and CA guards' in guard
print('All s66 to s67 splice points and prior native chain checked. 507390 + 45*67 = 510405 UTF-16 units. No guard removal.')
def attribution(key,src,record):
 # Function attributes from pg_dump must be byte equivalent after whitespace canonicalization.
 code=extract(src)
 assert code[1]==record['prosrc_expected_sha256'],key
 name=key[0]+'.'+key[2].split('(')[0]
 sig=record['acl_expected'].splitlines()[0].removeprefix('REVOKE ALL ON FUNCTION ').removesuffix(' FROM PUBLIC;')
 assert sig.startswith(name+'(')
 if name=='public.gridex_refresh_actor_certificate_statuses':
  sig=sig.removesuffix(')')+" DEFAULT 'certificate_refresh'::text)"
 ret=record['expected_return'].replace('timestamptz','timestamp with time zone')
 prefix=re.split(r'\bAS \$\w*\$$',code[0])[0]
 assert ' '.join(prefix.split())=='CREATE FUNCTION '+sig+' RETURNS '+ret+' '+attr(record),(key,prefix,attr(record))
 assert re.fullmatch(r'\$\w*\$;',code[2])
for key in changed:
 rr=records[key[0]+'.'+key[2]]
 if not key[2].startswith(('retired_el_route_v1','gridex_refresh_actor_certificate_statuses')):
  attribution(key,a[key],dict(rr,prosrc_expected_sha256=rr['prosrc_before_sha256']))
refs_native=set(re.findall(r"([a-f0-9]{40}):supabase/schema.sql",n))
refset=lambda text:set(re.findall(r"([a-f0-9]{40}):supabase/schema.sql",text))|set(re.findall(r"'([a-f0-9]{40})'",text.split('def captures():')[1].split(' ):')[0]))
refs_writer=refset(t)
assert len(refs_native)==21 and len(refs_writer)==69
for ref in sorted(refs_native|refs_writer):assert git('cat-file','-t',ref+':supabase/schema.sql')==b'blob\n'
print('Preserved historical lookup sources checked locally:',len(refs_native),'native and',len(refs_writer),'writer references.')
if len(sys.argv)==1:
 print('Static preflight only. No export or candidate produced.')
 sys.exit(0)
d=Path(sys.argv[1]);source,prior,pr,pid,branch,runid,jobid=sys.argv[2:]
assert all(re.fullmatch('[0-9a-f]{40}',c) and rev(c+'^{commit}')==c for c in (source,prior))
assert rev(source+'^{tree}')==K and rev(prior+'^{tree}')==B
assert git('merge-base','--is-ancestor',prior,source)==b''
if subprocess.run(['git','--no-lazy-fetch','-C',str(J/'save1048'),'merge-base','--is-ancestor',earlier,prior],check=False).returncode:
 print('Check availability of source',earlier,'in a fresh full checkout before release.')
assert int(pr)>1652 and int(runid)>52844561775 and int(jobid)>0 and int(pid)>0
assert re.fullmatch('[a-zA-Z0-9_./-]+',branch)
args=(d,source,int(pr),int(pid),branch,int(runid),int(jobid))
man=receipt(*args);o=man[C]
assert o['migration_source']==proof and man['latest_migration']==Path(sorted(expected['migrations'])[-1]).name
assert o['source_tree']==K
capture=str(o['workflow_run_id'])
schema=read(d/'verified-schema.sql');h=sha(schema)
assert h not in r.READER_SCOPE_BY_SCHEMA and h==o['raw_output_sha256']['schema.sql']
assert r.reader_scope_digest(schema.decode())==reader
z=blocks(schema)
entries=delta(a,z)
assert set(entries['modified'])==changed and not entries['removed']
assert set(entries['changed'])==impact and z.keys()-a.keys()==added
for k in newfn|changed:
 rr=records[k[0]+'.'+k[2]]
 attribution(k,z[k],rr)
 aclkey=(k[0],'ACL',rr['acl_expected'].splitlines()[0].removeprefix('REVOKE ALL ON '+k[0]+'.').removeprefix('REVOKE ALL ON ').replace('FUNCTION '+k[0]+'.','FUNCTION ',1).removesuffix(' FROM PUBLIC;'))
 assert z[aclkey]==rr['acl_expected'] and (aclkey in added)==(k in newfn),k
s='gridex_certificate_trust';tab='registry_recipient_registrations';full=s+'.'+tab
tbl=z[s,'TABLE',tab]
assert tbl.startswith('CREATE TABLE '+full+' (') and tbl.endswith('ALTER TABLE ONLY '+full+' FORCE ROW LEVEL SECURITY;')
assert tbl.count(' NOT NULL')==17 and tbl.count(' CHECK (')==8
assert z[s,'ROW SECURITY',tab]=='ALTER TABLE '+full+' ENABLE ROW LEVEL SECURITY;'
for suffix,index in [('_pkey','PRIMARY KEY (id)'),('_evidence_sha256_key','UNIQUE (evidence_sha256)')]:
 assert ' '.join(z[s,'CONSTRAINT',tab+' '+tab+suffix].split())=='ALTER TABLE ONLY '+full+' ADD CONSTRAINT '+tab+suffix+' '+index+';'
trigger=z[s,'TRIGGER',tab+' immutable_registration']
match=re.fullmatch(r'CREATE TRIGGER immutable_registration BEFORE ((?:DELETE|UPDATE|TRUNCATE)(?: OR (?:DELETE|UPDATE|TRUNCATE)){2}) ON '+re.escape(full)+r' FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust\.immutable_v1\(\);',trigger)
assert match and set(match[1].split(' OR '))=={'DELETE','UPDATE','TRUNCATE'}
guard_sql=z['public','TRIGGER','ediel_certificates registry_recipient_insert_guard']
assert guard_sql.startswith('CREATE TRIGGER registry_recipient_insert_guard BEFORE INSERT ON public.ediel_certificates FOR EACH ROW WHEN (')
assert guard_sql.endswith(' EXECUTE FUNCTION gridex_certificate_trust.guard_registered_recipient_insert_v1();')
assert all(x in guard_sql for x in ('new.company_id','platform_shared','production','outbound_recipient','encryption','expisoft_ldap','PRODAT','smime','new.owner_ediel_id','new.owner_party_id','new.is_private_material_available','new.has_private_material'))
print('Check exact table and predicate independently before using the private candidate:')
print(tbl,guard_sql,sep='\n')
fx=fx0.replace(b[:8],h[:8])
assert fx!=fx0 and not git('ls-tree',K,'--',fx)
out={fx:json.dumps(entries,indent=1)+'\n'}
out[cat]=sub(observer,'\n}\nMIGRATION =',f"\n    # Capture {capture} through 20270120679276. Unchanged reader scope.\n    {h!r}:\n        {reader!r},\n}}\nMIGRATION =")
def add(text,count):return sub(text,','+repr(b),','+repr(b)+','+repr(h),count)
out[cfg]=add(config,14)
out[wf]=sub(add(w,45),'last='+repr(b),'last='+repr(h),2)
assert units(out[wf])==510405<510935
assert writer==static_writer(out[wf],z,h,schema)
assert sub(sub(out[wf],','+repr(b)+','+repr(h),','+repr(b),45),'last='+repr(h),'last='+repr(b),2)==w
g=guard.replace(b,h).replace(earlier,prior).replace(e,b).replace('the registry commit capture against the prior register and CA guards','the recipient registration capture against the prior registry commit guards')
assert h in g and prior in g and b in g and e not in g
out[nt]=sub(add(n,27),guard,g+guard)
assert out[nt].count(' current_capture=prior_capture\n')==n.count(' current_capture=prior_capture\n')+1
assert sub(sub(out[nt],g+guard,guard),','+repr(b)+','+repr(h),','+repr(b),27)==n
v=add(t,1)
v=duplicate(v,'// Capture 52844561775 through 20270120679269.', 'const changed52036754023 =',{'52844561775':capture,'20270120679269':'20270120679276',b:h,b[:8]:h[:8]})
v=sub(v,'captured52844561775Schema]', 'captured52844561775Schema, captured'+capture+'Schema]',2)
v=sub(v,'expect(schemaSha256).toBe(captured52844561775Schema)','expect(schemaSha256).toBe(captured'+capture+'Schema)')
v=duplicate(v,"  it('retains the register and CA review CONTRL capture'", "  it('accepts the exact candidate schema",{'register and CA review':'registry commit',earlier:prior,'52837121660':'52844561775'})
v=sub(v,"  "+repr(earlier)+",\n ):","  "+repr(earlier)+",\n  "+repr(prior)+",\n ):")
v=sub(sub(v,'s65, s66=results','s65, s66, s67=results'),'del results[-88:]','del results[-89:]')
v=duplicate(v,"   's66Schema':","   's27Schema':",{'s66':'s67','s65':'s66'})
out[wt]=duplicate(v,'    s66Schema: captured','    s21WriterNamesAndAclUnchanged:',{'s66':'s67','52844561775':capture})
assert set(re.findall(r"([a-f0-9]{40}):supabase/schema.sql",out[nt]))==refs_native|{prior}
assert refset(out[wt])==refs_writer|{prior}
assert len(out)==6 and out[wt].count('changed_objects(s66,s67)')==3
assert out[wt].count('changed_objects(s65,s66)')==3
assert out[wt].count("it('retains the ")==t.count("it('retains the ")+1
assert out[wt].count('WriterUnchanged: true')==t.count('WriterUnchanged: true')+1
assert out[wt].count('WriterProfileCheck: { canonical: true, delta: {} }')==t.count('WriterProfileCheck: { canonical: true, delta: {} }')+1
for path in [wt,nt]:
 before=old(path)
 for marker in ('it.skip','it.todo','it.only','describe.skip','describe.only'):
  assert out[path].count(marker)==before.count(marker)
 assert out[path].count('expect(')>=before.count('expect(')
compile(out[cat],cat,'exec')
syntax(out[wf],{p:out[p] for p in (nt,wt,cfg)})
assert receipt(*args)==man
# Private, compact, no worktree writes. Store only these six files, never the schema archive.
archive=(json.dumps({'kind':'PRIVATE_CANDIDATE_ONLY','head':source,'parent_with_previous_capture':prior,
 'target_tree':K,'run':capture,'schema_sha256':h,'input_sha256':{path:sha(old(path).encode()) for path in out if path!=fx},
 'output_sha256':{path:sha(text.encode()) for path,text in out.items()},'files':out},ensure_ascii=False,separators=(',',':'))+'\n').encode()
packed=gzip.compress(archive,compresslevel=9,mtime=0)
assert len(packed)<850000 and gzip.decompress(packed)==archive
target=D/'candidate-only.json.gz'
if target.exists():assert read(target)==packed
else:target.open('xb').write(packed)
print('Private candidate, no approval. Full DB01 and required CI remain mandatory.',len(packed),sha(packed))
