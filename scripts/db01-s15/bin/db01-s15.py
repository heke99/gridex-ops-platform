"""db01-s15.py <fångstkörning>: bygger om DB01-profilen för samling 15 från basens filer och aktuell supabase/schema.sql.
Körs i arbetskopians rot. Stannar om en funktion inte är läst (db01-s15-granskat.json), om något försvinner ur urvalet eller öppnas,
och om en vakt läser en tabell som varken finns i den historiska databasen eller i utdragen nedan."""
import sys; sys.dont_write_bytecode=True
import re,json,pathlib,subprocess,ast,textwrap as tw
RUN=sys.argv[1]; PP='/tmp/claude-0/s/331777612719/scratchpad/'; B=KALLA='622c87bec'
sys.path.insert(0,PP+'bin'); import pin15
FILES=pin15.FILES; TORR=RUN=='0'
# Arbetsflödet kan ha fått andra rader i samling 15: de fem filerna återställs till HEAD, inte till basen.
for f in FILES: pathlib.Path(f).write_bytes(subprocess.check_output(['git','show','HEAD:'+f]))
S=open(PP+'bin/db01bind15.py').read(); sys.argv=['x',B,RUN,'']; exec(S.split('# The new hash is listed first')[0]); FB=BASE
def once(t,a,b,c=1): assert t.count(a)==c,(a[:100],t.count(a)); return t.replace(a,b)
OR,OG,OPRE,OCANON,OBASE,OE=[re.search("'("+x+r"\w{56})'",wf)[1] for x in ('4f6944c5','3a6f43b1','925b1b88','6dd6c08a','4f1b1d1d','03e58bab')]
q=subprocess.run(['python3','-I',PP+'bin/db01delta15.py',B],text=True,capture_output=True); assert q.returncode==0,q.stderr[-3000:]
D=q.stdout; open(PP+'db01-delta15.txt','w').write(D)
R,nr=re.search(r'READER_NEW (\w+) (\d+)',D).groups(); G,nf=re.search(r'GUARD_NEW (\w+) (\d+)',D).groups(); oc,CANON,nw=re.search(r'CANON (\w+) (\w+) (\d+)',D).groups(); no=re.search(r'OBJEKT (\d+)',D)[1]
assert oc==OCANON; nr,nf,nw,no=map(int,(nr,nf,nw,no))
assert 'E66DEP_NEW' not in D,'E66-tabellerna i urvalet har ändrats: samma handarbete som i samling 14 (nya orsakskoder)'; assert not re.search(r'^CLOSURE',D,re.M) or 'CLOSURE' in D
L=lambda p:[ast.literal_eval(l[len(p):].strip()) for l in D.split('\n') if l.startswith(p+'(')]
sel_new,sel_ch,sel_gone=L('ny '),L('ändrad '),L('borta '); F='FUNCTION'
rd=re.search(r'^reader \+ (.*?) - (.*?) \d+ \d+$',D,re.M); READ=sorted(ast.literal_eval(rd[1]) if rd[1]!='set()' else []); assert rd[2]=='set()','läsare försvinner: '+rd[2]
wn=re.search(r'^WNAMES (\d+) (\d+)',D,re.M); assert int(wn[2])==nw
assert not sel_gone,('försvinner ur urvalet, kräver handarbete',sel_gone)
CH=[(tuple(ast.literal_eval(m[1])),m[2]) for m in re.finditer(r"^\s+(\[.*\]|\(.*\)) (EJ GUARD|GUARD)$",D,re.M)]
WONLY=[k for k,g_ in CH if g_=='EJ GUARD']
PRE_,REST,SAME,AGAIN,FLYTT=[[tuple(k) if isinstance(k[0],str) else tuple(map(tuple,k)) for k in x] for x in json.loads(subprocess.check_output(['python3','-c',"exec(open('%sbin/ordn15.py').read());print('@@'+json.dumps([pre,rest,same,again,flytt]))"%PP],text=True,stderr=subprocess.DEVNULL).split('@@')[1])]
REST=PRE_+REST
oldsrc,newsrc=old,new; SRC=src
exec(open(PP+'bin/rowlib.py').read())
o,n=ns['blocks'](oldsrc),ns['blocks'](newsrc); base56=base
# --- varje funktion ska vara läst i just den här lydelsen
LAST=PP+'db01-s15-granskat.json'; TOUCHED=sorted(set(REST+AGAIN+SAME)); GR={tuple(k):h for k,h in json.load(open(LAST))} if pathlib.Path(LAST).exists() else {}
ol=[k for k in TOUCHED if GR.get(k)!=sha(n[k])]
json.dump([[k,sha(n[k])] for k in TOUCHED],open(PP+'db01-s15-att-lasa.json','w'))
if ol: print('INTE LÄSTA i den här lydelsen (läs med visa15.py, spara sedan db01-s15-att-lasa.json som db01-s15-granskat.json):',*ol,sep='\n  ')
if ol: sys.exit(4)
aclk=lambda k:[q_ for q_ in n if q_[0]==k[0] and q_[1]=='ACL' and q_[2].startswith('FUNCTION '+k[2].split('(')[0]+'(')]
SEL=set(sel_new); SCHN=[k for k in sel_new if k[1]=='SCHEMA']; SCHA=[k for k in sel_new if k[0]=='-' and k[1]=='ACL']
assert not SCHA,('ny schemarätt, kräver handarbete',SCHA)
NEWF=[k for k in sel_new if k[1]==F]; ACLN=[k for k in sel_new if k[1]=='ACL']; OVR=[k for k in sel_new if k not in NEWF+ACLN+SCHN]; assert not OVR,OVR
rep={tuple(x['identity']):x['sha256'] for x in json.load(open(PP+'sim14/art/current-write-api-catalog-before.json'))['objects']}
for k in SCHN: assert o.get(k)==n[k],('nytt schema måste skapas i återspelningen',k)
# rättigheter: en ny rätt får inte öppnas. TO-rader godtas bara när funktionen redan hade samma rätt i förra bilden.
for a in ACLN: assert n[a].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in n[a],a; assert ' TO ' not in n[a] or o.get(a)==n[a],('öppnad rätt',a,n[a])
for a in {q_ for k in REST+AGAIN for q_ in aclk(k)}: assert a in ACLN or o.get(a)==n[a] or (a not in o and ' TO ' not in n[a]),('ändrad rätt',a)
INSTACL=[a for k in REST for a in aclk(k) if (k not in base56 and (a in ACLN or k in WONLY))]
AK=sorted({k for k in REST if k not in base56 and k[0]=='public'})
for k in sel_ch: assert k[1]==F,('ändrat annat än funktion',k)
# --- tabeller som kropparna läser
M={}
def mig(x): M[x]=next(pathlib.Path('supabase/migrations').glob(x+'_*')).as_posix(); return M[x]
EX={ # utdrag före vakterna
 '20261208700000':('exact energy_sharing_cases and energy_sharing_case_points tables with indexes, RLS and grants, without the policies for signed-in sessions',
  [('CREATE TABLE public.energy_sharing_cases (','\n-- Läsning kräver både åtkomst'),('CREATE TABLE public.energy_sharing_case_points (','\nCREATE POLICY energy_sharing_case_points_company_read')]),
 '20261222100000':('exact activation and request tables of S mode with indexes, RLS and grants, without the policies for signed-in sessions',
  [('CREATE TABLE public.ediel_energy_sharing_s_activations (','\n\n-- Beslutslogg för hela'),('ALTER TABLE public.ediel_energy_sharing_s_activations ENABLE ROW','\nCREATE POLICY ediel_energy_sharing_s_activations_company_read'),
   ('ALTER TABLE public.ediel_energy_sharing_s_requests ENABLE ROW','\nCREATE POLICY ediel_energy_sharing_s_requests_company_read')]),
 '20261222100100':('exact relation table of S mode with indexes, RLS and grants, without the policies for signed-in sessions',
  [('CREATE TABLE public.ediel_energy_sharing_s_relations (','\n\nALTER TABLE public.ediel_energy_sharing_s_events'),('ALTER TABLE public.ediel_energy_sharing_s_relations ENABLE ROW','\nCREATE POLICY ediel_energy_sharing_s_relations_company_read')]),
 '20270120430000':('exact request_points column of the S mode requests',[('ALTER TABLE public.ediel_energy_sharing_s_requests ADD COLUMN request_points text[];','\nCREATE FUNCTION public.gridex_ediel_smode_capture_points_v1')]),
 '20270120655001':('exact production_attestations table with RLS, closed grants and its history trigger, and the platform evidence constraints',
  [('CREATE TABLE gridex_ediel_readiness.production_attestations (','\n\nCREATE FUNCTION gridex_ediel_readiness.has_production_role_v1'),('ALTER TABLE gridex_ediel_readiness.platform_evidence DROP CONSTRAINT','\n\n-- Beviset för den motorversion')]),
 '20270120665001':('exact same_file_requeues_v1 table with index, RLS and closed grants',[('CREATE TABLE gridex_ediel_transport.same_file_requeues_v1 (','\n\n-- När motpartens senaste besked')])}
DON={ # utdrag som hänvisar till E66-tabellerna och därför läggs i samma steg som vakterna, efter dem
 '20270120646001':[('CREATE TABLE gridex_e66_intake.point_deliveries (','\n\n-- One IDE that cannot be stored now.'),('CREATE TABLE gridex_e66_intake.point_replaced_hours (','\n\nCREATE FUNCTION public.gridex_commit_e66_point_delivery_v1(')],
 '20270120652001':[('CREATE TABLE gridex_e66_intake.point_request_basis (','\n\n-- The request that this stepwise source answers')],
 '20270120653001':[('CREATE TABLE gridex_e66_intake.replaced_deliveries (','\n\n-- What a person decided about'),('CREATE TABLE gridex_e66_intake.delivery_decisions (','\n\nALTER TABLE gridex_e66_intake.point_delivery_holds')],
 '20270120654101':[('CREATE TABLE gridex_e66_intake.received_deliveries (','\n\n-- A person has decided that the values'),('CREATE INDEX delivery_decisions_rejected_series_idx','\n\n-- A late older series is born')]}
EXTAB=['public.energy_sharing_cases','public.energy_sharing_case_points','public.ediel_energy_sharing_s_activations','public.ediel_energy_sharing_s_requests','public.ediel_energy_sharing_s_relations','gridex_ediel_readiness.production_attestations','gridex_ediel_transport.same_file_requeues_v1',
 *('gridex_e66_intake.'+x for x in ('point_deliveries','point_replaced_hours','point_request_basis','replaced_deliveries','delivery_decisions','received_deliveries'))]
KVAR={'gridex_e66_metering_stage.jobs','gridex_e66_metering_stage.mixed_normalization_receipts','gridex_e66_request_retry.commands'} # läggs in av tidigare steg i arbetsflödet
inrep={k[0]+'.'+k[2] for k in rep if k[1]=='TABLE'}|{k[0]+'.'+k[2] for k in base56 if k[1]=='TABLE'}|KVAR|set(EXTAB); allt={k[0]+'.'+k[2] for k in n if k[1]=='TABLE'}
miss={t:[k[2].split('(')[0] for k in REST+AGAIN if re.search(r'\b'+re.escape(t)+r'\b',n[k])] for t in allt-inrep}; miss={t:u for t,u in miss.items() if u}
assert not miss,('tabeller som kräver nytt utdrag',miss)
fnn={k[0]+'.'+k[2].split('(')[0] for k in n if k[1]==F}; have={k[0]+'.'+k[2].split('(')[0] for k in [*rep,*base56,*REST,*AGAIN] if k[1]==F}
mf={f:[k[2].split('(')[0] for k in REST+AGAIN if re.search(r'\b'+re.escape(f)+r'\s*\(',n[k].split(' AS $',1)[1])] for f in fnn-have}; mf={f:u for f,u in mf.items() if u}; assert not mf,('anropade funktioner som saknas i återspelningen',mf)
# nya kolumner som kropparna läser i en tabell som redan finns i återspelningen syns i skillnaden mellan bilderna
cols=lambda x:set(re.findall(r'^    (\w+) ',x,re.M)); nk={(k[0]+'.'+k[2],c) for k in n if k[1]=='TABLE' and k in o and o[k]!=n[k] for c in cols(n[k])-cols(o[k])}
print('nya kolumner i befintliga tabeller som nämns i kropparna:',sorted((t,c) for t,c in nk if t not in EXTAB and any(re.search(r'\b'+c+r'\b',n[k]) and t in n[k] for k in REST+AGAIN)))
# --- rader före skrivaren
want=json.load(open(PP+'sim14/want.json')); assert dj(want)==OPRE and len(want)==323
key=lambda r:(r['schema'],r['name'],r['identity_arguments']); at=lambda k:[i for i,r in enumerate(want) if (r['schema'],r['name'])==(k[0],k[2].split('(')[0])]
for r in want:
    k=find(o,r); assert k,r
    OWN[k]=r['owner']
    if row(o,k)!=r: print('RAD AVVIKER FRÅN DUMPEN',k,{f:(r[f],row(o,k)[f]) for f in r if r[f]!=row(o,k)[f]})
def put(cat,k):
    w=row(cat,k); i,=at(k); assert {**want[i],'body_sha256':w['body_sha256']}==w,('ATTRIBUT',k,want[i],w); want[i]=w
was={(r['schema'],r['name']) for r in want}; isnew=lambda k:(k[0],k[2].split('(')[0]) not in was
NK=[k for k,_ in CH if isnew(k)]; CHB=[k for k,_ in CH if not isnew(k)]
for k in NK: assert k not in base56 and k in REST,('ny skrivfunktion som inte läggs in',k); want.append(row(n,k))
want.sort(key=key)
for k in CHB: assert k in REST+AGAIN,('ändrad skrivfunktion som inte byts',k); put(n,k)
assert len(want)==nw-1; NP=dj(want); json.dump(want,open(PP+'sim15/want.json','w')); print('before_catalog',NP,len(want),'nya',len(NK),'ändrade kroppar',len(CHB)); NB=OBASE
text=lambda p:pathlib.Path(p).read_bytes().decode()
def cut(x,ex):
    r=[]
    for a,b in ex: assert x.count(a)==1,(a,x.count(a)); i=x.index(a); r.append(x[i:x.index(b,i)])
    return 'BEGIN;\n'+'\n'.join(r)+'\nCOMMIT;'
TAG=N[:8]; FL='collection15_schema'
migs=sorted(p.name[:14] for p in pathlib.Path('supabase/migrations').glob('2*.sql')); SPAN=f"{min(m for m in migs if m>'20270120640001')} to {migs[-1]}"
json.dump(dict(N=N,O=O,RUN=RUN,BASE=FB,NP=NP,NB=NB,G=G,OG=OG,R=R,CANON=CANON,READ=READ,REST=REST,AGAIN=AGAIN,SAME=SAME,FLYTT=FLYTT,INSTACL=INSTACL,ACLN=ACLN,SCHN=SCHN,AK=AK,WONLY=WONLY,NK=NK,CHB=CHB,sel_new=sel_new,sel_ch=sel_ch,sel_gone=sel_gone,
  SPAN=SPAN,EXTAB=EXTAB,EXP=[mig(x) for x in EX],DONP=[mig(x) for x in DON],nr=nr,nf=nf,nw=nw,no=no),open(PP+'db01-s15.json','w'))
PIN=pin15.pins(B)
def names_(t):
    for x,(y,_) in PIN.items(): t=t.replace(x,y)
    return t
short=lambda ks:', '.join(k[2].split('(')[0] for k in ks); full=lambda ks:', '.join(k[0].replace('gridex_','',1)+'.'+k[2].split('(')[0] for k in ks)
wrap=lambda s_,p='              # ':''.join(p+l+'\n' for l in tw.wrap(s_,112))
t=names_(lists(WF.read_text()))
a=f"                      before_catalog_sha256='{OPRE}')\n"
t=once(t,a,a+f"              # {TAG} (capture run {RUN}, collection 15, {SPAN}): {nw} names.\n"+wrap(f"Joining the closure: {short(NK)}.")+wrap(f"Existing writer bodies that change: {full(CHB)}.")
 +wrap(f"The preimage is the 323 rows above with those bodies replaced and with the {len(NK)} new rows. None of them exists in BASE56, so the baseline rows are the same 243.")+f"""              if schema=='{N}':
                  profile.update(function_count={nw},
                      canonical_definitions_sha256='{CANON}',
                      before_catalog_sha256='{NP}')
""")
i=re.search(r"^          collection14_schema=sha\(schema_source\)[^\n]*\n",t,re.M).end()
t=t[:i]+f"          # {TAG} ({SPAN}) brings {len(NEWF)} functions into the guard scope, {len(READ)} of them readers.\n          {FL}=sha(schema_source)=='{N}'\n"+t[i:]
t=once(t,f"!=('{OR}' if collection14_schema else",f"!=('{R}' if {FL} else\n              '{OR}' if collection14_schema else")
i=t.index("              # 46c086d9 has 517 function names")
t=t[:i]+f"              # {TAG} has {nf} function names and {no} identities. Nothing leaves the scope.\n"+wrap('New in the scope with their ACLs: '+short(NEWF)+'.')+wrap('Changed: '+full(sel_ch)+'.')\
 +wrap('Nothing is opened: a grant among them is the one which the function had in the preceding capture.')+f"              '{G}' if {FL} else\n"+t[i:]
K=lambda ks:''.join(f"                    {k!r},\n" for k in ks)
a="              replacements=[]\n              for key in keys:\n                  if key not in function_keys and key not in writer_only"
fl=''.join(f"                  # {d[2].split('(')[0]} is now read by {k[2].split('(')[0]}, a SQL function, so it is installed first.\n                  callee={d!r}\n                  keys.remove(callee);keys.insert(keys.index({k!r}),callee)\n" for d,k in FLYTT)
wo=[k for k in WONLY if k in REST]
wo_=f"                  # These belong to the writer closure only; they are pinned by the canonical writer definitions and the preimage.\n                  writer_only.update([\n{K(wo)}                  ])\n" if wo else ''
t=once(t,a,f"""              if {FL}:
{fl}{wo_}                  # Callees first. The tables they read are the last entries of current_reader_dependencies, and current_guard_tables.
                  keys=keys+[
{K(REST)}                  ]
"""+a)
i=t.index("              return replacements\n\n          def apply_current_guard_donors")
sig=lambda k:'public.'+k[2]
rv=''.join(f"                  replacements.append('REVOKE ALL ON FUNCTION {sig(k)} FROM PUBLIC, anon, authenticated;')\n" for k in AK)
t=t[:i]+f"""              if {FL}:
                  replacements += [expected[key] for key in [
{K(INSTACL)}                  ]]
"""+("                  # A function created in public gets the default grants there. Their migrations revoke them by name; the service role\n                  # keeps EXECUTE.\n"+rv if rv else '')+t[i:]
# --- E66-tabellerna läggs i samma transaktion som vakterna
l=re.search(r"^            '20270120638001_utilts_received_sender_history.sql':'\w+'\}\n",t,re.M)[0]
base_=lambda x:mig(x).split('/')[-1]
t=once(t,l,l[:-2]+",\n            # Only the tables of current_guard_tables.\n"+',\n'.join(f"            '{base_(x)}':'{sha(text(mig(x)))}'" for x in DON)+f"""}}
          # Six tables that the {TAG} guard bodies read. They refer to the mixed tables below, so they are installed after those and
          # before the bodies. Each start is unique, each end is the first one after it.
          current_guard_tables={{
"""+',\n'.join(f"            {base_(x)!r}:{v!r}" for x,v in DON.items())+"}\n")
a="              move_out=donor_sources['"
t=once(t,a,"""              guard_tables=[]
              for name,bounds in current_guard_tables.items():
                  for start,end in bounds:
                      if donor_sources[name].count(start)!=1:fail('current guard table statement not unique: '+name)
                      first=donor_sources[name].index(start);guard_tables.append(donor_sources[name][first:donor_sources[name].index(end,first)])
"""+a)
t=once(t,"issuer_duplicate_constraint,move_out,","issuer_duplicate_constraint,*guard_tables,move_out,")
# --- utdrag före vakterna; energidelningens utdrag finns redan och får punkterna också
x='20261208700000'; m=re.search(r"           \{'path': '"+re.escape(mig(x))+r"',\n            'sha256': '(\w+)',\n            'scope': '[^\n]*\n            'installed_sql_sha256': '\w+'\}",t); assert m[1]==sha(text(mig(x)))
def item(x): return f"""           {{'path': '{mig(x)}',
            'sha256': '{sha(text(mig(x)))}',
            'scope': '{EX[x][0]}',
            'installed_sql_sha256': '{sha(cut(text(mig(x)),EX[x][1]))}'}}"""
t=once(t,m[0],item(x)); l=re.search(r"^            '"+re.escape(mig(x))+r"':\[.*\],\n",t,re.M)[0]; t=once(t,l,f"            {mig(x)!r}:{EX[x][1]!r},\n")
E_=[x for x in EX if x!='20261208700000']; p_=pathlib.Path(next(pathlib.Path('supabase/migrations').glob('20270120638001_*'))).as_posix()
m=re.search(r"           \{'path': '"+re.escape(p_)+r"',\n(?:            '[^\n]*\n)*?            'installed_sql_sha256': '\w+'\}\]\n",t)
t=once(t,m[0],m[0].replace('}]\n','},\n')+f"           # What the {TAG} guard bodies read and BASE56 lacks: the S mode of energy sharing, the attestations and the requeues of one file.\n"+',\n'.join(map(item,E_))+']\n')
l=re.search(r"^            '"+re.escape(p_)+r"'[^\n]*\]\}\n",t,re.M)[0]
t=once(t,l,l[:-2]+''.join(f",\n            {mig(x)!r}:{EX[x][1]!r}" for x in E_)+'}\n')
i=re.search(r"^          collection14_schema=receipt\[[^\n]*\n",t,re.M).end()
t=t[:i]+f"          {FL}=receipt['root_source']['blobs']['supabase/schema.sql']['sha256']=='{N}'\n"+t[i:]
t=once(t,"guard_objects=(517,22,1151) if",f"guard_objects=({nf},22,{no}) if {FL} else (517,22,1151) if")
t=once(t,"guard_readers=301 if",f"guard_readers={nr} if {FL} else 301 if")
t=once(t,f"!=('{OPRE}' if collection14_schema",f"!=('{NP}' if {FL} else '{OPRE}' if collection14_schema")
t=once(t,"writer.get('function_count')!=(324 if collection14_schema",f"writer.get('function_count')!=({nw} if {FL} else 324 if collection14_schema")
left=re.findall(r".{60}'"+O+r"'(?!,'"+N+")",t); assert not left,left; WF.write_bytes(t.encode())
p=pathlib.Path('scripts/ediel-db01-current-native.config.ts'); t=names_(lists(p.read_text()))
t=once(t,"const expectedGuardCounts = isCollection14Capture\n",f"""// {TAG} ({SPAN}) brings {len(NEWF)} guard functions into the scope, {len(READ)} of them readers.
const isCollection15Capture = currentSchemaSha === '{N}'
const expectedGuardCounts = isCollection15Capture
  ? {{functions: {nf}, relations: 22, objects: {no}, readers: {nr}}}
  : isCollection14Capture
""")
left=re.findall(r".{60}'"+O+r"'(?!,'"+N+")",t); print('config kvar',left); p.write_text(t)
p=pathlib.Path('scripts/helpers/ediel-db01-reader-catalog.py'); t=p.read_text(); m=re.search(r"    '"+O+r"':\n        '([0-9a-f]{64})',\n",t)
spec=importlib.util.spec_from_file_location('rc',p); rc=importlib.util.module_from_spec(spec); spec.loader.exec_module(rc); ra,rb=rc.reader_scope_digest(oldsrc),rc.reader_scope_digest(newsrc); print('läsarkatalog',m[1][:8],rb[:8]); assert ra==m[1]
# Vad i läsarnas urval skiljer: bara projektionens kropp får ändras här. Den läses efter att vakterna är inlagda, så dess låsta kropp följer med.
import collections
def scope_objs(schema):
    r=collections.defaultdict(list); hs=list(rc.SCHEMA_HEADER.finditer(schema)); real=rc.json.dumps; box=[]
    rc.json=type('J',(),{'dumps':staticmethod(lambda v,**k:(box.append(v),real(v,**k))[1])}); rc.reader_scope_digest(schema); rc.json=json; return dict((tuple(k),v) for k,v in box[0])
qa,qb=scope_objs(oldsrc),scope_objs(newsrc); dq=sorted(k for k in set(qa)|set(qb) if qa.get(k)!=qb.get(k)); print('läsarurvalet skiljer i',dq)
PRJ=(rc.TRANSPORT_SCHEMA,F,rc.PROJECTION+'(public.ediel_messages)'); assert dq in ([],[PRJ]),('annat i läsarnas urval har ändrats, kräver handarbete',dq)
for w,k in ((rc.WRAPPER,(rc.TRANSPORT_SCHEMA,F,rc.WRAPPER+'(public.ediel_messages)')),): assert sha(body(n[k])[2])==rc.CURRENT_BODIES[w]
RN='Same reader scope.'
if dq:
    RN='The projection now reads the receipt\n    # after a confirmed loss (20270120665001); nothing else in the reader scope changes.'
t=t[:m.end()]+f"    # Capture {RUN}: collection 15 ({SPAN}). {RN}\n    '{N}':\n        '{rb}',\n"+t[m.end():]
t=once(t,rc.CURRENT_BODIES[rc.PROJECTION],sha(body(n[PRJ])[2])); p.write_text(t)
cur=lambda:textwrap.dedent(WF.read_text().split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
e=run(new,cur()); print('profilen läser in',e['guard'][:8],len(e['selected']),len(e['names'])); run(old,cur()); print('förra bilden läser in')
print('nya vakter',len(NEWF),'ändrade',len(sel_ch),'läsare',nr,'skrivare',nw,'flyttade',FLYTT,'endast skrivare',short(WONLY))
