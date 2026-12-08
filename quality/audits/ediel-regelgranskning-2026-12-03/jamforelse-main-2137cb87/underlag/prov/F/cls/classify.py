import gzip,json,re,sys,collections
sys.path.insert(0,'.'); sys.path.insert(0,'..')
from fieldv import V,OK,FEL,SAK,EJ,FM
from rules import rules
import extra
from codematrix import load as loadcm
CM=loadcm()
JMF='<JMF>'
P=[json.loads(l) for l in gzip.open(JMF+'/omrade_F.jsonl.gz','rt',encoding='utf-8')]
BYID={p['id']:p for p in P}
RULES=rules()
TSP=open('<WT>/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts',encoding='utf-8').read()
TSPROWS={}
for m in re.finditer(r'\[(\d+),"([^"]+)","(\w+)","(\w*)","(\w*)","(\w*)","(\w*)","(\w*)"',TSP): TSPROWS.setdefault(m.group(2),[]).append((int(m.group(1)),m.group(3),tuple(m.group(i) for i in range(4,9))))
GRAMMAX={'UNH':1,'BGM':1,'DTM':9,'SG2':99,'NAD':1,'SG5':99999,'IDE':1,'LOC':9,'LIN':9,'PIA':9,'STS':9,'MEA':9,'SG6':99,'RFF':9,'SG7':99,'CCI':1,'CAV':99,'SG8':99999,'SEQ':1,'MOA':9,'SG10':9,'PRI':1,'CUX':1,'SG11':99,'QTY':1,'SG12':99,'UNT':1}
FIELDFLIK={'Fältkatalog DDQ DGI','Fält per meddelande','Fält E31 S03 S04 och E74','Fält i S02 S07 och S08','Fältvillkor E30 E66 E72 E73','Fält i S01 S05 och S06'}
TYPES=['S01','S02','S03','S04','S05','S06','S07','E30','E31','E66','E72','E73','E74','ERR']
def txt(p): return ' '.join([p['id'],p['regel'],p['forvantat_beteende'],p.get('testfall','')])
def field_type(p):
  m=re.match(r'Fält (\w+)(?: \([^)]*\))? i (\w+):',p['regel'])
  if m: return m.group(2),m.group(1)
  med=p['meddelande'].replace('UTILTS ','')
  if med=='APERAK för UTILTS': return 'APERAK',p['falt']
  return med,p['falt']
def status_of(p):
  k=p['kolumner']
  for key in ('R/D/O i undertypen','Tryckt status','Status'):
    if key in k and k[key] not in (None,''): return k[key]
  m=re.search(r': ([RDOX\-–])[;.]',p['regel'])
  return m.group(1) if m else None
def mode_of(p):
  r=p['riktning']
  return 'recv' if r=='tar emot' else ('send' if r=='skickar' else 'both')
OUT={}
def put(p,v,extra=''):
  u,k,t,m=v
  OUT[p['id']]=(u,k,t,(m+(' '+extra if extra else '')).strip())
for p in P:
  T=txt(p); fl=p['flik']; med=p['meddelande']
  # PROV rows: follow provar_regel if it is an id in this area later
  if fl in FIELDFLIK:
    t,f=field_type(p)
    st=status_of(p)
    v=V(t,f,st,mode_of(p) if fl=='Fältkatalog DDQ DGI' else ('recv' if t in ('S07',) and not re.search(r'\b(Sänd|Bygg|Ange|Sätt)\b',p['regel']) else 'both'))
    if v is None: v=(EJ,FM,'-',f'Typ {t} hanteras inte i rollen DDQ/DGI; fältstatus finns i utiltsFieldMatrix men ingen Gridex-kodväg.')
    put(p,v); continue
  if fl=='UTILTS U3 U5 fältceller':
    k=p['kolumner']; t=k.get('Typ'); f=k.get('Fält'); s5=k.get('Status i U5')
    s5n='X' if s5 in ('-','–','',None) else s5
    if f and f.startswith('A'):
      put(p,V('APERAK',f,s5)); continue
    if t=='ERR':
      put(p,V('ERR',f,s5)); continue
    c=CM.get((t,f))
    if c is None:
      put(p,(EJ,FM,'-',f'Fält {f} i {t} finns inte i kodens fältmatris (t.ex. S08/534-fält eller borttaget fält).')); continue
    reqs=sorted(set(x[0] for x in c)); line=c[0][3]
    if s5n in reqs: put(p,(OK,f'{FM}:{line}','ediel-utilts-field-matrix.test.ts',f'Kodens delade matris (25-A-3-bas, kvalificerad för 25-A-5) har {t}/{f}={s5n}, samma som U5-cellen.'))
    else: put(p,(FEL,f'{FM}:{line}','ediel-utilts-field-matrix.test.ts',f'U5 anger {t}/{f}={s5n} men kodens matris har {reqs}.'))
    continue
  if fl=='UTILTS U3 U5 bilaga 1':
    m=re.search(r'Fältnummer som tryckt: (\w+)',p['regel']); f=m.group(1) if m else p['falt']
    v=V('APERAK',f,'R') if f.startswith('A') else V('E66',f,'R','recv')
    if v is None or v[0]==EJ: v=(EJ,'lib/ediel/utilts/headerGuide.ts','-',f'Bilaga 1-kontroll för fält {f}: generell kontroll ej särskilt prövad.')
    put(p,v,'(Bilaga 1-kontroll, gemensam för mottagna typer)'); continue
  if fl=='E74 typ- och produktvillkor' or med=='E74':
    put(p,(SAK,'lib/ediel/rulebook/utiltsMarketSemantics.ts:52; lib/ediel/utilts.ts:399-400','-','Gridex har ingen E74-byggare eller E74-flöde (E74 manual_review, ej sändbar); produkt-/typval för E74 kan inte göras.')); continue
  if fl=='Räkneverkskoder':
    put(p,(SAK,'lib/ediel/utilts/meteringObservationParser.ts:101','-','Registerkod (RFF+AES/527) läses bara som text; ingen kodlista för räkneverkstyper, tariffperioder eller helgtabell finns i koden.')); continue
  if fl=='Segmentstruktur':
    k=p['kolumner']; seg=k.get('Segment eller grupp'); mx=k.get('Tryckt maxförekomst')
    if seg=='SG5' and mx=='999':
      put(p,(FEL,'lib/ediel/core/unsmGrammar.generated.json (SG5 max 99999); lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465','prov p3 "1000 IDE"','Standardens C 99999 tillämpas, men den svenska gränsen 999 SG5 kontrolleras inte vid mottagning: 1000 IDE ger positiv APERAK utan diagnos (utgående stoppas i preflight).')); continue
    put(p,(OK,'lib/ediel/core/unsmGrammar.generated.json; lib/ediel/core/syntaxValidator.ts','prov p1 "E66 no SEQ"',f'{seg}: standardens status/max (UNSM D.02B) kontrolleras i syntaxvalideringen; svensk lägre tryckt max ({mx}) kontrolleras inte separat.')); continue
  if fl.startswith('Segmentfält') or fl=='Elementstruktur':
    m=re.search(r'status (\w+)',p['regel']); st=m.group(1) if m else None
    if st=='M': put(p,(OK,'lib/ediel/core/unsmGrammar.generated.json; lib/ediel/core/syntaxValidator.ts','prov p1 "E66 no SEQ"; ediel-utilts-outbound-full-grammar.test.ts','M-element/segment och format kontrolleras av UNSM-grammatiken (negativt CONTRL).'))
    else: put(p,(EJ,'lib/ediel/core/unsmGrammar.ts','-',f'Elementets svenska status {st}: format kontrolleras generellt av UNSM-grammatiken, men elementvis R/D/N-status jämfördes inte en och en (fältvis status prövad i fältraderna).'))
    continue
  if fl in ('Tidsserieprodukter','Aktuella aggregatprodukter'):
    m=re.search(r'(?:Produktkod|Kortkod): (\w+)',p['regel'])
    code=m.group(1) if m else None
    tup=None
    mm=re.search(r'PC F511a: (\w+); PT F511b: (\w+); OT F511c: (\w+); LOD F511d: (\w+); BAP F511e: (\w+)',p['regel'])
    if mm: tup=mm.groups()
    rows=TSPROWS.get(code or '',[])
    if not rows: put(p,(FEL if fl=='Aktuella aggregatprodukter' else EJ,'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts','-',f'Produkt {code} finns inte i kodens katalog (TSP20260928)')); continue
    if tup and not any(r[2]==tup for r in rows): put(p,(FEL,f'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts:{17+rows[0][0]}','-',f'Produkt {code}: kodens PIA-kombination {rows[0][2]} skiljer sig från matrisens {tup}.')); continue
    put(p,(OK if fl=='Tidsserieprodukter' else FEL,'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts','-',
      f'Produkt {code} finns i kodens katalog med samma PIA-kombination.' if fl=='Tidsserieprodukter' else f'Produkt {code} finns i katalogen men katalogen används bara för S01-villkor; E31/S03-serien prövas inte mot produktens fält (502/223/254/513/508/506) – fel kombination godtas (prov p5 "S03 bad PIA").'))
    continue
  # generic keyword rules
  hit=None
  for pred,v in RULES:
    try:
      if pred(p,T): hit=v; break
    except Exception: pass
  if hit=='PKG999':
    if re.search(r'[Mm]ottag(?!are)|tar emot|[Mm]ottagning',T) or not re.search(r'[Dd]ela|[Pp]aketera|[Bb]ygg|[Ss]änd|[Ss]kicka|[Ss]amla',T):
      hit=(FEL,'lib/ediel/core/receivedUtiltsTransactionValidation.ts:17,26; lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465','prov p3 "1000 IDE"','Mottaget UTILTS med fler än 999 SG5 godtas positivt utan diagnos; utvärderingsprojektionen returnerar tyst null vid >999. (Utgående stoppas i preflight.)')
    else:
      hit=(OK,'lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465','-','Utgående UTILTS med >999 transaktioner eller >1 MB stoppas i preflight (send-läge) och måste delas.')
  if hit=='BPISUF':
    hit=(FEL,'lib/ediel/rulebook/utiltsApplicationReference.ts:20-45; lib/ediel/utilts/parseUtilts.ts:12-20','prov p1 "E66 T-ref but S suffix"','Suffixet -T/-S prövas inte mot faktisk upplösning: kvartsserie med 23-DDQ-E66-S godtas positivt (L-Svk30 tillfälligt val: 42/A904 311).')
  if hit: put(p,hit); continue
  # role/area defaults
  if med in ('PRODAT','Z13','Z14','Z15','Z15C','Z18','Z04'):
    put(p,(EJ,'lib/ediel/prodat','-','PRODAT-rad (tillstånd/mätdata) i område F; prövas mot PRODAT-koden i PRODAT-områdena.')); continue
  if re.search(r'^(Nätföretaget|Nätägaren|nätföretaget)|Nätföretaget ska|nätföretaget ska|Vid all rapportering från nätföretaget',p['regel']) or med=='ALLM':
    put(p,(EJ,'-','-','Nätföretagets skyldighet (mätning/rapportering); ingen Gridex-kontroll att pröva i koden utöver mottagning av UTILTS.')); continue
  if med in ('S01','S04','S06','E30','E72') and not re.search(r'E66|S02|S03|E31|S05|S07|E73',p['regel']):
    put(p,(EJ,'lib/ediel/rulebook/utiltsMarketSemantics.ts:41-51','-',f'{med} skickas/tas inte emot i rollen DDQ/DGI (not_supplier_flow/manual_review).')); continue
  if med=='S07' and re.search(r'\b(Sänd|Bygg|Ange|Sätt|Rapportera)\b',p['regel']):
    put(p,(SAK,'lib/ediel/rulebook/utiltsMarketSemantics.ts:46; lib/ediel/utilts.ts:399-400','-','Ingen S07-byggare; S07 är manual_review och kan inte skickas av Gridex.')); continue
  if p['sakerhet']=='GRIDEX' and re.search(r'Flik: |Datarader|V3\d-ÖV|syntetiska utsnitt|tryckt räknare',T):
    put(p,(EJ,'-','-','Navigations-/exempelrad om matrisens egna flikar; ingen kodregel.')); continue
  hit2=None
  for pred,v in extra.X:
    try:
      if pred(p,T): hit2=v; break
    except Exception: pass
  if hit2: put(p,hit2); continue
  OUT[p['id']]=None
# PROV rows linked
for p in P:
  if p['sakerhet']=='PROV' and p['provar_regel'] and p['provar_regel']!='okopplad' and p['provar_regel'] in OUT and OUT[p['provar_regel']]:
    u,k,t,m=OUT[p['provar_regel']]; OUT[p['id']]=(u,k,t,f'Prov för {p["provar_regel"]}: {m}')
for p in P:
  if OUT.get(p['id']) is None: OUT[p['id']]=extra.default(p)
json.dump(OUT,open('out.json','w'),ensure_ascii=False)
c=collections.Counter((v[0] if v else 'UNCLASSIFIED') for v in OUT.values()); print(c, len(OUT))
un=[p for p in P if OUT.get(p['id']) is None]
print(collections.Counter(p['flik'] for p in un).most_common(60))
# ---- post-processing: field-based mapping for remaining EJ rows
def reptype(p):
  m=p['meddelande']
  if m in ('E66','E31','S02','S03','S05','S07','E73','E74','ERR'): return m
  fl=p['flik'].lower()
  if 'objekt' in fl: return 'E66'
  if 'aggregat' in fl: return 'E31'
  if 'avräkning' in fl: return 'S05'
  if 'prognos' in fl: return 'S02'
  if fl=='elementstruktur': return 'E66'
  return None
changed=0
for p in P:
  v=OUT[p['id']]
  if v[0]!=EJ or p['sakerhet'] in ('GRIDEX','PROV') or p['meddelande'] in ('ALLM','PRODAT','Z13','Z14','Z15','Z15C','Z18','Z04','S01','S04','S06','E30','E72','APERAK'): continue
  if p['flik'] in ('UTILTS U3 U5 bilaga 1','UTILTS U3 U5 fältceller','Godkännandefall','S02 prognoskombinationer') or 'Nätföretagets' in v[3]: continue
  st=None
  m=re.search(r'status (\w+)',p['regel'])
  if (p['flik'].startswith('Segmentfält') or p['flik']=='Elementstruktur') and m:
    st=m.group(1)
    if st=='N':
      OUT[p['id']]=(OK,'lib/ediel/core/unsmGrammar.generated.json; lib/ediel/utilts.ts:399-516; lib/ediel/ack.ts:675-755','prov p2','Element som inte används (N) byggs inte av Gridex-byggarna och avvisas inte vid mottagning (UNSM C).'); changed+=1; continue
  f=p['falt']
  mA=re.search(r'-AF-(A\d{3})',p['id'])
  if mA: f=mA.group(1)
  mE=re.search(r'-AF-ERR(\d{3})',p['id'])
  t=reptype(p)
  if mE: t='ERR'; f=mE.group(1)
  if not f or f=='X' or t is None: continue
  if f.startswith('A'): nv=V('APERAK',f,'R')
  else:
    if st is None:
      cm=CM.get((t,f)); st=cm[0][0] if cm else 'R'
    nv=V(t,f,st,'recv' if t in ('S07',) else 'both')
  if nv is None or nv[0]==EJ: continue
  OUT[p['id']]=(nv[0],nv[1],nv[2],f'Fältbaserad bedömning ({t}, fält {f}): '+nv[3]); changed+=1
print('postmapped',changed)
OVR={
 'UR-002':(OK,'lib/ediel/rulebook/guideRegistry.ts (resolveEdielGuideAcceptance); lib/ediel/utilts/fieldMatrixProjection.ts:73-90','prov p3 (2026-10-05 valde 25-A-3)','Under 2026-10-01–14 godtas närmast föregående guide (25-A-3) vid mottagning.'),
 'FC-08':(OK,'lib/ediel/rulebook/guideRegistry.ts; lib/ediel/utilts/fieldMatrixProjection.ts:73-90','prov p3','Föregående giltiga profil hanteras två veckor efter ikraftträdandet.'),
 'V47-REV-R02':(OK,'lib/ediel/core/versionRegistry.ts; lib/ediel/rulebook/guideRegistry.ts','prov p3','Utgående väljer utgåva efter sänddag; mottagning godtar föregående guide i 14 dagar.'),
 'UR-001':(OK,'lib/ediel/rulebook/utiltsRulebook.ts:283-317; lib/ediel/rulebook/guideRegistry.ts','prov p1b (2026-11-05 ger 25-A-5-kontroller)','Datumstyrt val ger 25-A-5 med E5SE5A från 2026-10-01. Notera inaktuell statisk ögonblicksbild CURRENT_UTILTS_GUIDE=25-A-3 (utiltsRulebook.ts:71-77) i profilerna.'),
 'V43-R5-OKTOBER':(OK,'lib/ediel/rulebook/utilts25A5.ts:5-15; lib/ediel/rulebook/utilts25A4.ts:108-122','prov p1b','25-A-5 (Document/3364) gäller från 2026-10-01 med egen källhash.'),
 'V47-REV-R01':(OK,'lib/ediel/rulebook/utilts25A5.ts:5-15; lib/ediel/rulebook/utilts25A4.ts:75-122','prov p1b','25-A-4-ändringarna och 25-A-5 aktiveras 2026-10-01 med samma E5SE5A.'),
 'V47-E-R-GROUP-EQUAL':(EJ,'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts:62','-','Beslut F-057 (L654Q > 50 MW per klassningsobjekt) gäller nätets klassning; Gridex tar bara emot L654Q i E31 och har ingen klassningslogik att jämföra.'),
 'BYGG-U-04':(EJ,'-','-','Byggregel för observationsvärden; Gridex bygger inga UTILTS med observationer (E73/ERR saknar SG8).'),
}
for k,v in OVR.items():
  if k in OUT: OUT[k]=v
json.dump(OUT,open('out.json','w'),ensure_ascii=False)
c=collections.Counter(v[0] for v in OUT.values()); print(c)
