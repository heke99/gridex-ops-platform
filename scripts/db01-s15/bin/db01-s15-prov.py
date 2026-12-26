"""Körs efter db01-s15.py i samma arbetskopia: bygger om DB01-proven från HEAD och skriver fixturen."""
import sys; sys.dont_write_bytecode=True
exec(open('/tmp/claude-0/s/331777612719/scratchpad/bin/fn15.py').read())
import glob,pathlib
J=json.load(open(P+'db01-s15.json')); N,O,RUN,BASE,G,OG,CANON,NP,SPAN=[J[k] for k in('N','O','RUN','BASE','G','OG','CANON','NP','SPAN')]; TAG=N[:8]
T=lambda x:[tuple(k) for k in x]; REST,AGAIN,SAME,ACLN,INSTACL,AK,WONLY,SCHN,NK,CHB,SN,SC=[T(J[k]) for k in('REST','AGAIN','SAME','ACLN','INSTACL','AK','WONLY','SCHN','NK','CHB','sel_new','sel_ch')]
FLYTT=[(tuple(a),tuple(b)) for a,b in J['FLYTT']]; F='FUNCTION'; assert not J['sel_gone'] and RUN.isdigit()
S=open(P+'bin/db01bind15.py').read(); exec(re.search(r'^def lists.*?(?=^def run)',S,re.S|re.M)[0])
def once(t,a,b,c=1): assert t.count(a)==c,(a[:110],t.count(a)); return t.replace(a,b)
show=lambda p:subprocess.check_output(['git','show','HEAD:'+str(p)],text=True)
body=lambda d:re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',d,re.S)[2]; nm=lambda k:k[0]+'.'+k[2].split('(')[0]
MG={p.split('/')[-1][:14]:open(p,newline='').read() for p in sorted(glob.glob('supabase/migrations/*.sql'))}; R=[m for m in MG if m>'20270120640001']; W=f'collection 15 ({SPAN})'
JOIN=[k for k in SN if k[1]==F and o.get(k)==n[k]]; assert {k for k in REST+AGAIN+SAME if k not in WONLY}=={k for k in SN+SC if k[1]==F}|{k for k in REST+AGAIN if k in WONLY and k in SN+SC}
pins=[]
for k in REST+AGAIN+SAME:
    b=body(n[k]); q=nm(k).replace('public.',''); l=[m for m,t in MG.items() if b in t]
    if l: v=('literal',l[-1:])
    else:
        m=[m for m in R if re.search(re.escape(q)+r"\(",MG[m])] or [m for m in R if q.split('.')[-1] in MG[m] and k[0] in MG[m]]; assert m,k; v=('edited',m)
    pins.append((k,sha(n[k]),*v))
used=sorted({m for x in pins for m in x[3]}); paths={m:glob.glob(f'supabase/migrations/{m}*')[0] for m in used}
Ls=lambda ks:'['+' '.join(f'{k!r},\n' for k in ks)+' ]'
RB="pathlib.Path('supabase/schema.sql').read_bytes().decode()"
import pin15; PIN=pin15.pins(B0)
def names_(t):
    for x,(y,_) in PIN.items(): t=t.replace(x,y)
    return t
nf,nr,no,nw=J['nf'],J['nr'],J['no'],J['nw']; NG=len([k for k in SN if k[1]==F])
p=pathlib.Path('__tests__/ediel-db01-native-source-basis.test.ts'); t=names_(lists(show(p)))
t=once(t,"const fixtureGuardCounts = collection14Profile\n",f"""// {TAG} ({W}): {NG} guards with their ACLs come into the scope, {len(J['READ'])} of them readers. None leaves it.
const collection15Schemas = ['{N}']
const collection15Catalog = '{G}'
const collection15Profile = collection15Schemas.includes(currentFixtureSchemaSha)
const fixtureGuardCounts = collection15Profile
  ? {{functions: {nf}, relations: 22, objects: {no}, readers: {nr}}}
  : collection14Profile
""")
t=t.replace("'12','13','14')","'12','13','14','15')").replace(" in ('13','14')\n"," in ('13','14','15')\n")
t=once(t,"collection14_profile=sys.argv[1]=='14'\n","collection14_profile=sys.argv[1] in ('14','15')\ncollection15_profile=sys.argv[1]=='15'\n")
t=once(t,"assert e['collection14_schema'] is collection14_profile\n","assert e['collection14_schema'] is collection14_profile\nassert e['collection15_schema'] is collection15_profile\n")
t=once(t,"readers=(517,22,1151,301) if",f"readers=({nf},22,{no},{nr}) if collection15_profile else (517,22,1151,301) if")
t=once(t,"  const isCollection14Profile =","  const isCollection15Profile = profile === 'current' && collection15Profile\n  const isCollection14Profile =")
t=once(t,"const expectedDigest = isCollection14Profile","const expectedDigest = isCollection15Profile ? collection15Catalog\n    : isCollection14Profile")
t=once(t,"isCollection14Profile ? '14'","isCollection15Profile ? '15' : isCollection14Profile ? '14'")
i=t.index("it('pins the ACK selector and exact Z04 UTC setting by schema"); j=t.index("\nit('",i+10); u=t[i:j]
u=once(u,"newest=run("+RB+")\n",f"""last15=run({RB})
with_collection15=last15['sha'](last15['schema_source'])=='{N}'
# Every pin below still holds for the preceding capture. What {TAG} changes in it is pinned last, body by body.
newest=run(subprocess.check_output(['git','show','{BASE}:supabase/schema.sql']).decode()) if with_collection15 else last15
assert not with_collection15 or newest['sha'](newest['schema_source'])=='{O}'
""")
a="with_collection14=newest['sha'](newest['schema_source'])"; m=re.search(re.escape(a)+r"[^\n]*\n",u); u=once(u,m[0],a+f"=='{O}'\n")
GR=[k for k in dict.fromkeys(ACLN+INSTACL) if ' TO ' in n[k]]
PX=('gridex_ediel_readiness',F,'portal_evidence_status_v1(uuid, text, text, jsonb)'); PO=('gridex_ediel_readiness',F,'new_business_status_v1(uuid, text, text, jsonb)')
renamed=PX in n and n[PX].replace('.portal_evidence_status_v1(','.new_business_status_v1(')==o[PO]; print('portal_evidence_status_v1 = förra new_business_status_v1:',renamed)
kept=f""" # The portal check of new_business_status_v1 keeps every one of its conditions under another name.
 assert after[{PX!r}].replace('.portal_evidence_status_v1(','.new_business_status_v1(')==before[{PO!r}]
""" if renamed else ''
mv=''.join(f""" # The first one is now read by the second one, so it is installed before it.
 callee,reader=statement_of({a!r}),statement_of({b!r})
 earlier.remove(callee);earlier.insert(earlier.index(reader),callee)
""" for a,b in FLYTT)
OUT=[k for k in SN if k[1]==F and k in o and o[k]!=n[k]]; UG=[('-','ACL','SCHEMA '+k[2]) for k in SCHN if ('-','ACL','SCHEMA '+k[2]) not in SN]; assert no==1151+len(SN)+len(UG)
blk=f"""if with_collection15:
 # literal: the text of the migration. edited: that migration builds it from an earlier body.
 collection15_pins={{
{''.join(f"  {k!r}:({d!r},{h!r},{m_!r}),{chr(10)}" for k,d,h,m_ in pins)} }}
 collection15_installed={Ls(REST)}
 # These belong to the writer closure only.
 collection15_writer_only={Ls(WONLY)}
 # These come into the scope with the text which they already had.
 collection15_joined={Ls(JOIN)}
 collection15_acl={Ls(ACLN)}
 collection15_installed_acl={Ls(INSTACL)}
 collection15_readers={J['READ']!r}
 collection15_schemas={SCHN!r}
 # The capture grants nobody anything on them: the scope holds the identity, and there must be no such object in it.
 collection15_ungranted={UG!r}
 before,after=newest['expected'],last15['expected']
 added={{*collection15_acl,*collection15_schemas,*collection15_ungranted,*(key for key in collection15_pins if key not in newest['selected'] and key not in collection15_writer_only)}}
 assert len(added)=={len(SN)+len(UG)} and last15['selected']==newest['selected']|added and not added&newest['selected']
 assert {{key for key in added&set(before) if key[1]=='FUNCTION' and before[key]==after[key]}}==set(collection15_joined)
 # They existed outside the scope with another text.
 assert {{key for key in added&set(before) if key[1]=='FUNCTION' and before[key]!=after[key]}}==set({OUT!r})
 assert all(before[key]==after[key] for key in added&set(before) if key[1]!='FUNCTION')
 assert not {{*collection15_ungranted}}&(set(before)|set(after))
 assert not {{*collection15_writer_only}}&last15['selected']
 assert len(last15['selected'])=={no} and last15['relation_keys']==newest['relation_keys']
 assert last15['reader_names']==newest['reader_names']|set(collection15_readers) and not newest['reader_names']&set(collection15_readers)
 assert {{key for key in newest['selected'] if before.get(key)!=after.get(key)}}=={{key for key in collection15_pins if key in newest['selected']}}
 assert last15['guard_catalog_sha256']=='{G}'
 origins={{path.split('/')[-1][:14]:pathlib.Path(path).read_bytes().decode() for path in {[paths[m_] for m_ in used]!r}}}
 for key,(digest,origin,migrations) in collection15_pins.items():
  text=after[key]
  assert last15['sha'](text)==digest and (before.get(key)==text)==(key in collection15_joined),key
  assert origin in ('literal','edited'),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   else:assert key[2].split('(')[0] in origins[migration],key
  # No guard loses its fixed search path or changes between caller and definer rights.
  head=text.split(' AS $',1)[0]
  assert re.search(r"\\bSET search_path TO ",head),key
  if key in before:assert (' SECURITY DEFINER' in head)==(' SECURITY DEFINER' in before[key].split(' AS $',1)[0]),key
{kept} # Nothing is opened. A grant among them is the one which the function had before, and it is for the service role only.
 for key in {{*collection15_acl,*collection15_installed_acl}}:
  assert after[key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in after[key] and not re.search(r' TO (?:anon|authenticated|PUBLIC)\\b',after[key]),key
  if ' TO ' in after[key]:assert key in {GR!r} and before[key]==after[key],key
 # The installation is the preceding one with the current bodies, and with the new ones after its last body.
 install=lambda state,key:state['expected'][key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
 position={{install(newest,key):key for key in before if key[1]=='FUNCTION'}}
 earlier=list(newest['current_guard_replacements']());statement_of=lambda key:install(newest,key)
{mv} planned=[]
 for statement in earlier:
  planned.append(install(last15,position[statement]) if statement in position else statement)
  if position.get(statement)==collection14_installed[-1]:planned+=[install(last15,key) for key in collection15_installed]
 planned+=[after[key] for key in collection15_installed_acl]
 # The default grants of schema public are taken back by name.
 planned+=[{', '.join(repr('REVOKE ALL ON FUNCTION public.'+k[2]+' FROM PUBLIC, anon, authenticated;') for k in AK)}]
 assert last15['current_guard_replacements']()==planned and len(planned)==len(earlier)+{len(REST)}+{len(INSTACL)}+{len(AK)}
 for key in collection15_installed:
  # A guard must be in the qualified scope. A writer body must at least be in the captured schema.
  if key in collection15_writer_only:text=after.pop(key)
  else:last15['function_keys'].remove(key)
  try:last15['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  if key in collection15_writer_only:after[key]=text
  else:last15['function_keys'].add(key)
"""
k=u.rindex("`\n  // The pins are longer"); u=u[:k]+blk+u[k:]
p.write_text(t[:i]+u+t[j:])
left=re.findall(r".{60}'"+O+r"'(?!,'"+N+")",p.read_text()); assert all("['sha'](" in x for x in left),left
# --- observationsprovet
p=pathlib.Path('__tests__/ediel-db01-current-write-api-observation.test.ts'); t=names_(show(p)); C=f'captured{RUN}Schema'; prev=re.search(r"^const (\w+) = '"+O+"'\n",t,re.M)[1]
changed=[list(k) for k in sorted(set(o)|set(n)) if o.get(k)!=n.get(k)]; modified=[k for k in changed if tuple(k) in o and tuple(k) in n]; removed=[k for k in changed if tuple(k) not in n]
fx=f'__tests__/fixtures/db01-capture-{TAG}-changed-objects.json'
for old_ in json.load(open(P+'sim15/fixturer.json')) if pathlib.Path(P+'sim15/fixturer.json').exists() else []:
    if old_!=fx and pathlib.Path(old_).exists() and subprocess.run(['git','ls-files','--error-unmatch',old_],capture_output=True).returncode: print('OBS äldre torrkörd fixtur ligger kvar:',old_)
pathlib.Path(fx).write_text(json.dumps({'changed':changed,'modified':modified,'removed':removed},indent=1)+'\n'); json.dump([fx],open(P+'sim15/fixturer.json','w')); print('fixtur',len(changed),len(modified),len(removed))
ck=re.search(r"^const changed51807160921 = [^\n]*\n",t,re.M).end()
t=t[:ck]+f"// Capture {RUN}: {W}.\nconst {C} = '{N}'\nconst changed{RUN} = JSON.parse(readFileSync('{fx}', 'utf8')) as {{ changed: string[][]; modified: string[][]; removed: string[][] }}\n"+t[ck:]
t=once(t,f"expect(schemaSha256).toBe({prev})",f"expect(schemaSha256).toBe({C})")
t=re.sub(r"(it\.each\(\[[^\]]*"+prev+r")\]\)\('qualifies capture",r"\1, "+C+"])('qualifies capture",t); assert f'{prev}, {C}])(' in t
t,k_=re.subn(r"^(    schemaPins: \[.*?)\],$",r"\1, "+C+"],",t,count=1,flags=re.M); assert k_==1
t=once(t," ):\n  if revision=='historical'",f"  '{BASE}',\n ):\n  if revision=='historical'")
t=once(t,"s55, s56=results\n","s55, s56, s57=results\n"); t=once(t," del results[-78:]"," del results[-79:]")
i=re.search(r"^   's56WriterProfileCheck':.*\n.*\n",t,re.M).end()
b_=re.search(r"^   's56Schema':.*\Z",t[:i],re.M|re.S)[0].replace('s56','s§').replace('s55','s56').replace('s§','s57')
t=t[:i]+b_+t[i:]
def ts(rows,ind=6): return '[\n'+''.join(' '*ind+'['+', '.join("'"+x.replace("'","\\'")+"'" for x in r)+'],\n' for r in rows)+'    ]'
names=sorted({nm(k) for k in NK}); wr=re.search(r"",'')
WN={(r['schema'],r['name']) for r in json.load(open(P+'sim15/want.json'))}
acl=sorted(k for k in set(o)|set(n) if k[1]=='ACL' and k[2].startswith('FUNCTION ') and (k[0],k[2][9:].split('(')[0]) in WN and (o.get(k)!=n.get(k) or (k[0]+'.'+k[2][9:].split('(')[0]) in names))
j=re.search(r"^    s56WriterProfileCheck: \{.*?\n    \} \},\n",t,re.M|re.S).end()
t=t[:j]+f"""    // Capture {RUN}: {W}.
    s57Schema: {C},
    s57ChangedList: changed{RUN}.changed,
    s57Modified: changed{RUN}.modified,
    s57Removed: changed{RUN}.removed,
    s57WriterNamesAdded: [[
{''.join(f"      '{x}',{chr(10)}" for x in names)}    ], [], {nw}],
    s57WriterAclChanged: {ts(acl)},
    s57WriterDefinitionsChanged: {ts(sorted(NK+CHB))},
    // The preimage is projected row by row from the 323 observed rows of the preceding profile, see the workflow profile.
    s57WriterProfileCheck: {{ canonical: true, delta: {{ function_count: {nw},
      canonical_definitions_sha256: '{CANON}',
      before_catalog_sha256: '{NP}',
    }} }},
"""+t[j:]
X=['sharing_repeats','production_attestation','requeue_keeps_origin']; XS=['ediel_smode_request_ledger','ediel_smode_responses']
EXN=[x.split('/')[-1][:14] for x in J['EXP'] if '20261208700000' not in x]; assert len(EXN)==len(X)+len(XS)
t=once(t,"'imported_contract_pdf_archive', 'utilts_received_sender_history']):continue","'imported_contract_pdf_archive', 'utilts_received_sender_history', "+', '.join(map(repr,XS+X))+"]):continue")
t=once(t,"      '20270120633001', '20270120638001',\n","      '20270120633001', '20270120638001',\n      // S mode of energy sharing, the attestations and the requeues of one file, read by the guards of collection 15.\n      "+' '.join(f"'{x}'," for x in EXN)+"\n")
i=t.index("  it('installs the extracted tables and the new guards"); m=t.index("  it('installs the readiness table and the wrong recipient guards",i); j=t.index("  it('installs the disconnection review extracts",i); u,v=t[i:m],t[m:j]
u=once(u," if e['collection14_schema'] else [])]:"," if e['collection14_schema'] else []),*("+repr(X)+" if e['collection15_schema'] else [])]:")
u=once(u,"# The ROOT body of the declaration guard is a step","""if e['collection15_schema']:
  # The tables which the workflow installs in the guard transaction itself, after the mixed tables that they refer to.
  for name,bounds in e['current_guard_tables'].items():
    text=(pathlib.Path('supabase/migrations')/name).read_text()
    assert hashlib.sha256(text.encode()).hexdigest()==e['current_guard_donors'][name]
    for a,b in bounds:
      assert text.count(a)==1
      i=text.index(a);tables.append(text[i:text.index(b,i)])
# The ROOT body of the declaration guard is a step""")
u=once(u,"'collection14':e['collection14_schema'],","'collection14':e['collection14_schema'],'collection15':e['collection15_schema'],")
u=once(u,"collection14: boolean; edition","collection14: boolean; collection15: boolean; edition")
NT=[x for x in J['EXTAB'] if not x.startswith('public.')]
u=once(u,"'gridex_utilts_issuer.receipt_authority', 'gridex_utilts_issuer.mail_assessment'] : [])]","""'gridex_utilts_issuer.receipt_authority', 'gridex_utilts_issuer.mail_assessment'] : []),
      ...(plan.collection15 ? [
"""+'\n'.join("        '"+x+"'," for x in NT)+"\n      ] : [])]")
have=set(re.findall(r"'([\w.]+)'",u[u.index("    const names = ["):]))
add=sorted(({nm(k) for k in REST+AGAIN}|{'gridex_ediel_readiness.keep_attestation_v1'})-have)
u=once(u,"'gridex_utilts_issuer.remember_registered_v1',\n      ] : [])]\n","'gridex_utilts_issuer.remember_registered_v1',\n      ] : []),\n      ...(plan.collection15 ? [\n"+'\n'.join('        '+' '.join(f"'{x}'," for x in add[a:a+2]) for a in range(0,len(add),2))+"\n      ] : [])]\n")
overl=sum(1 for k in n if k[1]==F and nm(k) in add)
u=once(u,"toHaveLength(plan.collection14 ? 237","toHaveLength(plan.collection15 ? "+str(237+overl)+" : plan.collection14 ? 237")
u=once(u,"      UNION ALL SELECT 'rls', t.name,","""      -- The points of a request in S mode, the only one of its extracts which this capture lacks.
      UNION ALL SELECT 'sharing', attname::text, concat_ws(' ', format_type(atttypid, atttypmod), attnotnull) FROM pg_attribute
        WHERE attrelid = 'public.ediel_energy_sharing_s_requests'::regclass AND attname = 'request_points' AND 'gridex_ediel_readiness.production_attestations' = ANY ($2)
      UNION ALL SELECT 'rls', t.name,""")
u=once(u,"      expect(installed).toEqual(current.filter((row) => !isGate(row) && !isIndex(row)))\n","""      // The trigger that withdraws a sender approval with its test (20270120632001) is a later effect on the attestations, not read by a guard.
      const isWithdrawal = (row: { kind: string; name?: string }) => row.kind === 'trigger' && row.name === 'gridex_ediel_readiness.production_attestations withdraw_sender_test'
      expect(installed.filter(isWithdrawal)).toEqual([])
      expect(current.filter(isWithdrawal)).toHaveLength(plan.collection15 ? 1 : 0)
      expect(installed).toEqual(current.filter((row) => !isGate(row) && !isIndex(row) && !isWithdrawal(row)))
""")
v=once(v,"at('gridex_utilts_issuer.read_v1(' if e['collection14_schema']","at('"+nm(REST[-1])+"(' if e['collection15_schema'] else 'gridex_utilts_issuer.read_v1(' if e['collection14_schema']")
v=once(v,"last-first+1==(156 if","last-first+1==("+str(156+len(REST))+" if e['collection15_schema'] else 156 if")
p.write_text(t[:i]+u+v+t[j:]); print('nya vaktnamn i provet',overl)
