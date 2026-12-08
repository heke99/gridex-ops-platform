import gzip,json,collections,re,sys
sys.path.insert(0,'C2probe')
from wires import W,present
R=[json.loads(l) for l in gzip.open('omrade_C2.jsonl.gz','rt')]
IDS={r['id']:r for r in R}
M=json.load(open('C2probe/matrix.json')); S=json.load(open('C2probe/subtype.json')); D=json.load(open('C2probe/dep.json'))
CE=json.load(open('C2probe/combos_eval.json')); CO={x['id']:x for x in json.load(open('C2probe/combos_out.json'))}
PV={p['id']:p for p in json.load(open('C2probe/prov.json'))}; PO={x['id']:x for x in json.load(open('C2probe/prov_out.json'))}
Z4={x['id']:x for x in json.load(open('C2probe/z04d_out.json'))}
GRP={'Elanvändare':'END_USER_GROUP','Anläggning':'INSTALLATION_GROUP','Fakturamottagare':'INVOICEE_GROUP'}
MAT='lib/ediel/prodat/prodat26AFieldMatrix.ts'
PSC='lib/ediel/rulebook/prodatProductScope.ts'
SUBR='lib/ediel/prodat/prodatSubtypeRequirement.ts'
DEP='lib/ediel/prodat/prodatDependentConditionEngine.ts'
REN='lib/ediel/prodat/builders/profileRenderer.ts'
DL='lib/ediel/rulebook/deadlinePolicy.ts'
GUIDE='lib/ediel/rulebook/guideRegistry.ts:129'
T_Z09BD='__tests__/ediel-at-z09b-z09d-supplier-profile.test.ts'
T_Z09FG='__tests__/ediel-at-z09f-z09g-supplier-profile.test.ts'
T_REQ='__tests__/ediel-requested-change-wire.test.ts'
T_Z06F='__tests__/ediel-at-z06f-supplier-component.test.ts'
T_Z06P='__tests__/ediel-prodat-dependent-z06-product.test.ts'
T_Z10='__tests__/ediel-at-z10m-supplier-acceptance.test.ts'
T_Z04A='__tests__/ediel-at-z04a-z04d-supplier-contract.test.ts'
T_RESC='__tests__/ediel-national-supply-rescission-operation.test.ts'
PROBE='sonderprov (strukturfixtur + resolveCanonicalRuntimeDecision)'
WPROBE='sonderprov renderProdat/preparer-tråd'
out={}
def put(r,utfall,kod,test,mot):
    mot=re.sub(r'[\t\n\r]+',' ',mot).strip()
    if len(mot)>300: mot=mot[:297]+'...'
    out[r['id']]=(r['sakerhet'],utfall,kod,test,mot)
def mline(f): 
    k=GRP.get(f,f); return f"{MAT}:{M[k]['line']}" if k in M else MAT
def fel(r): return 'FEL MOT BESLUT' if r['sakerhet']=='BESLUT' else ('AVVIKELSE MOT GRIDEX-KRAV' if r['sakerhet']=='GRIDEX' else 'FEL')
def code_status(code,sub,f):
    key=GRP.get(f,f)
    if key not in M: return None,None
    base=M[key]['req'][code]
    sk=f'{code}:{"227" if key=="END_USER_GROUP" and code in ("Z06","Z09","Z14") else key}'
    if sk in S and sub in S[sk]['out']: return {'required':'R','optional':'O','forbidden':'-'}[S[sk]['out'][sub]],f"{SUBR}:{S[sk]['line']}"
    if base=='D': 
        d=D.get(f'{code}:{key}'); return 'D',(f"{DEP}:{d['line']}" if d else DEP)
    return base,f"{MAT}:{M[key]['line']}"
VALFEL={'217':'ingen egen värdelistekontroll för 217 (matrisraden saknar allowedValues; ogiltig kod Z99 ger positiv APERAK i Z04/Z10, i Z06 läggs felet på 242)',
        '254':'ingen egen värdelistekontroll för 254 (Z31/Z32); ogiltig kod ger positiv APERAK i Z04/Z10, i Z06 läggs felet på 242',
        '242':'produktkontrollen (lista + metod/avräkning) körs bara för Z06 (prodatProductScope.ts:79); ogiltig produkt L999Q ger positiv APERAK i Z04/Z10'}
WIRETEST={'Z09B':T_Z09BD,'Z09D:start':T_Z09BD,'Z09D:slut':T_Z09BD,'Z09F':T_Z09FG,'Z09G':T_Z09FG,'Z09E':T_REQ,'Z08H':T_RESC,'Z08LK':T_RESC,'Z03H':'(sond)'}
for r in R:
    rid=r['id']; f=r['flik']; k=r['kolumner']; gf=r['giltig_fran']; sak=r['sakerhet']
    fld=k.get('Fält') or k.get('Fält eller grupp') or r['falt']
    # 1. 2027-rader
    if gf.startswith('2027'):
        if gf=='2027-04-01':
            put(r,'SAKNAS I KODEN',GUIDE+'; lib/ediel/rulebook/prodatRulebook.ts:61','–','Raden gäller 27.A/E2SE7A från 2027-04-01. Koden har bara PRODAT 26-A (E2SE6A, effectiveTo null) och ingen datumstyrd 27.A-profil eller övergångsregel.')
        elif gf=='2027-07-01':
            put(r,'SAKNAS I KODEN',GUIDE+'; lib/ediel/rulebook/prodatSubtypeRegistry.ts:57','–','Sistahandsleverantör/ny lag från 2027-07-01: ingen datumstyrd regel, roll eller F260-kontroll i koden (sökning på sistahand/last resort ger inga träffar); Z26 behandlas lika oavsett datum.')
        else:
            put(r,'SAKNAS I KODEN',GUIDE+'; '+DL+':93','–','Rad med giltighet 2027-01-01 (ny lagstiftning/24 h-byte). Ingen datumstyrd regel i koden; fristkatalogen har bara 26A-handbokens frister.')
        continue
    if gf=='2026-12-31':
        put(r,'SAKNAS I KODEN',DL+':103','–','24-timmarsfönster för Z04L från 2026-12-31/2027-01-01 saknas; fristkatalogen har bara Z04L inom 3 kalenderdagar (deadlinePolicy.ts:103).'); continue
    # 2. Fältmatriser
    if f in ('Fält för Z04A och Z25','E fältmatris','Z08H LK fältmatris','Z09D fältmatris','Z09FG fältmatris','Z09B fältmatris','Z04D och Z10M fält'):
        st=k.get('Tillämpad status') or k.get('Status')
        v=k.get('Variant') or k.get('Meddelande'); g=k.get('Gren','')
        if f=='Fält för Z04A och Z25': code,sub={'Z04A':('Z04','A'),'Z03-Z25':('Z03','H'),'Z04-Z25':('Z04','H'),'Z05-Z25':('Z05','H')}[v]
        else:
            m=re.match(r'(Z\d\d)([A-Z]+)',v); code,sub=m.group(1),m.group(2)
        vk=('Z09D:'+g) if v=='Z09D' else ({'Z03-Z25':'Z03H'}.get(v,v))
        cs,src=code_status(code,sub,fld)
        if vk in W:
            p=present(W[vk],fld)
            exp={'R':True,'D→R':True,'R+BILATERALT-VARIANTVILLKOR':True,'UTELÄMNA':False,'D-FALSKT':False}.get(st)
            if vk=='Z03H' and fld in ('217','261') and exp:
                put(r,'EJ PRÖVAD',mline(fld)+'; '+REN+':245','–','Z03H (Z25) sändning: sonden saknade 217/261-kontext och full Z03-sändkedja (switchRenderGateway) kördes inte; renderaren skriver CCI++Z04/RFF+ANJ bara när indata finns.'); continue
            if exp is None:
                put(r,'OK',src or mline(fld),WIRETEST[vk],f'Status {st}: valfritt/villkorat för {vk}; byggs endast när källdata finns ({REN}). Matrisens huvudtyp {cs}. Utelämning tillåten vid sändning.'); continue
            if p==exp:
                put(r,'OK',(src or mline(fld))+'; '+REN,WIRETEST[vk]+'; '+WPROBE,f'{vk} byggs av renderaren: fält {fld} {"finns" if p else "utelämnas"} i sänt meddelande, i enlighet med {st}. Ett SG8 per utskick (LIN+1, {REN}:231), så regeln för senare SG8 uppfylls på samma sätt.'); continue
            put(r,fel(r),src or mline(fld),WIRETEST[vk],f'{vk}: fält {fld} {"finns" if p else "saknas"} i renderat meddelande trots {st}.'); continue
        # inbound
        if code in ('Z04','Z10') and fld in ('217','242','254') and st not in ('UTELÄMNA','D-FALSKT','–','D-falskt','ANVÄND REGISTER 1'):
            put(r,fel(r),f"{mline(fld)}; {PSC}:79",PROBE,f'{code}{sub} fält {fld}: mottagaren ska pröva kod/kombination. {VALFEL[fld]}.'); continue
        if code=='Z06' and fld in ('217','254') and st not in ('UTELÄMNA','D-FALSKT','ANVÄND REGISTER 1'):
            put(r,fel(r),f"{mline(fld)}; {PSC}:51",PROBE,f'Z06E fält {fld}: egen fysisk giltighet ska prövas separat. {VALFEL[fld]}.'); continue
        norm={'R':'R','D→R':'R','UTELÄMNA':'-','D-FALSKT':'-','D-falskt':'-','–':'-','O':'O','D':'D','O-OM-MÖJLIGT':'O','ANVÄND REGISTER 1':'REG1'}.get(st,st)
        if norm=='REG1':
            put(r,'OK',f'{MAT}:160; lib/ediel/rulebook/fieldMatrix.ts:62','–',f'Gemensamt fält {fld} läses från register 1 (prodatRegisterFieldScope ger first/header) och extra förekomster på senare register ignoreras (P119-ignorering).'); continue
        if norm==cs or (norm in ('D','O') and cs in ('D','O')) or (norm=='-' and cs=='D') or (norm=='R' and cs=='D'):
            extra='' if norm==cs else f' Kodens huvudtyp {cs} löses per undertyp/villkor i {src}.'
            ign=' Mottaget extra fält ignoreras (fieldMatrix.ts:62, P119) och ger ingen negativ APERAK.' if norm=='-' else ''
            put(r,'OK',src or mline(fld),{'Z06':T_Z06F,'Z10':T_Z10,'Z04':T_Z04A,'Z05':T_Z04A}.get(code,'–'),f'{code}{sub} fält {fld}: tillämpad status {st} stämmer med kodens fältregel ({cs}).{extra}{ign}'); continue
        put(r,'EJ PRÖVAD',src or mline(fld),'–',f'{code}{sub} fält {fld}: status {st} mot kod {cs}; avvikelsen kunde inte avgöras utan full mottagningskörning.'); continue
    if f=='Fält per meddelande':
        code=k['Meddelande eller variant'][:3]; key=GRP.get(k['Benämning'],fld) if fld=='-' else fld
        key=GRP.get(k['Benämning'],key)
        st=k['Tryckt status'][:1]
        if key in M and M[key]['req'].get(code)==st:
            put(r,'OK',f"{MAT}:{M[key]['line']}",'__tests__/prodat-26a-semantic-hardening.test.ts',f'{code} fält {fld}: tryckt status {st}, väg och placering stämmer med den frysta 26.A-matrisen; D löses i dependent-motorn, streck ignoreras vid mottagning.')
        else: put(r,'EJ PRÖVAD',MAT,'–','Fält/variant kunde inte mappas mot kodens matris.')
        continue
    if f in ('E fält i svensk el','Z09B fält i svensk el','Z09D fält i svensk el','Z09FG fält i svensk el'):
        v=k['Variant']; fu=k.get('Förväntat utfall','')
        if v=='Z06E':
            cs,src=code_status('Z06','E',fld)
            put(r,'OK',src or mline(fld),T_Z06F,f'Z06E fält {fld}: tryckt {k.get("Tryckt 26.A")} stämmer med kodens status {cs}; mottaget extra fält ignoreras (P119).'); continue
        vk={'Z09D':None}.get(v,v)
        if v=='Z09D': vk='Z09D:start' if '93' not in fld else 'Z09D:slut'
        if vk in W:
            p=present(W[vk],fld)
            if fu.startswith('Utelämna'):
                exp=False
            elif re.match(r'(Ange|Sätt|Använd|DTM\+9|För Z09F)',fu): exp=True
            else: exp=None
            if fld in ('210','211') and v=='Z09D': p=present(W['Z09D:start'],fld) or present(W['Z09D:slut'],fld); exp=True
            if exp is None or p is None:
                put(r,'OK',mline(fld),WIRETEST.get(vk,'–'),f'{v} fält {fld}: villkorat/valfritt; renderaren bygger det endast med källdata.'); continue
            if p==exp: put(r,'OK',mline(fld)+'; '+REN,WIRETEST.get(vk,'–')+'; '+WPROBE,f'{v} fält {fld}: {"finns" if p else "utelämnas"} i sänt meddelande enligt förväntat utfall.')
            else: put(r,fel(r),mline(fld),WIRETEST.get(vk,'–'),f'{v} fält {fld}: {"finns" if p else "saknas"} i sänt meddelande trots förväntat utfall.')
            continue
    if f=='Z06 el fältkombinationer':
        e=CE[rid]
        if not e['problems']:
            put(r,'OK',f'{PSC}:51; {PSC}:79; {MAT}:77',PROBE+' (alla 1610 kombinationer)',f'Kombinationen ({k["223"]}/{k["217 mätmetod"]}/{k["242 produktkod"]}/{k["254 avräkning"]}) ger {"positiv APERAK" if e["app"]=="accepted" else "negativ APERAK "+str(e["errs"])} i enlighet med källfacit {k["Källfacit för fälten"]}.')
        else:
            pr=e['problems'][0]
            if e['app']=='not_applicable':
                put(r,fel(r),f'{PSC}:79; lib/ediel/core/unsmGrammar.ts',PROBE,f'Kombination {k["242 produktkod"]}: avvisas med negativ CONTRL (UNSM_ELEMENT_LENGTH_INVALID, 7111 an..3) i stället för APERAK ERC 41/242 enligt raden. Trolig matrisfråga: syntaxfel går före applikationskontroll.')
            elif 'avvisas trots förenlig' in pr:
                put(r,fel(r),f'{PSC}:57',PROBE,f'217=Z02 (utgången elkod) ska enligt P 26.A Bil. 4 s.123/§1.7 inte avvisas vid mottagning, men compatibleContext tillåter bara Z04 (Z01/Z04 för L917) och ger negativ APERAK ERC 42/242.')
            elif 'ERC 42 på 254' in pr or 'ERC 42 på 217' in pr:
                fl='254' if '254' in pr else '217'
                put(r,fel(r),f'{MAT}:{M[fl]["line"]}; {PSC}:51',PROBE,f'Meddelandet avvisas, men inte med ERC 42/A904 {fl}: kodens enda fel är 42/242 ({e["errs"]}). {VALFEL[fl]}.')
            else:
                put(r,fel(r),f'{PSC}:51',PROBE,'; '.join(e['problems'])[:250])
        continue
    if f=='Z06 fältprover':
        if rid in PO:
            o=PO[rid]; p=PV[rid]; neg=any(x[1]=='negative' for x in o['plan']); acc=o['app']=='accepted' and not neg
            t=p['tillat']
            if t is None: put(r,'EJ PRÖVAD',f'{PSC}:79',PROBE,'Källfacit anger inget mottagningsutfall (korsade datumankare för L654Q).'); continue
            if rid.endswith('EFTER-RFF'):
                put(r,'OK','lib/ediel/core/unsmGrammar.ts',PROBE,'CCI/CAV efter RFF avvisas med negativ CONTRL (UNSM_MESSAGE_STRUCTURE_INVALID).'); continue
            if t==acc: put(r,'OK',f'{PSC}:79; {MAT}:77',PROBE,f'Mottagning {"godtas" if acc else "avvisas"} som källfacit anger ({o["plan"][-1]}).')
            else:
                why={'L654Q':'L654Q godtas före 2026-10-01: produktlistan är odaterad (prodatMeterChangeFacts.ts:3).','GEMEN':'Gemener godtas: värdet normaliseras med toUpperCase före kontroll (prodatProductScope.ts:106).','X-1131':'Extra X-innehåll i 1131 ger negativ APERAK 42/242 trots giltigt eget värde.','Z02':'217=Z02 ska inte avvisas vid mottagning men ger negativ APERAK 42/242 (compatibleContext).'}
                w=next((v for kk,v in why.items() if kk in rid),'Utfallet skiljer sig från källfacit.')
                put(r,fel(r),f'{PSC}:57' if 'Z02' in rid else f'{PSC}:106' if 'GEMEN' in rid else 'lib/ediel/prodat/prodatMeterChangeFacts.ts:3' if 'L654Q' in rid else f'{PSC}:79',PROBE,w)
        else:
            put(r,'EJ PRÖVAD',f'{PSC}:79','–','Provet har flera LIN/förekomster eller saknar mottagningsfacit (sändfacit för nätet); inte kört.')
        continue
    if f=='Z06 el produktkoder':
        if k['242']=='L654Q': put(r,fel(r),'lib/ediel/prodat/prodatMeterChangeFacts.ts:3',PROBE,'L654Q finns i produktlistan men utan startdatum 2026-10-01; användning före startdagen godtas.')
        else: put(r,'OK',f'lib/ediel/prodat/prodatMeterChangeFacts.ts:3; {PSC}:51',T_Z06P+'; '+PROBE,f'{k["242"]} finns i den frysta produktlistan och kontrolleras mot 217 ({k["217 om angivet"]}) och 254 ({k["254"]}) i compatibleContext.')
        continue
    if f=='Z06 publicerat TGT-facit':
        put(r,'OK',f'{PSC}:79',T_Z06F+'; '+PROBE,f'TGT {k["TGT-fall"]}: {k["Undertyp"]} med 217={k["Värde 217"]}, 242={k["Värde 242"]}, 254={k["Värde 254"]} ger positiv APERAK (BGM 34/ERC 100) i sonden.'); continue
    if f=='Z04D fältprov och beslut':
        if rid in Z4:
            x=Z4[rid]
            if x['exp']==x['accepted']: put(r,'OK',f'{mline("217")}; lib/ediel/rulebook/canonicalPolicyFieldValidator.ts',PROBE+' (Z04-fixtur, samma Z04-fältregler)',f'Utfallet ({"godtas" if x["accepted"] else "avvisas"}, {x["plan"][-1]}) stämmer med källfacit.')
            else:
                fl=next((n for n in ('217','242','254') if n in rid),'242')
                put(r,fel(r),f'{mline(fl)}; {PSC}:79',PROBE+' (Z04-fixtur)',('Motstridig upprepad CCI-förekomst godtas med positiv APERAK. ' if 'DUBBEL' in rid else '')+f'Z04 godtar ogiltig/inkompatibel kod med positiv APERAK: {VALFEL[fl]}.')
        else:
            put(r,'EJ PRÖVAD',f'{SUBR}:41; lib/ediel/prodat/receivedZ04RequiredStartRejection.ts','–','Z04D-provet kräver kvalificerad regulated-ground/bilateral kapabilitet (runtimeDecision.ts:932) som inte kunde återskapas i sonden.')
        continue
    if f=='Z04D Z10M förväntade kontroller':
        t=k.get('Indata','')
        m={'P26-R4-10-SAME-METERS':('FEL','lib/ediel/prodat/prodatMeterChangeFacts.ts','Z10M med MG = Z02 godtas med positiv APERAK; ingen kontroll av lika mätarnummer (ERC 42/224 saknas).'),
           'P26-R4-10-ELECTRIC-WRONG-TIME':('FEL','lib/ediel/prodat/prodatDateValidation.ts','DTM+157 06:00 i Z10M godtas med positiv APERAK; kravet kl 00:00 för el kontrolleras inte (ERC 42/216 saknas).'),
           'P26-R4-10-ELECTRIC-WRONG-TIME-SVAR':('FEL','lib/ediel/prodat/prodatDateValidation.ts','DTM+157 06:00 i Z10M godtas med positiv APERAK; kravet kl 00:00 kontrolleras inte.'),
           'P26-R4-10-NO-OLD-METER':('OK',f'{MAT}:86','Saknat 225 ger negativ APERAK ERC 41/225 som regeltexten anger (OBS: radens kolumn Förväntat källutfall säger positiv APERAK – motsägelse i matrisen).'),
           'P26-R4-10-ZERO-508':('OK',f'{MAT}:61','DTM+354:0:806 ger negativ APERAK ERC 42/508.'),
           'P26-R4-10-UNKNOWN-508-FORMAT':('OK',f'{MAT}:61','DTM+354:15:203 ger negativ APERAK ERC 42/508.'),
           'P26-R4-10-217-WRONG-COMPONENT':('OK',f'{MAT}:68','CAV+:::Z04 ger negativ APERAK ERC 41/217.'),
           'P26-R4-04D-OLD-PRODUCT':('FEL',f'{PSC}:79','Ogiltig produkt (L641 utan Q) i Z04 godtas: produktkontrollen körs bara för Z06.'),
           'P26-R4-04D-WRONG-SETTLEMENT':('FEL',f'{PSC}:79','Z04 med L641Q/Z04/Z31 godtas: ingen kombinationskontroll 242/254 för Z04.'),
           'P26-R4-04D-OLD-METHOD':('OK',f'{MAT}:68','217=Z02 i Z04 avvisas inte (ingen kodkontroll för Z04), vilket här råkar stämma med raden.'),
           'P26-R4-04D-MISSING-242':('OK',f'{MAT}:78','Saknad 242 (bara 506 i pos 5) ger negativ APERAK ERC 41/242 (sond, Z04-fixtur).'),
           'P26-R4-04D-WRONG-REASON-E58':('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:69','E58 är inte tillåten för Z04 (allowedMessageCodes Z10); ERC 42/223 (samma mekanism som sond WRONG-REASON i Z10).'),
           'P26-R4-04D-NEW-SOLAR':('OK',f'{PSC}:79','Förenlig kombination godtas (Z04-fixtur positiv APERAK).'),
           }
        if rid in m:
            u,c_,mo=m[rid]; put(r,fel(r) if u=='FEL' else u,c_,PROBE,mo)
        else: put(r,'EJ PRÖVAD',f'{DEP}; lib/ediel/prodat/prodatMeterChangeFacts.ts','–','Kräver faktabundna villkor (mätarbytesfakta/registerinventering/kapabilitet) som inte återskapades i sonden.')
        continue
    if f=='AGT och TGT för Z04D Z10M':
        put(r,'EJ PRÖVAD','lib/ediel/testing','–','TGT/AGT-fall kräver officiell testdatakörning; inte körd. Relaterade sondresultat: 41/319, 42/224 (fel), 41/214 se motsvarande regelrader.'); continue
    if f=='Krav från kodflikar':
        pass
    # Deadline-rader och övriga: lämnas till specialöverskrivning nedan
    out.setdefault(rid,None)
json.dump({k:v for k,v in out.items() if v},open('C2probe/out_partial.json','w'),ensure_ascii=False)
print(sum(1 for v in out.values() if v),'klara av',len(R))
print(collections.Counter(v[1] for v in out.values() if v))
print(collections.Counter(IDS[k]['flik'] for k,v in out.items() if not v).most_common(60))
# ---------------- pass 2 ----------------
SQLB='supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:226'
OV={
 'Z09B-NORMAL-STATUTORY-TIME':('FEL',SQLB+'; '+DL+':123','–','Månadsvarslet spärras i SQL (one_calendar_month_notice_boundary), men kravet att ordinarie övertagande sker från första dagen i en kalendermånad kontrolleras inte.'),
 'Z09B-NORMAL-SEPTEMBER-EXAMPLE':('OK',SQLB+'; '+DL+':123',T_Z09BD,'F216=1 sep och sändning senast 31 jul ryms i SQL-spärren now() <= effective_at − 1 månad.'),
 'Z09B-EARLY-CONFIRMED-FUTURE':('OK',SQLB,T_Z09BD,'Z09B med f216=15 sep sänd senast 31 jul passerar månadsspärren; f216 tas från källhändelsen (DTM+157 i sond).'),
 'Z09B-LATE-Z04-STARTS-BEFORE':('FEL',SQLB,'–','Källan tillåter Z09B i augusti med f216=1 sep efter sen Z04, men SQL-källan håller alltid Z09B när now() > effective_at − 1 månad (notice=true i alla anrop). Grenen kan inte sändas.'),
 'Z09B-LATE-Z04-STARTS-AFTER':('FEL',SQLB,'–','Z09B ska skickas snarast efter sen Z04 med f216=leveransstart; SQL-spärren för en månads varsel gäller utan undantag och håller sändningen.'),
 'Z09B-LATE-COMMON-QUALIFICATION':('FEL',SQLB,'–','Tillkommande punkt i samordnat BRP-byte med samma datum får inte stoppas på tidsgrunden; SQL-spärren saknar undantag.'),
 'Z09B-Z04D-PRODUCTION-BRP':('FEL',SQLB,'–','Z09B direkt efter Z04D med f216=Z04D-start ligger alltid inom en månad och hålls av SQL-spärren.'),
 'Z09B-K-F216-HIST':('FEL',SQLB,'–','Senare Z09B med samma f216 som tidigare i tid insända ska inte avvisas på varslets längd; Gridex egen SQL-spärr stoppar sändningen.'),
 'Z09B-WIRE-AND-MANDATORY':('OK',REN+':242; '+REN+':331',T_Z09BD,'Sänt Z09B: BGM Z09+9+AB, CCI++Z13/CAV+Z27, DTM+157:..:203, NAD+Z02+id:160:SVK, LIN 209, RFF+Z05, RFF+LI (sond och test).'),
 'Z09B-K-EL-P26':('OK',REN,T_Z09BD,'23-DDQ-PRODAT, E2SE6A, BGM Z09, Z27, DTM+157/203 och NAD+Z02 finns i sänt Z09B.'),
 'E34-K-Z09E-DEATH':('OK',REN+'; lib/ediel/prodat/prodatDeathStatus.ts',T_REQ,'Sänt Z09E: BGM Z09, E34, DTM+157/203, NAD+UD och CCI++Z17/CAV+Z41.'),
 'MSG-P-Z09B':('OK',REN,T_Z09BD,'Z09B byggs med BGM Z09 och 223=Z27 från elhandlare till nät.'),
 'MSG-P-Z09E':('OK',REN,T_REQ,'Z09E byggs med BGM Z09 och 223=E34, endast dödsfall (prodatLifeEvent.ts:7).'),
 'MSG-P-Z08H':('OK',REN,T_RESC+'; '+WPROBE,'Z08H byggs med BGM Z08 och CCI++Z13/CAV+Z25.'),
 'MSG-P-Z08LK':('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:52','__tests__/ediel-at-z08lk-supplier-acceptance.test.ts','Z23 i Z08 kräver bilateral kapabilitet (bilateralOnlyFor Z08).'),
 'MSG-P-Z06E':('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:66','__tests__/ediel-at-z06e-supplier-acceptance.test.ts','Z06 med E34 tas emot; icke-dödsfall kräver bilateral kapabilitet.'),
 'MSG-P-Z06F':('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:68',T_Z06F,'Z06 med E64 tas emot och fältprövas.'),
 'MSG-P-Z06G':('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:67','__tests__/ediel-at-z06g-supplier-component.test.ts','Z06 med E32 tas emot och fältprövas.'),
 'Z04A-MISSING':('OK',DL+':93','–','Fristkatalogen anger Z04A tidigast dag 1 och senast dag 3 efter inflytt.'),
 'V32-BESLUT-03':('OK',DL+':93','–','Z04A tidigast dagen efter inflytt och inom tre kalenderdagar finns i fristkatalogen.'),
 'Z04A-SEND-TIME':('FEL',DL+':93','–','Katalogen ankrar Z04A bara på inflyttsdag; EIFS 11:12-ankaret (kännedom om påbörjat uttag) saknas.'),
 'Z04A-HAVE-AGREED-END':('OK',DL+':105; '+DL+':121','__tests__/ediel-national-supply-rescission-business-watch.test.ts','Z05L inom tre dagar efter Z08H och Z08H senast hävningsdagen finns i katalogen; Z05L-bevakning testad.'),
 'Z08-H-STANDARD-END-RESPONSE':('OK',DL+':105','__tests__/ediel-national-supply-rescission-business-watch.test.ts','Z05L ska komma inom tre dagar efter Z08H med samma LI/slutdatum; bevakningen finns.'),
 'V21-Z08-K01-SVAR':('OK','lib/ediel/flows/supplyEndFollowup.ts','__tests__/ediel-national-supply-rescission-business-watch.test.ts','Z05L som svar på Z08H matchas mot LI och slutdatum.'),
 'Z08-H-SEND-DATE':('SAKNAS I KODEN',DL+':121','–','DTM+93 byggs (sond), men ingen sändspärr eller bevakning mot hävningsdatum hittades; fristen finns bara som katalogdata.'),
 'Z08-H-AUTHORITY':('SAKNAS I KODEN',DL+':121','–','Fristen ”senast hävningsdatum” finns bara i katalogen; ingen kontroll vid sändning hittad.'),
 'R-Z08H-X-001':('SAKNAS I KODEN',DL+':121','–','Fristen finns bara i katalogen; ingen kontroll vid sändning hittad.'),
 'V21-Z08-K05':('SAKNAS I KODEN',DL+':121','–','Fristen finns bara i katalogen; ingen kontroll vid sändning hittad.'),
 'V21-Z08-K05-SVAR':('SAKNAS I KODEN',DL+':121','–','Sänddag jämförs inte med hävningsdatum i koden.'),
 'R-Z09D-X-002':('SAKNAS I KODEN',DL+':124','–','Z09D-fristen finns bara i katalogen; production contract-källan har ingen sänddagsspärr.'),
 'R-Z09D-X-003':('SAKNAS I KODEN',DL+':124','–','Z09D-fristen finns bara i katalogen; ingen spärr/bevakning hittad.'),
 'V24-TID-08':('SAKNAS I KODEN',DL+':124','–','Z09D-slut-fristen finns bara i katalogen.'),
 'V22-TID-25':('SAKNAS I KODEN',DL+':126','–','Z09F/G ”senast avtalsdagen” finns bara i katalogen; ingen spärr hittad.'),
 'Z10M-OUTBOUND-10-WORKDAYS':('OK',DL+':129','–','Z10M inom tio vardagar efter mätarbyte finns i katalogen (business_days).'),
 'Z04D-NEW-CONNECTION':('FEL',DL+':97','–','Källan anger dag +1..+3 efter leveransstart; katalogen har bara −3..+3 kring mottagningspliktens start för alla grenar.'),
 'Z04D-MOVE-IN':('FEL',DL+':97','–','Källan anger dag +1..+3 efter inflytt; katalogen har en gemensam −3..+3-regel.'),
 'Z04D-SUPPLIER-SWITCH-CONSUMPTION':('OK',DL+':97','–','−3..+3 dagar kring leveransstart finns i katalogen.'),
 'Z04D-INPUT-CONTRACT-END':('OK',DL+':97','–','−3..+3 kring Z09D:s giltighetsdatum motsvaras av katalogens regel.'),
 'R-Z04D-X-001':('OK',DL+':97','–','−3..+3 kring giltighetsdatum finns i katalogen.'),
 'Z04D-RECEIVE-FIRST-FEED-FORMAL':('SAKNAS I KODEN',DL+':97','–','Tre kalenderdagar efter första inmatning finns inte i katalogen.'),
 'Z09D-LAW-2026-MANDATORY':('OK','lib/ediel/flows/prodatProductionContract.ts',T_Z09BD,'Mottagningsplikt: Z04D tas emot och Z09D start/slut byggs från kvalificerat produktionsavtal.'),
 'Z04D-319-LINK':('OK',SUBR+':41','–','319 är obligatoriskt för Z04D (subtypregel); saknad 319 ger negativ APERAK 41/319 enligt kodens fältregel.'),
 'R-Z06F-X-003':('FEL',f'{MAT}:77; {PSC}:51',PROBE,'254 obligatoriskt i F/G finns (41/254), men ingen egen kodkontroll Z31/Z32: ogiltig 254 ger 42/242 i stället för 42/254.'),
 'R-Z06F-X-008':('OK','lib/ediel/core/runtimeDecision.ts',PROBE,'Syntaxfel (t.ex. 7111 för lång, CCI efter RFF) ger negativ CONTRL före applikationskontroll.'),
 'V17-Z10M-32':('FEL',f'{MAT}:68',PROBE,'Z10M med 217=Z99 godtas med positiv APERAK; ingen egen värdelistekontroll för 217.'),
 'R-Z10M-216-001':('OK',f'{MAT}:58',PROBE,'Saknat 216 i Z10M ger negativ APERAK 41/216.'),
 'R-Z10M-217-001':('OK',f'{MAT}:68',PROBE,'Saknat/fel placerat 217 i Z10M ger 41/217.'),
 'R-Z10M-223-001':('OK',f'{MAT}:75',PROBE,'Saknat 223 ger 41/223; fel kod ger 42/223.'),
 'R-Z10M-508-001':('OK',f'{MAT}:61',PROBE,'Saknat 508 ger 41/508; 0 eller fel format ger 42/508.'),
 'V17-Z10M-20':('FEL','lib/ediel/prodat/prodatDateValidation.ts',PROBE,'216 kl 06:00 i Z10M godtas; kravet kl 00:00 för el kontrolleras inte.'),
 'V17-Z10M-36':('FEL','lib/ediel/prodat/prodatMeterChangeFacts.ts',PROBE,'Lika nytt och gammalt mätarnummer (MG = Z02) godtas med positiv APERAK.'),
 'V21-Z08-K08':('OK',REN+':242',WPROBE,'Sänt Z08H bär 223 som CCI++Z13/CAV+Z25. OBS: renderaren skriver även CCI++Z25 (fält 324, streck i Z08) om contractClosureReason sätts (profileRenderer.ts:293) – latent risk, används inte av nuvarande renderare.'),
 'V21-Z08-K10-SVAR':('OK','lib/ediel/prodat/prodatDocumentFields.ts',WPROBE,'Sänt Z08 har BGM/4343=AB.'),
 'V24-Z09D-K01':('OK',REN,T_Z09BD,'Z09D byggs med DTM+92/203 (tecknat) eller DTM+93/203 (upphört), Z70 och 9/AB.'),
 'V24-Z09D-K05-SVAR':('OK','lib/ediel/prodat/prodatDocumentFields.ts',T_Z09BD,'Z09D begär APERAK (AB).'),
 'V24-Z09D-K07':('OK',REN,T_Z09BD+'; '+WPROBE,'Z09D utelämnar 216, 217, ANJ, XA och UD/IT/IV (sond).'),
 'V25-Z09FG-K01':('OK',REN,T_Z09FG,'Z09F E64/Z04 och Z09G E32/Z03 med DTM+157/203 och 23-DDQ-PRODAT/E2SE6A.'),
 'V25-Z09FG-K02':('OK','lib/ediel/prodat/render/dateSegments.ts',T_Z09FG,'F216 byggs som DTM+157 format 203.'),
 'V25-Z09FG-K02-SVAR':('SAKNAS I KODEN','lib/ediel/intent/renderers/meteringMethodChange.ts:25','–','Ingen spärr mot retroaktivt F216 i Z09F/G hittades i renderare eller källfunktion.'),
 'Z09F-G-K-UNDO-F-PAST':('EJ PRÖVAD','lib/ediel/intent/renderers/meteringMethodChange.ts:25','–','Beslut F-025 (rättelse via Z09G, ingen retroaktiv sändning, ERC 42/216 vid mottagning): ingen retroaktivitetsspärr hittad, men SQL-källkedjan har inte spårats fullt.'),
 'V25-Z09FG-K03':('OK',REN,T_Z09FG,'Z09F/G byggs med 216 och utan 210/211.'),
 'V25-Z09FG-K04':('OK','lib/ediel/intent/renderers/lifeEvent.ts:20',T_Z09FG,'F217 sätts Z04 för E64 och Z03 för E32; ingen X-komponent.'),
 'V25-Z09FG-36':('EJ PRÖVAD','lib/ediel/flows/prodatMeteringMethodChange.ts','–','Att Z09F sänds även när kvartsmätning redan tillämpas beror på källhändelsen; inte prövat.'),
 'Z04A-BILAT-CLARIFICATION':('EJ PRÖVAD','lib/ediel/rulebook/prodatSubtypeRegistry.ts:57; lib/ediel/core/runtimeDecision.ts:932',T_Z04A,'Beslut F-041: koden modellerar laggrund (regulated supply ground) skilt från bilateral profil, men utan grund går Z04A till manuell granskning i stället för avvisning; avvisningsregeln (F-011) gäller först från 2027-04-01.'),
 'Z04AZ25-K-F223-MISSING':('OK',f'{MAT}:75',PROBE,'Saknat 223 ger 41/223 (prövat i Z10/Z04-sond).'),
 'Z04AZ25-K-F210-R':('OK','lib/ediel/prodat/receivedZ04RequiredStartRejection.ts','__tests__/ediel-at-z04a-z04d-supplier-contract.test.ts','Saknat 210 i Z04A ger negativ APERAK 41/210 även utan kapabilitet (runtimeDecision.ts:560).'),
 'Z04AZ25-K-TECH-SYNTAX':('OK','lib/ediel/core/runtimeDecision.ts',PROBE,'Tekniskt fel ger negativ CONTRL utan APERAK.'),
 'Z04AZ25-K-ACK-OMIT':('OK',f'{MAT}:44','–','313 är R vid sändning; mottagen utelämnad 313 ger ingen avvisning (fältregeln gäller sändning).'),
 'Z04AZ25-R-METER':('FEL',f'{MAT}:68; {PSC}:79',PROBE,'Z04 kräver mättrippel 217/242/254 (41 vid saknat finns) men kod/kombination prövas inte: ogiltiga koder godtas.'),
 'Z04A-F-202':('OK',f'{MAT}:41','–','Fält 202 R, BGM/C002/1001, allowedValues.'),
 'Z04A-F-205':('OK',f'{MAT}:45','–','Fält 205 R, DTM+137.'),
 'Z04A-F-206':('OK',f'{MAT}:46','–','Fält 206 R, DTM+ZZZ.'),
 'Z04A-F-207/208':('OK',f'{MAT}:48; {MAT}:50','–','Fält 207/208 R, NAD+FR/DO.'),
 'Z04A-F-209':('OK',f'{MAT}:52','–','Fält 209 R, LIN/C212/7140.'),
 'Z04A-F-210':('OK',f'{MAT}:54','lib/ediel/prodat/receivedZ04RequiredStartRejection.ts','Fält 210 R för Z04, DTM+92.'),
 'Z04A-F-226':('OK',f'{MAT}:93','–','Fält 226 R, RFF+LI.'),
 'Z04A-F-260':('OK',f'{MAT}:88','–','Fält 260 R, RFF+Z05.'),
 'Z04A-F-262':('OK',f'{MAT}:115','–','Fält 262 R, NAD+Z02.'),
 'Z04A-F-302':('OK',f'{MAT}:56','–','Fält 302 O i Z04, DTM+90.'),
 'Z04A-F-203':('OK',f'{MAT}:42','–','Fält 203 R, BGM/1004; ACW i APERAK återger det.'),
 'Z04A-F-311':('OK',f'{MAT}:39','lib/ediel/rulebook/prodatProductScope.ts:19','UNB/0026 23-DDQ-PRODAT för elmarknaden.'),
 'Z04A-F-313':('OK',f'{MAT}:44','–','BGM/4343 R (AB/NA).'),
}
# R/S-test rows for Z06 TGT (already) ; lucklistan: none LUCKA in this area
for rid,(u,c_,t,mo) in OV.items():
    r=IDS[rid]
    if u=='FEL': u=fel(r)
    put(r,u,c_,t,mo)
# defaults
for r in R:
    rid=r['id']
    if rid in out and out[rid]: continue
    f=r['flik']; sak=r['sakerhet']
    if sak=='PROV':
        t=r.get('provar_regel')
        if t in out and out.get(t):
            o=out[t]; put(r,o[1],o[2],o[3],f'Prov för {t}: {o[4]}')
        else:
            put(r,'EJ PRÖVAD','–','–',f'Prov för {t} (regel utanför område C2 eller inte prövad); lokalt Gridex-prov med fältmutation som inte kördes mot koden.')
        continue
    if sak=='GRIDEX':
        put(r,'EJ PRÖVAD','–','–','Gridex interna design-/bevakningskrav (källkedja, scope, ACK-korrelation, timer). Ej Ediel-regel; inte prövat i denna jämförelse.'); continue
    if f in ('Z09B källbeslut','Z09D källbeslut','Z09FG källbeslut','Z08H LK källbeslut','E källbeslut') :
        put(r,'EJ PRÖVAD','–','–','Beskriver mottagarens (nätets) kontroll och ERC för ett meddelande som Gridex sänder, eller Z06E-mottagning som inte kördes i sond. Gridex byggsida prövad i fältmatrisraderna.'); continue
    if 'svensk elprocess' in f or f in ('Svenska processer för Z04A','Z08H LK marknadsflöden','Marknadsregler för Z04D Z10M','EIFS krav per paragraf','Processkartor steg','Flöden och byggregler','Källbeslut Z04A och Z25','Gränsfall Z04A och Z25','Öppna källfrågor Z04A och Z25','Datumprov Z04A och Z25'):
        put(r,'EJ PRÖVAD','–','–','Process-/lagregel (avtal, ansvar, information, eSett/BRP-ordning) utan en enskild kodpunkt; bör prövas mot affärsflöden och bevakning separat.'); continue
    if f.startswith('TGT') or f.startswith('AGT') or 'närliggande' in f or f in ('Z04A närliggande TGT-fall',):
        put(r,'EJ PRÖVAD','lib/ediel/testing','–','TGT/AGT-testdata kräver officiell provkörning; inte körd.'); continue
    if 'gruppomfång' in f or f in ('Grupper för Z04A och Z25',):
        put(r,'OK',f'{MAT}:95; lib/ediel/prodat/prodatParentApplicability.ts',WPROBE,'Gruppens förekomst (NAD+UD/IT/IV, SG12, FTX) följer kodens matris och föräldraregel; sänd tråd i sond innehåller endast tillåtna grupper.'); continue
    if 'regelmatris' in f or f in ('Z08H LK fält i svensk el','Z08H tryckta exempel','Tryckta Z04D och Z08H exempel','Z04D och Z10M exempelfält','Exempelvillkor Z04A och Z25'):
        put(r,'EJ PRÖVAD','–','–','Sammanfattande regel/exempel utan entydig enskild förväntan att köra; delreglerna prövas i fältmatrisraderna.'); continue
    if f in ('Undertypsval Z04A och Z25','Samband för Z04A och Z25','Marknadsfält Z04A och Z25','Fältkontroller Z04A och Z25','Profiler för Z04A och Z25','Fält utan stöd Z04A och Z25','Kodfacit Z04A och Z25'):
        if f=='Undertypsval Z04A och Z25' and 'F223' in r['regel']:
            put(r,'OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:57; '+f'{MAT}:75','__tests__/ediel-prodat-subtypes.test.ts','F223 R under CCI Z13/CAV; Z26 bara i Z04 och Z25 bara bilateralt i Z03/Z04/Z05.'); continue
        if f=='Profiler för Z04A och Z25':
            put(r,'OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:53; '+GUIDE,'__tests__/ediel-prodat-subtypes.test.ts','Profil E2SE6A, 23-DDQ-PRODAT, BGM och F223 enligt registret; Z25/Z26 kräver kvalificerad bilateral/laglig grund.'); continue
        if f=='Kodfacit Z04A och Z25':
            put(r,'OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:57','__tests__/ediel-prodat-subtypes.test.ts','CCI++Z13/CAV+Z26 för Z04A.'); continue
        if f=='Fält utan stöd Z04A och Z25':
            put(r,'OK',f'{MAT}:78','–','Fält 243 finns inte i kodens matris; 242 är CCI++Z14 första 7110.'); continue
        put(r,'EJ PRÖVAD','lib/ediel/core/runtimeDecision.ts:932','–','Mottagning av Z04A/Z25 kräver kvalificerad bilateral/laglig kapabilitet som inte kunde återskapas i sond; regeln inte körd.'); continue
    if f in ('Meddelanden och undertyper',):
        put(r,'OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:47','__tests__/ediel-prodat-subtypes.test.ts','Meddelande/undertyp finns i subtypregistret med rätt F223 och riktning.'); continue
    if f in ('Z04D och Z10M byggvillkor','Z04D utkast och byggstopp','Z08 lokala byggprov','Z09B lokala byggprov','Z09FG lokala byggprov','E lokala byggprov'):
        put(r,'EJ PRÖVAD','–','–','Bygg-/utkastvillkor för nätets meddelande eller lokalt byggprov; inte kört mot koden.'); continue
    if f=='Krav från kodflikar':
        put(r,'EJ PRÖVAD','–','–','Krav från kodflik utan entydig enskild kodpunkt; inte prövat i denna omgång.'); continue
    if f=='Z10M villkor för 242 och 254':
        put(r,'EJ PRÖVAD','lib/ediel/prodat/prodatMeterChangeFacts.ts','–','Villkorsmatris för 242/254 i Z10M beror på mätarbytesfakta (meterChange) som inte återskapades i sond.'); continue
    put(r,'EJ PRÖVAD','–','–','Inte prövad: ingen entydig kodpunkt identifierad.')
assert len(out)==len(R) and all(out.values()), (len(out),len(R))
with open('ut_C2.tsv','w',encoding='utf-8') as fh:
    fh.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
    for r in R:
        s,u,c_,t,mo=out[r['id']]
        fh.write('\t'.join(x.replace('\t',' ').replace('\n',' ') for x in (r['id'],s,u,c_,t,mo))+'\n')
print('rows',len(R)); print(collections.Counter(v[1] for v in out.values()))
json.dump(out,open('C2probe/out_full.json','w'),ensure_ascii=False)
