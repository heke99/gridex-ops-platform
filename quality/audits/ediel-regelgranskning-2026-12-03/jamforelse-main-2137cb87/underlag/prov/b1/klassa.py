# Klassar varje id i område B1 (PRODAT-fältkatalogen) mot koden i WT.
# Körs: python3 -I b1/klassa.py <WT>   (från JMF)
import sys, os, json, collections, re
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import parse_code as pc
pc.WT=sys.argv[1]
from load import load
from model import Model, lineof
from inbound_eval import load_probe, evaluate
from outbound_eval import load_out, evaluate_out
JMF=os.path.dirname(HERE)
P=load(os.path.join(JMF,'omrade_B1.jsonl.gz'))
m=Model(); M=m.M
RI=load_probe(os.path.join(HERE,'inbound_probe.json'))
RO=load_out(os.path.join(HERE,'outbound_probe.json'))
EX={(r['variant'],r['op']):r for r in json.load(open(os.path.join(HERE,'extra_probe.json')))}
CODED={'202','204','206','313','217','220','222','242','254','306','310','322','323','324','506','513','259','311','312','213','262','227','233','316','237','318','249','210','211','216','302','321','326','327','508'}
BILAT={'Z04A':'Z04L','Z04-Z25':'Z04L','Z05-Z25':'Z05L'}
FM='lib/ediel/rulebook/fieldMatrix.ts'
REF={'P119':f'{FM}:649','FORB':f'{FM}:659','MISS':f'{FM}:729','VAL':f'{FM}:741',
     'HDR':'lib/ediel/prodat/prodatHeaderDateRejection.ts:35','VER':'lib/ediel/rulebook/versionSelector.ts:61','GUIDE':'lib/ediel/rulebook/guideRegistry.ts:129'}
TESTS={'-in':'__tests__/ediel-prodat-incoming-unused-fields.test.ts','hdr':'__tests__/ediel-assigned-prodat-header-rejection.test.ts',
       'date':'__tests__/ediel-prodat-date-fields.test.ts','party':'__tests__/ediel-prodat-party-consumers.test.ts','ref':'__tests__/ediel-prodat-reference-consumers.test.ts',
       'reg':'__tests__/ediel-prodat-register-preflight.test.ts','sub':'__tests__/ediel-prodat-subtypes.test.ts','z15':'__tests__/ediel-at-z15v-esco-profile.test.ts',
       'z14n':'__tests__/ediel-at-z14n-esco-profile.test.ts','z13':'__tests__/ediel-at-z13-esco-required-fields.test.ts','z06':'__tests__/ediel-at-z06f-supplier-component.test.ts'}
def test_for(p):
    f=p['_field']; c=p['_code']
    if p['_st_sub']=='-': return TESTS['-in']
    if f in ('202','203','204','205','206','311','312','313'): return TESTS['hdr']
    if c=='Z15': return TESTS['z15']
    if c=='Z14' and p['_sub']=='N': return TESTS['z14n']
    if c=='Z13': return TESTS['z13']
    if c=='Z06': return TESTS['z06']
    if f in ('210','211','212','216','249','302','321','326','327','508'): return TESTS['date']
    if f in ('213','214','218','258','259','314','209'): return TESTS['reg']
    if f=='223': return TESTS['sub']
    if f.startswith('2') and f in ('224','225','226','240','260','261','308','315','319','320','325'): return TESTS['ref']
    if f in ('207','208','227','228','229','231','232','233','234','235','236','237','250','251','252','253','262','316','317','318') or f.endswith('GROUP'): return TESTS['party']
    return TESTS['-in']
# --- Manuellt kontrollerade avvikelser (efter maskinell flagga, källcitat och kod lästa) ---
RECV=lambda p: p['riktning']=='tar emot'
def manual(p):
    f,c,s,st,v=p['_field'],p['_code'],p['_sub'],p['_st_sub'],p['variant']
    if f=='313' and RECV(p) and st=='R':
        return ('FEL',f"{REF['HDR']}; lib/ediel/prodat/prodat26AFieldMatrix.ts:44",'prob:inbound/'+v+'/313/del',
          'Saknad 313 ger ERC 41/313 och avvisat meddelande (prob). Raden (T §2.2 s.18, K-01): utelämnad 313 är inget fel, avvisa inte. Koden behandlar 313 som R utan undantag.')
    if f=='205' and RECV(p):
        return ('FEL','lib/ediel/prodat/prodatDateFields.ts:55; '+REF['HDR'],'prob:extra/205future',
          'Bilaga 4 s.122: meddelandedatum "ej framåt i tiden". Prob med DTM+137 år 2099 gav positiv APERAK; koden prövar bara kalender och format 203.')
    if f=='222' and RECV(p) and c in ('Z04','Z06','Z10','Z14') and st=='R':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:74; lib/ediel/rulebook/prodatZ14Policy.ts:17','prob:inbound/'+BILAT.get(v,v)+'/222/bad',
          'Kodlista D,W,M,Q,Y (Bilaga 4) kontrolleras inte vid mottagning: CAV med X gav positiv APERAK. Listan finns bara i Z14-policyn som inte körs inkommande.')
    if f=='217' and RECV(p) and c in ('Z02','Z04','Z10','Z14') and st=='R':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:68; lib/ediel/rulebook/prodatZ14Policy.ts:17','prob:inbound/'+BILAT.get(v,v)+'/217/bad',
          'Mätmetod Z99 gav positiv APERAK (prob); raden kräver ERC 42/217 vid otillåten kod (Bilaga 4 s.123). Ingen inkommande kodlistekontroll för 217 utanför Z06.')
    if f in ('217','254') and RECV(p) and c=='Z06' and st in ('R','O'):
        return ('FEL','lib/ediel/rulebook/prodatProductScope.ts:59','prob:inbound/'+v+'/'+f+'/bad',
          f'Otillåten kod i {f} avvisas med ERC 42 men A904=242 (prob), inte A904={f} som raden kräver (§3.3). Felet läggs på produktkoden i prodatProductScope.')
    if f in ('242','254') and RECV(p) and c=='Z04' and st=='R':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:'+str(M[f]['line'])+'; lib/ediel/rulebook/prodatProductScope.ts:59 (bara Z06)','prob:inbound/'+BILAT.get(v,v)+'/'+f+'/bad',
          f'Otillåten kod i {f} (XXXX/Z99) gav positiv APERAK i Z04 (prob). Kodlistan ({"L633Q–L917" if f=="242" else "Z31, Z32"}) kontrolleras bara i Z06/Z10-policyer.')
    if f=='220' and RECV(p) and st=='O':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:73','prob:extra/220bad',
          'Prioritet Q gav positiv APERAK (prob). Raden: närvarande otillåtet värde ger ERC 42/220, giltiga koder P, A (Bilaga 4). Koden saknar kodlista för 220.')
    if f=='259' and RECV(p) and st=='D':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:76','prob:inbound/'+v+'/259/bad' if c!='Z04' else 'prob:inbound/Z04L/259/add',
          'Räkneverkskod kontrolleras inte mot Svenska kraftnäts kodlista (Bilaga 4); otillåten kod ZZZZ gav positiv APERAK med mätarställningar i UTILTS satt (prob). Kodlistan saknas i koden.')
    if f=='513' and RECV(p) and c=='Z14' and st=='R':
        return ('FEL','lib/ediel/rulebook/prodatZ14Policy.ts:18','prob:inbound/'+v+'/513/bad',
          'E99 i 513 gav positiv APERAK (prob). Listan E17–E19 finns bara i Z14-policyn som körs vid sändning, inte vid mottagning.')
    if f=='311' and RECV(p):
        return ('FEL','lib/ediel/prodat/prodatAckMessageFunction.ts:37; lib/ediel/prodat/prodatRegisterReadings.ts:64','prob:inbound/'+v+'/311/bad; '+TESTS['hdr'],
          'Saknad 311 ger negativ APERAK 41/311 via tilldelad huvudfelsväg (test). Otillåtet värde (99-XXX-PRODAT) ger manual_review i stället för ERC 42/311 eller rättad UNB (prob).')
    if f=='312' and RECV(p):
        return ('FEL','lib/ediel/rulebook/versionSelector.ts:61; lib/ediel/prodat/prodatGasApplicability.ts:100','prob:inbound/'+v+'/312/del+bad',
          'Saknad 312 ger 41/312 (prob), men otillåten version E2SE9Z ger manual_review i stället för ERC 42/312 som raden kräver (§3.3 s.93–96).')
    if c=='Z06' and s=='E' and f in ('227','228','316','END_USER_GROUP') and st=='R':
        return ('FEL','lib/ediel/prodat/prodatSubtypeRequirement.ts:31; lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:304','prob:inbound/Z06E/'+f+'/del',
          'Z06E kräver elanvändare (R, P §2.2 s.23). Utelämnat fält/NAD+UD gav positiv APERAK (prob): slutanvändarfälten undantas från inkommande subtypskontroll och fältmatrisen tillämpar bara förbud.')
    if c in ('Z06','Z09') and s=='E' and f in ('231','232'):
        if RECV(p):
            return ('FEL','lib/ediel/prodat/prodatSubtypeRequirement.ts:'+('33' if f=='231' else '34'),'prob:inbound/Z06E/'+f+'/del',
              'Raden: D i Z06E (P §2.2 s.23, Bilaga 1/3). Koden anger E=R i tabellen men tillämpar varken R eller villkoret inkommande; saknat fält med adress angiven gav positiv APERAK (prob).')
        return ('FEL','lib/ediel/prodat/prodatSubtypeRequirement.ts:'+('38' if f=='231' else '39'),'prob:outbound/Z09E/'+f+'/del',
          'Raden: D i Z09E (skickas när adressen finns). Koden gör fältet R för E (källtabell s.22) och spärrar sändning utan fältet (FIELD_MATRIX_REQUIRED_FIELD_MISSING i prob).')
    if c=='Z14' and s=='VH' and f=='321':
        return ('FEL','lib/ediel/prodat/receivedZ14ReportingContext.ts:148','prob:inbound/Z14VH/321/del',
          'Raden: R i Z14VH, saknat ger ERC 41/321. Koden kräver 321 bara när en skyddad originalkontext med avgränsad period läses; utan den accepterades saknat 321 (prob).')
    if f=='260' and RECV(p) and st=='R':
        return ('FEL','lib/ediel/prodat/prodat26AFieldMatrix.ts:88; lib/ediel/rulebook/prodatZ14Policy.ts:129 (bara sändning Z14)','prob:extra/260bad; prob:inbound/'+BILAT.get(v,v)+'/260/del',
          'Saknat 260 ger 41/260 (OK). Nätområdes-id NETWORK (inte treställigt, ej känt) gav positiv APERAK (prob); raden kräver 42/260 vid otillåtet värde. Formatkontroll finns bara vid sändning av Z14.')
    if f=='217' and not RECV(p) and c in ('Z03','Z09') and st=='R':
        return ('FEL','lib/ediel/prodat/builders/profileRenderer.ts:140','prob:outbound/'+v+'/217/bad',
          'Mätmetod tas som fri token från portaldata och sändningsvalideringen spärrar inte Z99 (prob). Raden kräver värde ur '+p['kolumner']['Tillåtna kodvärden'][:20]+'.')
    if f=='222' and c=='Z13' and not RECV(p):
        return ('FEL','lib/ediel/services/evidenceReview.ts:9; lib/ediel/prodat/builders/profileRenderer.ts:249','prob:outbound/'+v+'/222/bad',
          'Rapporteringsfrekvens lagras som fri sträng (z.string().max(35)) och sändningsvalideringen spärrar inte X (prob). Raden: D, W, M, Q, Y.')
    if f=='506' and c=='Z13' and not RECV(p):
        return ('FEL','lib/ediel/intent/renderers/servicePermission.ts:62; lib/ediel/prodat/builders/profileRenderer.ts:257','prob:outbound/'+v+'/506/bad',
          'Energiprodukt tas som fri text (object.product) och sändningsvalideringen spärrar inte 999 (prob). Raden: 8716867000030.')
    if c=='Z06' and f=='210' and st=='D':
        return ('EJ PRÖVAD','lib/ediel/prodat/prodatDependentConditionEngine.ts:197','prob:inbound/'+v+'/210/bad',
          'D-villkoret (Handboken) modelleras som explicit faktum; felaktigt datum accepterades i prob men det går inte att avgöra om villkoret gällde (T-09 vid ej uppfyllt villkor).')
    return None
def dline(c,f):
    return lineof('lib/ediel/prodat/prodatDependentConditionEngine.ts',"{ fieldNumber: '"+f+"', messageCodes")
def classify26(p):
    f,c,s,st,v=p['_field'],p['_code'],p['_sub'],p['_st_sub'],p['variant']
    man=manual(p)
    if man: return man
    eff,refs=m.eff(c,s,f)
    kod='; '.join(refs)
    notes=[]
    # statusjämförelse
    if eff!=st:
        # manuellt kontrollerade statusskillnader som är likvärdiga i effekt
        if f in ('235','236') and st=='D' and eff=='O':
            if RECV(p): return ('OK',kod+'; '+REF['MISS'],'prob:inbound/'+BILAT.get(v,v)+'/235/del',
                'Raden D (skicka där möjligt), mottagning: saknat 235/236 avvisas aldrig. Koden har O; utelämnat fält gav positiv APERAK (prob). Likvärdigt vid mottagning.')
            return ('OK','lib/ediel/prodat/render/segments.ts:93-111; '+kod,TESTS['party'],
                'Raden: när NAD+IT finns skickas postnr/postort där möjligt. Renderaren skriver 3251 och 3164 i NAD+IT när värdena finns (segments.ts:102-110). O i tabellen räcker.')
        if c=='Z05' and f=='240':
            return ('OK',kod,'prob:inbound/'+BILAT.get(v,v)+'/240/add',
                'Raden: används inte i el, ingen negativ APERAK. Koden har O för Z05 (inte i gaslistan, prodatGasApplicability.ts:61), men medskickat RFF+Z06 gav positiv APERAK (prob). Utfallet stämmer; tabellen avviker.')
        if c=='Z06' and f=='249' and s in ('F','G'):
            return ('OK',kod+'; '+REF['MISS'],'prob:inbound/'+v+'/249/add',
                'HÄRLEDD: används inte i F/G; formatet bör ändå kontrolleras. Koden O: medskickat giltigt datum accepteras, ogiltigt ger 42 (Z04L-prob). Likvärdigt vid mottagning.')
        if c=='Z06' and f=='259' and s in ('E','G'):
            return ('OK',kod,'prob:inbound/'+v+'/259/del',
                'Raden D med frivillig förekomst om mätarställningar skickas; register 2+ om register 1 hade koden. Koden: O för register 1, R för 2+ när första hade den (resolveProdatRegisterRequirement). Kodlistan: se Z06F/Z04-raderna.')
        return ('EJ PRÖVAD',kod,'',f'Statusavvikelse matris {st} mot kod {eff} som inte kunde avgöras manuellt.')
    # körprob
    if RECV(p):
        pv=BILAT.get(v,v)
        res=evaluate(RI,pv,f,st,f in CODED)
        if f in ('202','223','314'):
            ex=EX.get(('Z04L',f+'del'))
            res=[('rt','OK' if ex and f'41/{f}' in ex['errs'] else 'AVV','extra-prob del/bad gav 41/42')]
        if f=='209' and st=='R':
            res=[r for r in res if r[0]!='rt']+[('rt','OK','extra-prob 209blank gav 41/209')]
        if f=='301': res=[('rt','OK','extra-prob 301add gav positiv APERAK')]
        if f in ('303','258') or (f=='209' and st=='-'):
            res=[('rt','OK','statisk: '+('fältet - och ignoreras inkommande (P119)' if st=='-' else 'O, inte krav'))]
        if f=='506' and c=='Z04': res=[('rt','OK','statisk: 506 - i Z04, delad CCI+Z14 med 242')]
        tst='prob:inbound/'+pv+'/'+f
    else:
        res=evaluate_out(RO,v,f,st,f in CODED)
        if f in ('202','223','314','301') or (f=='209' and st=='-') or f in ('258','303'):
            res=[('ob','OK','statisk: byggaren '+('utelämnar' if st=='-' else 'skriver alltid' if st=='R' else 'får utelämna')+' fältet')]
        if f=='242' and c=='Z13': res=[('ob','OK','statisk: 242 - i Z13; misplacedProdatEnergyProducts spärrar 242 i Z13/Z14')]
        if f=='321' and c=='Z13' and s=='VH': res=[('ob','OK','statisk: render/validate.ts:80 kräver 321 i Z13VH')]; kod+='; lib/ediel/prodat/render/validate.ts:80'
        if f=='312': res=[r for r in res if r[0]!='obv']+[('obv','OK','byggaren sätter alltid E2SE6A (buildProdat.ts:194)')]
        if f=='217' and c=='Z13': res=[r for r in res if r[0]!='obv']+[('obv','OK','tjänstevägen tillåter bara Z03/Z04 (evidenceReview.ts:9)')]
        if f=='513' and c=='Z13': res=[r for r in res if r[0]!='obv']+[('obv','OK','servicePermission.ts:68 sätter alltid E19')]
        if f=='324' and c=='Z18': res=[r for r in res if r[0]!='obv']+[('obv','OK','tjänstevägen tillåter B77, B78, B79, E37 (evidenceReview.ts:9); B80 används inte av Gridex')]
        tst='prob:outbound/'+v+'/'+f
    avv=[r for r in res if r[1]=='AVV']; ej=[r for r in res if r[1]=='EJ']
    if avv:
        return ('EJ PRÖVAD',kod,tst,'Maskinell avvikelse utan manuell dom: '+'; '.join(r[2] for r in avv)[:250])
    # extra referenser per kategori
    if st=='-': kod+='; '+(REF['P119'] if RECV(p) else REF['FORB'])
    elif st=='R': kod+='; '+REF['MISS']
    elif st=='D': kod+='; '+dline(c,f)
    txt='; '.join(r[2] for r in res if r[1]=='OK')
    base={'R':'R i '+v+' (kodtabell R)','O':'O i '+v,'D':'D i '+v+' (villkorsmotor)','-':'- i '+v+' (kod förbjuder vid sändning/ignorerar vid mottagning)'}[st]
    if ej and not txt: txt='statisk jämförelse (ingen prob): '+ej[0][2]
    bil=' Bilateral undertyp: prob på '+BILAT[v]+' (samma kodväg; baslinjen hålls som manual_review utan verifierad bilateral förmåga).' if (RECV(p) and v in BILAT) else ''
    return ('OK',kod,(tst+'; '+test_for(p)) if res else test_for(p),(base+'. Väg/format/kodlista stämmer med fältets tabellrad.'+bil+' '+txt)[:300])
def classify27(p):
    q=IDX26.get((p['variant'],p['_field']))
    if q is None:
        why=f"Undertypen {p['_sub']} (S19) finns inte i prodatSubtypeRegistry.ts och ingen 27.A-profil finns."
    else:
        why='Regeln har samma status som 26.A-raden; koden stödjer bara 26.A och byter inte version datumstyrt.'
    return ('SAKNAS I KODEN',f"{REF['GUIDE']}; {REF['VER']}; lib/ediel/prodat/prodat26AFieldMatrix.ts:38; lib/ediel/rulebook/prodatSubtypeRegistry.ts:51",'',
        ('Giltig från 2027-04-01 (27.A, E2SE7A). PRODAT-guiden 26-A har effectiveTo null, versionsväljaren ger alltid E2SE6A och ingen 27.A-matris finns. '+why)[:300])
IDX26={(p['variant'],p['_field']):p for p in P if p['_v']=='26'}
rows=[]
for p in P:
    ut=classify26(p) if p['_v']=='26' else classify27(p)
    rows.append((p['id'],p['sakerhet'])+ut)
ids=[r[0] for r in rows]; assert len(ids)==len(set(ids))==len(P)
def clean(x): return re.sub(r'[\t\r\n]+',' ',str(x)).strip()
with open(os.path.join(JMF,'ut_B1.tsv'),'w',encoding='utf-8') as fh:
    fh.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
    for r in rows:
        utfall=r[2]
        if utfall=='FEL': utfall=f"FEL ({r[1]})"
        fh.write('\t'.join(clean(x) for x in (r[0],r[1],utfall,r[3],r[4],r[5]))+'\n')
c=collections.Counter(r[2] for r in rows); print(c, sum(c.values()))
json.dump(rows,open(os.path.join(HERE,'rows.json'),'w'),ensure_ascii=False)
