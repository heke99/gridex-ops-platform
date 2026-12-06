import gzip, json, re, collections
BASE='<JMF>'
P=[json.loads(l) for l in gzip.open(BASE+'/omrade_C1.jsonl.gz','rt',encoding='utf-8')]
X=json.load(open(BASE+'/C1/matrix.json')); M=X['M']; L=X['L']
IDS={p['id'] for p in P}

norm={'R':'R','D':'D','O':'O','UTELÄMNA':'-','–':'-','-':'-','D-FALSKT':'D','O-OM-MÖJLIGT':'O','O-VILLKORAT':'O','ANVÄND REGISTER 1':'REG1'}
RX=re.compile(r'Fält (\d+|[A-Za-zÅÄÖåäö]+) (?:\([^)]*\) )?(?:i (Z\w+?)(?:-Z\d+)?)?: ([^;.]+)[;.]')
GROUP={'Elanvändare':'END_USER_GROUP','Anläggning':'INSTALLATION_GROUP','Fakturamottagare':'INVOICEE_GROUP'}

FM='lib/ediel/prodat/prodat26AFieldMatrix.ts'
VAL_IN='lib/ediel/rulebook/fieldMatrix.ts:648-656'
VAL_OUT='lib/ediel/prodat/builders/profileRenderer.ts:366-400; lib/ediel/rulebook/fieldMatrix.ts:658-668'
CPV='lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:153-276'
T_FM='__tests__/ediel-prodat-26a-field-matrix.test.ts'
def vtest(var):
    v=var.upper()
    if v.startswith('Z01'): return '__tests__/ediel-at-z01l-z01lk-supplier-profile.test.ts; __tests__/prodat-z01-field-presence-regression.test.ts'
    if v.startswith('Z02'): return '__tests__/ediel-at-z02l-z02lk-supplier-profile.test.ts'
    if v.startswith('Z03C'): return '__tests__/ediel-at-z03c-supplier-required-fields.test.ts'
    if v.startswith('Z03'): return '__tests__/ediel-at-z03l-z03lk-supplier-profile.test.ts'
    if v.startswith('Z04C'): return '__tests__/ediel-at-z04c-supplier-profile.test.ts'
    if v.startswith('Z04A') or v.startswith('Z04D'): return '__tests__/ediel-at-z04a-z04d-supplier-contract.test.ts'
    if v.startswith('Z04'): return '__tests__/ediel-at-p01-field-contract-b6d3.test.ts'
    if v.startswith('Z05C'): return '__tests__/ediel-at-z03c-z05c-supplier-profile.test.ts'
    if v.startswith('Z05'): return '__tests__/ediel-at-z05l-z05lk-supplier-profile.test.ts'
    return T_FM

def outbound(var):
    return var.upper().startswith(('Z01','Z03'))

V27=('SAKNAS I KODEN','lib/ediel/rulebook/guideRegistry.ts:129-135; lib/ediel/prodat/buildProdat.ts:194','',
     'Rad giltig från 2027-04-01 (27.A). Ingen datumstyrd 27.A-profil: PRODAT 26-A har effectiveTo null, E2SE7A saknas i lib och buildProdat hårdkodar E2SE6A, så 26.A byggs/valideras även efter 2027-04-01.')
VER7=('SAKNAS I KODEN','lib/ediel/rulebook/guideRegistry.ts:129-135; lib/ediel/rulebook/versionSelector.ts:46,64; lib/ediel/prodat/buildProdat.ts:194','',
     'Regeln kräver byte till E2SE7A/27.A 2027-04-01. Koden har bara 26.A (effectiveTo null) och E2SE6A hårdkodat i bygge, APERAK-association och segmentschema; inget datumstyrt byte finns.')
H24=('SAKNAS I KODEN','lib/ediel/rulebook/deadlinePolicy.ts:101-103; lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89','__tests__/ediel-canonical-deadline-policy.test.ts',
     'Katalogen har bara Z04L/LK/C senast 3 kalenderdagar (H 26A) utan datumstyrning. 24 h för steg 1.13–1.19 från nätets mottagning av Z03L (2026-12-31 resp. 2027-01-01) saknas. Bevakningens inline 24 h räknas från APERAK-kvittens, gäller alla Z03 och är inte datumstyrd.')
CAL=('SAKNAS I KODEN','lib/ediel/calendar/marketCalendar.ts:95-123; supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:216','',
     'Ingen svensk helgdagskalender: marketCalendar faller tillbaka på lör/sön när tabellen ediel_market_calendar_entries saknar rad, och ingen migration fyller den. Midsommarafton, julafton, nyårsafton och helgdagar enligt 1989:253 är därmed vardagar i koden.')
DL='lib/ediel/rulebook/deadlinePolicy.ts:80-91; lib/operations/supplierSwitchScheduler.ts:140-149; lib/operations/switchStartDate.ts:137-144'
T_DL='__tests__/ediel-canonical-deadline-policy.test.ts; __tests__/ediel-z03-dispatch-window.test.ts'
ACK=('OK','lib/ediel/specRegistry.ts:49; lib/ediel/sla/createAckTimers.ts:28; lib/inbound-mail/inboundOverdueMonitor.ts:41,56-80','__tests__/ediel-sc039-waiting-ack-deadlines.test.ts',
     '30 minuter från mottagning (tillhanda) som kvittensfrist för egna APERAK/CONTRL (createAckTimers från receivedAt) och bevakning av motpartens kvittens på egna utgående (ack_overdue 30 min).')
Z02W=('OK','lib/ediel/rulebook/deadlinePolicy.ts:77-78,178-196; lib/ediel/operations/z01ResponseSlaWatchdog.ts:21-59; supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql:37-66','__tests__/z01-parallel-sla-watchdog.test.ts; __tests__/ediel-z01-response-sla-watchdog-result.test.ts',
     'Z02L/LK-svar inom 30 minuter efter Z01 finns i katalogen och bevakas av Z01-watchdog (CONTRL och affärssvar 30 min).')
Z04MON_FEL=('FEL','lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89; lib/ediel/rulebook/deadlinePolicy.ts:101-103; lib/ediel/calendar/marketCalendar.ts:95-123','',
     'Katalogen anger 3 kalenderdagar men den enda körda bevakningen (z04_overdue) larmar inline efter 24 h räknat från APERAK-kvittens (acknowledged_at), för alla Z03 inkl. Z03LK/Z03C, utan helgflytt enligt 1930:173 (ingen helgdagskalender). Katalogens frist används inte av bevakningen.')
LIC=('OK','lib/ediel/flows/prodatSwitchCancellation.ts:31; lib/ediel/production/switchCancellationSource.ts:17; lib/ediel/intent/renderers/switchCancellation.ts:34','__tests__/ediel-switch-cancellation-source.test.ts; __tests__/ediel-at-z03c-supplier-required-fields.test.ts',
     'Z03C byggs från ett eget bevarat L/LK-original och återger originalets LI (transactionReference=basis.li), punkt, nätområde och start; främmande original ger HOLD.')
REASON=('OK','lib/ediel/rulebook/prodatSubtypeRegistry.ts:52-54; lib/ediel/flows/prodatSwitch.ts:52-66; lib/ediel/codeLabels.ts:100-106','__tests__/ediel-at-z03l-z03lk-supplier-profile.test.ts; __tests__/ediel-at-z03c-z05c-supplier-profile.test.ts',
     'Undertyperna L/LK/C mappas till 223=Z22/Z23/Z24 för Z01–Z05 i subtypregistret; Z03 byggs med rätt orsakskod per undertyp och mottagna Z04/Z05 klassas på 223.')

OKD=('OK',DL,T_DL,'')
okdeadline={
 'V28-FRIST-06':'Z03L senast 14 kalenderdagar före start och högst 14 kalendermånader före; sändfönstret stängs/öppnas därefter.',
 'V28-FRIST-07':'Z03LK senast inflyttningsdagen och högst 14 månader före; ingen 14-dagarsgräns för flytt.',
 'Z04L-ORDINARY-14D-THREE-WEEKS':'Z03L måste vara nätet tillhanda senast 14 dagar före start: sändfönstret stänger start-14 kalenderdagar.',
 'Z05-SWITCH-FUTURE-WINDOW':'Z03L skickas senast 14 dagar före leveransstart (fönster start-14 dagar).',
 'Z03-HORIZON-PRODAT-14MONTHS':'14 månader räknas som kalendermånader (addCanonicalCalendarMonths), inte 14×30 dagar.',
 'Z03-LK-START-DAY':'Flytt (LK) får ingen 14-dagarsfloor: switchStartDate och katalogen använder inflyttningsdagen.',
 'V46-SV-ANMALAN-START':'14-dagarsvillkoret räknas i kalenderdagar och 14 månader separat; F210 sätts vid dygnsskifte 00:00 normaltid.',
 'C-OUT-L-CALENDAR':'Z03C för Z03L: 4 kalenderdagar före start (inte arbetsdagar).',
 'C-OUT-LK-CALENDAR':'Z03C för Z03LK: senast inflyttningsdagen, inte 4-dagarsgrenen.',
 'VT-27':'Inga marknadsscheman flyttas automatiskt vid helg: fristerna räknas i kalenderdagar utan helgflytt.',
 'R-ALLM-X-044':'Fast kalenderdatum och obestämd dag läses som kalenderdag i katalogen.',
}
ackok=['R-Z05L-X-001','R-Z03C-X-002','R-Z04L-X-001','R-Z04L-X-002','V22-TID-20','V22-TID-23','R-Z04-X-002','Z04L-NEGATIVE-OR-POS-APERAK',
 'Z05-ACK-TRANSPORT-APP','KRAV-46C237C','R-Z01-X-002','R-Z01-X-002-SVAR','Z04L-Z04LK-MISSING-ACK','R-Z01-X-002-LUCKA','V46-SE-R-EIFS-CLOCK']
z02ok=['V28-FRIST-02','V28-FRIST-04']
licok=['MSG-P-Z03C','C-OUT-ORIGIN','C-OLD-Z05-CLEAR-EDI','Z03C-F-226','C-FIELD-LI']
reasonok=['Z05-PROCESS-CLASS-CODES','MSG-P-Z01L','MSG-P-Z01LK','MSG-P-Z02L','MSG-P-Z02LK','MSG-P-Z03L','MSG-P-Z03LK','MSG-P-Z04L','MSG-P-Z04LK','MSG-P-Z04C','MSG-P-Z05L','MSG-P-Z05LK','MSG-P-Z05C','Z01L-F-223','Z02LK-F-223','Z05C-WIRE-VARIANT']
monfel=['Z04L-Z04LK-CONFIRM-3D','R-Z03L-X-004','R-Z03C-X-003','V46-SV-ATER-TIDIGT-SENT']
calmiss=['EIFS-D-01-02-004','V46-SE-R-CALENDAR-SCOPE']

SPECIAL={
 'Z04L-Z04LK-PENDING-NO-CONFIRM':('OK','lib/inbound-mail/inboundOverdueMonitor.ts:82-106; supabase/migrations/20261123204700_register_atomic_ediel_overdue_task.sql:37-42','',
   'Uteblivet Z04 efter kvitterad Z03 skapar ärendet ediel_z04_overdue för kontakt med nätföretaget (fristen själv avviker, se Z04L-Z04LK-CONFIRM-3D).'),
 'V46-SV-INGEN-BEKRAFTELSE':('OK','lib/inbound-mail/inboundOverdueMonitor.ts:82-106','',
   'Utebliven bekräftelse ger ett z04_overdue-ärende så att elhandlaren kan kontakta nätföretaget (fristen avviker, se Z04L-Z04LK-CONFIRM-3D).'),
 'T-01':('OK','lib/ediel/rulebook/guideRegistry.ts:279-308; lib/ediel/rulebook/versionSelector.ts:76-92','',
   'Föregående anvisning accepteras i 14 dagar (graceEnd = effectiveFrom+13) och versionsval är datumstyrt per guide.'),
 'T-03':('OK','lib/ediel/core/una.ts:18; lib/ediel/core/messageBuilder/payloadPreflight.ts:436','',"UNA byggs som UNA:+.? ' (kolon, plus, punkt, frågetecken, blank, apostrof)."),
 'SF-09-EDIEL':('OK',VAL_IN,T_FM,'Mottagning hoppar över fält som är - för koden/undertypen och registrerar dem som ignorerade utan negativ APERAK (T §7.5); bara felaktigt datumformat flaggas.'),
 'SF-09':('OK',VAL_IN,T_FM,'Giltig extra data ignoreras i affärsbeslutet och originalet bevaras (recordIgnoredProdatField).'),
 'Z05-DATE-HEADER-206':('OK','lib/ediel/prodat/render/dateSegments.ts:77; '+FM+':46','__tests__/prodat-z01-field-presence-regression.test.ts','DTM+ZZZ:1:805 byggs alltid (timezoneOffset 1) och 206 är R för alla koder.'),
 'Z0102-G-huvud-dtm':('OK','lib/ediel/prodat/render/dateSegments.ts:77; '+FM+':45-46','__tests__/prodat-z01-field-presence-regression.test.ts','DTM+137 (203) och DTM+ZZZ:1:805 byggs i huvudet.'),
 'Z05-DATE-FIELD-211':('OK',FM+':%s'%L.get('211'),T_FM,'Fält 211 DTM+93 format 203 är R i Z05.'),
 'Z05C-DATE-211':('OK',FM+':%s'%L.get('211'),T_FM,'Fält 211 är R i Z05 och därmed i Z05C (DTM+93, 203).'),
 'Z0102-G-ram':('OK','lib/ediel/prodat/prodatDocumentFields.ts:65-78; lib/ediel/prodat/buildProdat.ts:177','__tests__/prodat-z01-field-presence-regression.test.ts','BGM byggs med funktion, 1004 och 4343 AB/NA; tomt 4343 tillåts bara i Z01.'),
 'Z0102-R-AB':('OK','lib/ediel/prodat/prodatDocumentFields.ts:76-78; '+FM+':44',T_FM,'313 är O i Z01 och R i övriga; utelämnad 4343 tillåts bara för Z01.'),
 'Z0102-G-sg4':('OK','lib/ediel/prodat/render/segments.ts:40-43',T_FM,'NAD+FR och NAD+DO byggs en gång var med 160:SVK och landskod.'),
 'Z0102-G-sg8':('OK','lib/ediel/prodat/render/registers.ts:54; lib/ediel/prodat/buildProdat.ts:146-161',T_FM,'LIN per eget objekt med löpande 1082 från 1.'),
 'Z04L-LK-PROV-ORIGINAL-REJECTED':('OK','lib/ediel/flows/inboundAckProcessing.ts','__tests__/ediel-sc-036-late-ack-after-z04.test.ts',
   'Z04 före försenat positivt APERAK behandlas som normalfall: sen kvittens fyller bara ACK-kolumner och rullar inte tillbaka ärendet (beslut F-026).'),
 'Z03-EU-MAPPING-SCOPE':('EJ PRÖVAD','','','Negativ avgränsningsregel (deklarera ingen komplett EU-mappning); inget kodbeteende att pröva utöver att 24 h-stöd saknas (se Z03-SWITCH-2027-24H).'),
 'VD01-119':('EJ PRÖVAD','','','Steg 1.19 är mätpunktsadministratörens underrättelse; Gridex mottagning av Z04L/Z05L inte spårad i detalj för detta steg.'),
 'Z05-PROCESS-LI-BOUNDARY':('OK',FM+':%s'%L.get('226'),T_FM,'226 är SG16/RFF+LI och R i Z01–Z05.'),
}

SEM=re.compile(r'eget Z03|egna motsvarande|eget motsvarande|avsända Z03|[Mm]atcha|Kopiera nätområdet|[Kk]änt |[Kk]änd |känt\.|mottagarens system|original|LI till|knyta LI|A903 103|dubblett|faktisk deltagare|registrerad Ediel-identitet|behörighet|relation|Bind |Jämför|samma objekt|tvåvägskoppling|likhet|Z08H|egna tidigare|eget tidigare')
NET=re.compile(r'Nätföretag|nätföretag|Nätet |nätet |Mätpunktsadministrat|mätpunktsadministrat|elnätsföretag|Elnätsföretag|nätägare|Nätägare|systemansvarig')

def clip(s,n=300):
    s=re.sub(r'[\t\r\n]+',' ',s or '').strip()
    return s if len(s)<=n else s[:n-1]+'…'

def field_row(p):
    """Return (fn,var,status) for field rows, else None."""
    if p['flik']=='Fält per meddelande':
        k=p['kolumner']; fn=(k.get('Fält') or '').strip(); st=(k.get('Tryckt status') or '').strip()
        if fn in ('-','–',''): fn=GROUP.get((k.get('Benämning') or '').strip(), fn)
        s=norm.get(st)
        var=(k.get('Meddelande eller variant') or p['meddelande'] or '').strip()
        if s and fn: return fn,var,s
        return None
    m=RX.match(p['regel'] or '')
    if not m: return None
    fn,var,st=m.groups()
    fn=GROUP.get(fn,fn)
    var=var or (p['variant'] or p['meddelande'])
    s=norm.get(st.strip())
    if s is None: return None
    return fn,var,s

def classify_field(p,fr):
    fn,var,s=fr; code=var[:3].upper()
    fb=p['forvantat_beteende'] or ''
    if fn not in M:
        return ('EJ PRÖVAD','','', f'Fält {fn} finns inte i kodens 26.A-matris; ingen kodpunkt prövad.')
    cs=M[fn].get(code)
    line=L[fn]
    out=outbound(var)
    loc=f'{FM}:{line}; '+(VAL_OUT if out else VAL_IN)
    if s=='REG1':
        if M[fn]['_scope']=='first':
            return ('OK',f'{FM}:{line}; lib/ediel/prodat/prodat26AFieldMatrix.ts:158-163; lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:272-276',vtest(var),
                    f'Fält {fn} har registerScope first: värdet läses från register 1 och upprepning på senare register prövas inte som eget krav.')
        return ('FEL',f'{FM}:{line}',vtest(var),f'Raden kräver att {fn} läses från register 1, men koden har registerScope {M[fn]["_scope"]}.')
    match = (s==cs) or (fn=='258' and s=='R' and cs=='D' and 'REG2' in p['id']) or (fn=='240' and code=='Z05' and s=='-' and cs=='O' and not out)
    if not match:
        return ('FEL',loc,vtest(var),f'Raden anger status {s} för fält {fn} i {var}, men kodens 26.A-matris har {cs} för {code}; generisk status per huvudkod utan undertypsundantag.')
    if 'kontrollsiffra' in fb:
        if out:
            return ('EJ PRÖVAD','lib/validation/customerFields.ts:47-51; lib/ediel/prodat/prodatPartyFields.ts:112','',
                    'Personnummer kontrollsiffra prövas vid kundregistrering men inte i PRODAT-bygget; att SE2-värdet alltid normaliseras till 12 tecken är inte spårat.')
        return ('SAKNAS I KODEN','lib/ediel/prodat/prodatPartyFields.ts:112','',
                'Mottagen NAD+UD prövas bara för 1131/3055-kombination (SE1/SE2/260); längd 12 och kontrollsiffra för SE2 prövas inte vid mottagning.')
    if not out and SEM.search(fb):
        return ('EJ PRÖVAD',loc,vtest(var),
                f'Status {s} för fält {fn} stämmer med matrisen, men den semantiska mottagarkontrollen ({clip(fb.split("⇒")[-1],110)}) kräver korrelation mot eget original/register som inte spårats till kod.')
    stxt={'R':'obligatoriskt','D':'villkorat','O':'frivilligt','-':'ej tillämpligt'}[s]
    if out:
        why=(f'Fält {fn} är {stxt} för {code} i kodens 26.A-matris; policystyrd rendering ' +
             ('bygger aldrig fältet och utgående validering blockerar det' if s=='-' else 'bygger fältet och saknat värde ger fel' if s=='R' else 'bygger fältet bara när villkoret/underlaget finns') + '.')
    else:
        why=(f'Fält {fn} är {stxt} för {code} i kodens 26.A-matris; vid mottagning ' +
             ('ignoreras fältet utan negativ APERAK' if s=='-' else 'ger saknat fält eget fel' if s=='R' else 'prövas bara format/villkor, frånvaro ger inget fel') + '.')
    return ('OK',loc,vtest(var),why)

def classify_flow(p):
    i=p['id']; t=(p['regel'] or '')+' '+(p['forvantat_beteende'] or '')
    if i in SPECIAL: return SPECIAL[i]
    if i in okdeadline: return ('OK',DL,T_DL,okdeadline[i])
    if i in ackok: return ACK
    if i in z02ok: return Z02W
    if i in licok: return LIC
    if i in reasonok: return REASON
    if i in monfel: return Z04MON_FEL
    if i in calmiss: return CAL
    if 'E2SE7A' in t: return VER7
    if re.search(r'24 timmar|24 h\b|24-timmars',t) and (p['giltig_fran'] in ('2026-12-31','2027-01-01') or re.search(r'2026/855|2027-01-01|2026-12-31',t)):
        if 'TGT' in i or '§2.12' in t or 'portal' in t.lower() and 'prov' in t.lower():
            return ('EJ PRÖVAD','','','Gäller Ediels provportal (24 h per prov), inte en kodregel.')
        if re.search(r'1\.16|meddelar slutkunden|informerar kunden|underrätt',t) and 'Z04L ska skickas' not in t:
            return ('EJ PRÖVAD','lib/ediel/flows/inboundBusinessStateMachineLegacy.ts:143,361','',
                    'Kundbesked efter bekräftat byte finns som status (switch_confirmed) men ett datumstyrt 24-timmarsbesked till kunden (EU steg 1.16) är inte spårat.')
        if p['sakerhet']=='BESLUT':
            m=re.search(r'\((F-\d+)\)',p['sakerhet_grund'] or '')
            return ('FEL MOT BESLUT',H24[1],H24[2],f'Beslut {m.group(1) if m else "?"}: 24 h löpande tid från nätets mottagning av Z03L utan helguppehåll. '+H24[3])
        return H24
    if p['sakerhet']=='GRIDEX':
        return ('EJ PRÖVAD','','','Gridex eget design-/driftkrav; ingen entydig kodpunkt prövad inom granskningen.')
    if NET.search(t):
        return ('EJ PRÖVAD','','','Regeln beskriver främst nätföretagets/mätpunktsadministratörens skyldighet; Gridex mottagning eller bevakning av utfallet är inte spårad i detalj.')
    return ('EJ PRÖVAD','','','Process- eller tolkningsregel utan entydig kodpunkt; inte prövad inom granskningens tidsram.')

res={}
for p in P:
    if p['sakerhet']=='PROV': continue
    if p['giltig_fran']=='2027-04-01':
        res[p['id']]=V27; continue
    fr=field_row(p)
    if fr: res[p['id']]=classify_field(p,fr)
    else: res[p['id']]=classify_flow(p)
# PROV
for p in P:
    if p['sakerhet']!='PROV': continue
    tgt=p['provar_regel']
    if tgt in res:
        u,k,tst,mo=res[tgt]
        res[p['id']]=(u,k,tst,clip(f'Prov för {tgt}: {mo}',300))
    else:
        res[p['id']]=('EJ PRÖVAD','','',f'Provet prövar {tgt or "okopplad regel"}, som ligger utanför C1:s rader; provet inte kört.')

D={p['id']:p for p in P}
with open(BASE+'/ut_C1.tsv','w',encoding='utf-8') as f:
    f.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
    for p in P:
        u,k,tst,mo=res[p['id']]
        f.write('\t'.join([p['id'],p['sakerhet'],u,clip(k,400),clip(tst,300),clip(mo,320)])+'\n')
c=collections.Counter(res[p['id']][0] for p in P)
print(len(P),len(res),c)
c2=collections.Counter((p['sakerhet'],res[p['id']][0]) for p in P)
for k,v in sorted(c2.items()): print(k,v)
