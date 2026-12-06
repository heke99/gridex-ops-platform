import gzip, json, re, sys, collections
JMF = sys.argv[1]
P = [json.loads(l) for l in gzip.open(JMF + '/omrade_G.jsonl.gz', 'rt', encoding='utf-8')]
TGT = json.load(open(JMF + '/G/probe/tgt.out.json'))

GR = 'lib/ediel/rulebook/guideRegistry.ts:128-141'
BP = 'lib/ediel/prodat/buildProdat.ts:194'
VS = 'lib/ediel/rulebook/versionSelector.ts:61'
ACK = 'lib/ediel/ack.ts:876'
FCP = 'lib/ediel/core/futureCapabilityPolicy.ts:16-21'
PROBE = 'probe utanför repo: selectRulebookVersion/resolveAuthoritativeEdielGuide'
NO27 = 'PRODAT har bara 26-A (effectiveTo null) i guideRegistry; E2SE7A/27.A finns inte i lib (0 träffar). Probe: 2027-04-01/14/15 ger PRODAT:D:97A:UN:E2SE6A och E2SE7A ger ediel_guide_resolution_missing.'

out = {}
def put(i, utfall, kod='', test='', mot=''):
    out[i] = (utfall, kod, test, mot)

def ejp(i, why, kod=''):
    put(i, 'EJ PRÖVAD', kod, '', why)

# ---------- PRODAT 27A per undertyp ----------
for p in P:
    if p['flik'] != 'PRODAT 27A per undertyp':
        continue
    k = p['kolumner']; var = k.get('Variant', ''); falt = k.get('Fält eller grupp', '')
    base = (k.get('Återanvänd grundregel') or '').split('|')[0].strip()
    rg = k.get('Regelgrund', '')
    S = var in ('Z13S', 'Z14S', 'Z15S', 'Z18S')
    if p['id'].startswith('P27-PF-Z04A-260'):
        put(p['id'], 'SAKNAS I KODEN', 'lib/ediel/rulebook/deadlinePolicy.ts:107; ' + GR, PROBE,
            'Z04A/Z26 för sistahandsleverantör (fält 260 mot område där mottagaren är anvisad/sistahand, 42/260) finns inte; ingen sistahandsroll eller 27.A-profil i koden. ' + NO27[:120])
    elif falt == '312':
        put(p['id'], 'SAKNAS I KODEN', BP + '; ' + VS, PROBE,
            'UNH/S009/0057 ska vara E2SE7A från 2027-04-01. Koden hårdkodar PRODAT:D:97A:UN:E2SE6A och 26-A saknar slutdatum; mottagen E2SE7A ger ediel_guide_resolution_missing.')
    elif S or ('S19' in (p['regel'] or '') and falt == '223'):
        put(p['id'], 'SAKNAS I KODEN', FCP + '; ' + GR, PROBE,
            f'Variant {var or "S"} med S19 (energidelning 27.A) saknas: 0 träffar på S19 i lib; energidelning hålls helt (EDIEL_ENERGY_SHARING_HELD) och ingen E2SE7A-profil finns.')
    elif rg.startswith('27.A'):
        put(p['id'], 'SAKNAS I KODEN', GR + '; ' + BP, PROBE,
            f'27.A-villkor för {var} fält {falt} kräver E2SE7A-profil från 2027-04-01. ' + NO27[:170])
    else:
        put(p['id'], 'SAKNAS I KODEN', GR + '; ' + BP, PROBE,
            f'Fältvillkoret finns för 26.A ({base or "basrad"}) men ingen datumstyrd 27.A/E2SE7A-profil: 26-A saknar slutdatum och E2SE7A kan varken byggas eller tas emot.')

# ---------- Ediel provsteg ----------
tcase = {c['code'].upper(): c for c in TGT['t']}
acase = {c['code'].upper(): c for c in TGT['a']}
AGT_LINES = {'L1':'lib/ediel/testing/agtRegistry.ts:192','L2':'lib/ediel/testing/agtRegistry.ts:228','L3':'lib/ediel/testing/agtRegistry.ts:237','L4':'lib/ediel/testing/agtRegistry.ts:246','L5':'lib/ediel/testing/agtRegistry.ts:255','L7':'lib/ediel/testing/agtRegistry.ts:265','UL1':'lib/ediel/testing/agtRegistry.ts:304','UL2':'lib/ediel/testing/agtRegistry.ts:314','UL3':'lib/ediel/testing/agtRegistry.ts:324','UL4':'lib/ediel/testing/agtRegistry.ts:334','UL6':'lib/ediel/testing/agtRegistry.ts:344'}
def parse_event(h):
    h2 = h.lower()
    outcome = 'positive' if 'positiv' in h2 else ('negative' if 'negativ' in h2 else None)
    m = re.search(r'\b(Z\d\d)', h)
    if 'contrl' in h2 and 'begärs' not in h2.split('contrl')[0][-15:] and ('skickar' in h2 or 'sänd' in h2) and 'contrl' in h2.split('.')[0]:
        fam, code = 'CONTRL', 'CONTRL'
    elif 'aperak' in h2:
        fam, code = 'APERAK', 'APERAK'
    elif 'negativt utilts' in h2 or 'negativ utilts' in h2 or 'utilts-err' in h2:
        fam, code = 'UTILTS_ERR', 'UTILTS_ERR'
    elif 'utilts' in h2:
        mm = re.search(r'(S0\d|E66|E31|E30)', h); fam, code = 'UTILTS', mm.group(1) if mm else None
    elif m:
        fam, code = 'PRODAT', m.group(1)
    else:
        fam, code = None, None
    return fam, code, outcome

for p in P:
    if p['flik'] != 'Ediel provsteg':
        continue
    k = p['kolumner']; role = k['Roll']; pid = k['Prov-ID']; ordn = int(k['Ordning']); rikt = k['Riktning']; h = k['Händelse']
    if role not in ('elhandelsföretag', 'energitjänsteföretag'):
        ejp(p['id'], f'Provsteget gäller rollen {role} ({pid}); utanför Gridex roller DDQ/DGI. Gridex sida av motsvarande flöde prövas i Gridex egna provfall.')
        continue
    if rikt == 'Portal/provsteg':
        ejp(p['id'], f'Manuellt portalsteg ({pid}: starta testfallet i Edielportalen), inget kodbeteende; fallet finns i testregistret.')
        continue
    code = pid.split('-', 1)[1]
    src = 'AGT' if pid.startswith(('AT-', 'UT-')) else 'TGT'
    if code.upper() in acase and src == 'AGT':
        c = acase[code.upper()]; steps = [dict(zip(['no','dir','actor','fam','code'], s)) for s in c['steps']]; stepno = ordn - 1
        kod = AGT_LINES.get(code.upper(), 'lib/ediel/testing/agtRegistry.ts')
    elif code.upper() in tcase:
        c = tcase[code.upper()]; steps = [dict(zip(['no','dir','actor','fam','code','out','req'], s)) for s in c['steps']]
        stepno = ordn - 1 if src == 'AGT' else ordn
        kod = 'lib/ediel/testing/tgtRegistry.part-2.ts' if src == 'AGT' else 'lib/ediel/testing/tgtRegistry.part-3.ts'
    else:
        note = ' TGT 6.0.6 anger 1.1.1 som frivilligt (Svk40).' if code == '1.1.1' else ''
        put(p['id'], 'SAKNAS I KODEN', 'lib/ediel/testing/tgtRegistry.part-3.ts', 'probe: getEdielTgtTestCases', f'Provfall {pid} finns inte i AGT/TGT-registret.' + note)
        continue
    fam, mcode, outc = parse_event(h)
    d = 'outbound' if rikt == 'Ut' else 'inbound'
    def match(s, strict_outcome=True):
        if s['dir'] != d or s['fam'] != fam: return False
        if mcode and s['code'] != mcode and fam not in ('CONTRL','APERAK','UTILTS_ERR'): return False
        if strict_outcome and outc and s.get('out') and s['out'] != outc: return False
        return True
    same = [s for s in steps if s['no'] == stepno]
    if same and match(same[0]) or any(match(s) for s in steps):
        put(p['id'], 'OK', kod, 'probe: getEdielTgtTestCases/EDIEL_AGT_SUPPLIER_2026A_CASES',
            (f'{pid} steg {ordn}: registret förväntar {d} {fam} {mcode or ""} {outc or ""} som källan.' + (' Innehållet (ERC/FTX/STS) prövas inte här, det hör till område E/F.' if k.get('Angivna kontroller i provsteget') else '') + (' Registret anger TGT 6.0.5, källan 6.0.6.' if src=='TGT' else '')).replace('  ', ' '))
    elif any(s['fam'] == fam and (s['code'] == mcode or fam in ('APERAK','CONTRL','UTILTS_ERR')) for s in steps):
        got = [f"{s['no']}:{s['dir']} {s['code']} {s.get('out') or ''}".strip() for s in steps if s['fam'] == fam]
        put(p['id'], 'FEL', kod, 'probe: getEdielTgtTestCases',
            f'{pid} steg {ordn}: källan anger {d} {fam} {mcode or ""} {outc or ""}; registret har {"; ".join(got)}.'.replace('  ', ' '))
    else:
        put(p['id'], 'SAKNAS I KODEN', kod, 'probe: getEdielTgtTestCases', f'{pid} steg {ordn}: registret saknar steget {d} {fam} {mcode or ""}.'.replace('  ', ' '))

# Targeted corrections of provsteg
for i, m in [('R-PRODAT-X-185', 'AGT E5 (Z14V): AGT PRODAT 5.0.2 s. 19 kräver negativt APERAK (portalens data finns inte i produktionen); registret förväntar positiv APERAK (aperakOutcome default positive, tgtRegistry.part-1.ts:875).'),
             ('R-PRODAT-X-189', 'AGT E6 (Z14N): källan kräver negativt APERAK; registret förväntar positiv APERAK (tgtRegistry.part-2.ts:40, part-1.ts:875).')]:
    put(i, 'FEL', 'lib/ediel/testing/tgtRegistry.part-2.ts:30-48', 'probe: getEdielTgtTestCases', m)
for i, c, l in [('R-PRODAT-X-255','2.1.1','1006'),('R-PRODAT-X-258','2.1.2','1057'),('R-PRODAT-X-261','2.1.3','1107')]:
    put(i, 'FEL', f'lib/ediel/testing/tgtRegistry.part-3.ts:{l}', 'probe: getEdielTgtTestCases',
        f'TGT {c}: testaktören TAR EMOT Z06F/Z06G (TGT 6.0.6 §5.2.1). Registret har steg 1 outbound Gridex PRODAT Z06 och väntar inkommande CONTRL/APERAK, alltså fel riktning.')
put('R-PRODAT-X-215', 'FEL', 'lib/ediel/testing/tgtRegistry.part-3.ts:178', 'probe: getEdielTgtTestCases',
    'TGT 1.2.5 (Z04D): källan börjar med mottagning av Z04. Registret har Gridex som sänder Z03 (steg 1) och sänder Z04 (steg 4 outbound) med inkommande kvittenser.')
for i in ('R-UTILTS-X-204', 'R-UTILTS-X-209'):
    put(i, 'SAKNAS I KODEN', 'lib/ediel/testing/tgtRegistry.part-1.ts:892-930', 'probe: getEdielTgtTestCases',
        'AGT UE1/UE2 steg 5: testsystemet skickar APERAK på det negativa UTILTS. Registret har bara 3 steg (E66 in, CONTRL+, UTILTS_ERR) och väntar inget APERAK, till skillnad från UL1–UL6.')

# ---------- övriga flikar ----------
NOA = 'Tvärgående regel vars fältnivå prövas i '
def area(i, a, extra=''):
    ejp(i, NOA + a + '; ingen egen kodpunkt prövad här.' + (' ' + extra if extra else ''))

S = 'SAKNAS I KODEN'
for i in ('MSG-P27-Z13S','MSG-P27-Z14S','MSG-P27-Z15S','MSG-P27-Z18S'):
    put(i, S, FCP + '; ' + GR, PROBE, 'Energidelningsvarianten (S19, E2SE7A från 2027-04-01) finns inte; 0 träffar på S19, energidelning hålls helt och ingen 27.A-profil finns.')
for i in ('R-ALLM-X-001','R-PRODAT-X-001','R-ALLM-X-003','R-Z01-X-001','R-Z13-X-001','R-ALLM-X-004','R-ALLM-X-005','R-ALLM-X-006'):
    ejp(i, 'Övergripande byggordning (Gridex design) utan enskild kontroll; täcks av områdenas fältregler.')
put('R-ALLM-X-002', 'AVVIKELSE MOT GRIDEX-KRAV', 'lib/ediel/rulebook/versionSelector.ts:101-139; ' + BP + '; lib/ediel/ack.ts:876,926', PROBE,
    'Profilval per familj och datum finns i versionSelector, men PRODAT-byggaren och kvittenserna hårdkodar E2SE6A och 26-A saknar slutdatum, så valet styrs inte av datum för PRODAT.')
put('R-ALLM-X-007', S, FCP, 'ediel-future-capability-held.test.ts', 'Daterade anmälnings- och avtalsregler för energidelning från 2027-01-01 och avdrag per kvart/elområde finns inte; energidelning är bara spärrad.')
LU = 'Koden följer det tillfälliga valet: ingen regel är byggd (energidelning hålls helt, ingen sistahandsroll).'
for i in ('FT-07-LUCKA','V48-SE-R-DELEGATION','Z04A-FUTURE-ACTOR','Z04A-P27-INJECTION','V48-U01','V48-U07-LUCKA','V48-U08'):
    put(i, 'LUCKA', FCP, 'ediel-future-capability-held.test.ts', LU)
put('R-ALLM-X-023', 'OK', 'lib/ediel/aperakEngine.ts:321-339', 'ediel-ack-02-prodat-aperak.test.ts', 'DTM+178 (A901) sätts från faktisk mottagningstid messageReceivedAt i normaltid för PRODAT och utelämnas annars. Död dubblett swedishDateTimeFromEdifactUnb i ack.ts:84 används inte.')
for i in ('R-ALLM-X-024','ACK-T-02','ACK-T-03','ACK-D-02','ACK-S-08','R-ALLM-X-025','AIBI15-F03','AIBI15-DIR01','AIBI15-BI01','AIBI15-BI06','AIBI15-DATE01','AIBI15-TYPE02','AIBI15-TYPE04','AIBI15-TYPE04-GRIDEX','V27-E-02','V27-E-03','V27-E-20','V27-E-28','V27-E-29','V27-E-35','V27-E-R03','V27-E-R04','V27-E-R06','V27-E-R07','V27-E-R10','V29-S19-R03','V29-S19-R06'):
    ejp(i, 'Krav från kodflik (transport, AI/BI eller fält 227/310); hör till områdena A/B/C och prövades inte här.')
put('ACK-M-02', 'OK', 'lib/inbound-mail/inboundAckTransportGuard.ts:106', 'ediel-inbound-ack-transport-guard.test.ts:70', 'Saknad avsändarsubadress ger ack_transport_sender_subaddress_mismatch:missing:<väntad>; testet passerar.')
put('ACK-M-03', 'OK', 'lib/inbound-mail/inboundAckTransportGuard.ts:114', '', 'Fel mottagarsubadress ger ack_transport_receiver_subaddress_mismatch:<fått>:<väntad>. Eget test för mottagarsidan saknas.')
put('ACK-S-09', 'OK', 'lib/ediel/sla/ackTimerCompletion.ts:28', 'ediel-sc-039-partial-ack-timer-completion.test.ts:121', 'Negativ teknisk kvittens (CONTRL) ger completion cancelled för applikationstimern; testet passerar.')
put('V29-S19-K02', S, FCP, PROBE, 'Transaktionstypen S19 för Z13–Z18 från 27.A saknas helt (0 träffar på S19 i lib).')
put('V29-S19-K02-LUCKA', 'OK', FCP + '; lib/ediel/rulebook/canonicalEdielPolicy.ts:220', 'ediel-future-capability-held.test.ts', 'En etikett (message_intent/requestedCapability) ger ingen aktivering: assertEdielFutureCapabilityHeld kastar alltid EDIEL_ENERGY_SHARING_HELD.')
put('PV-001', 'FEL', BP + '; ' + GR, PROBE, 'HÄRLEDD. Utgående PRODAT-profil väljs inte från sändningstid: byggaren hårdkodar E2SE6A och 26-A saknar slutdatum, så sändning efter 2027-04-01 får fel profil.')
put('PV-002', S, GR, PROBE, 'Ingen E2SE7A för utgående trafik och inget överlapp där E2SE6A tolkas som föregående profil.')
put('PV-003', 'FEL', BP + '; ' + GR, PROBE, 'HÄRLEDD. Versionsregel per sändning saknas för PRODAT (hårdkodad E2SE6A, 26-A utan slutdatum); omsändning efter 2027-04-01 skulle få 26.A.')
put('PV-004', S, FCP, PROBE, 'CCI++Z13/CAV+S19 för energidelning i Z13–Z18 finns inte (0 träffar på S19).')
put('PV-005', S, FCP, PROBE, 'Z13S/Z14S (217 = Z04, DTM+354:15:806) finns inte; energidelning hålls.')
for i in ('PV-006','PV-007','PV-009','PV-010','PV-012'):
    area(i, 'områdena B–E (fältregel i 26.A)')
ejp('PV-008', 'Ingen sistahands- eller ny affärsroll finns, så profilbytet kan inte aktivera någon; regeln går inte att pröva meningsfullt.')
put('PV-011', S, FCP + '; ' + GR, PROBE, 'Z18S/Z15S med E2SE7A finns inte.')
for i in ('V22-EU-OMF','E34-ESTATE-CONTINUES','E34-ESTATE-CONTACT-AND-MANDATE','E34-CUSTOMER-BANKRUPTCY','E34-SUPPLIER-BANKRUPTCY-SEPARATE','E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR'):
    area(i, 'område C (process/dödsbo/konkurs)')
for i in ('V43-M-F-INPUT-MW','V43-REQ-R03','V43-REQ-R11','V43-REQ-R22','V43-M-EXACT-UNCLASSIFIED-SVAR','V43-M-1MW-SCOPE','V43-M-1MW-SCOPE-SVAR','V43-KANAL-R02','V43-KANAL-R02-SVAR','TS2026-KOL-A','V35-REGEL-07','V35-REGEL-08','V45-B01','V45-B02','V45-B04','V45-B05','V45-B06','V45-B08','V45-I02','V45-I04'):
    area(i, 'område F (UTILTS/mätvärden/produktkatalog)')
for i in ('V43-B11','V43-I09','V45-I01','V45-I05','V46-I06-LUCKA','V46-I07','V13-O07-GRIDEX','V13-O08','R-PRODAT-X-010','R-ALLM-X-064','R-APERAK-X-006','R-ALLM-X-065','Ö-09','Ö-10','R-PRODAT-X-009-LUCKA'):
    ejp(i, 'Gridex bevis- eller verifieringskrav (driftbevis, intyg) som inte är ett kodbeteende.')
for i in [p['id'] for p in P if p['flik'] == 'PRODAT 27A APERAK']:
    put(i, S, ACK + '; lib/ediel/rulebook/versionSelector.ts:45; lib/ediel/rulebook/ackGuidePolicy.ts:20', PROBE,
        'APERAK för PRODAT 27.A (APERAK:D:96A:UN:E2SE7A) finns inte; ack.ts och ackGuidePolicy hårdkodar E2SE6A och versionSelector ger E2SE6A även 2027-04-01.')
area('V13-O06', 'område A (syntaxpar UNOC/ISO 8859-1)')
area('V13-O07', 'område A (AI/BI-listor)')
put('V29-ÖVERGÅNG-01', 'OK', 'lib/ediel/rulebook/versionSelector.ts:101-139; ' + GR, PROBE, 'Referensdag 2026-12-31 ger 26.A, E2SE6A och ingen tvåveckorsregel (previousGuideGraceActive false).')
for i, d in (('V29-ÖVERGÅNG-02','2027-01-01'),('V29-ÖVERGÅNG-03','2027-03-31')):
    put(i, 'OK', 'lib/ediel/rulebook/versionSelector.ts:101-139; ' + GR, PROBE, f'Referensdag {d} ger 26.A/E2SE6A utan tvåveckorsregel. S17 för energidelning går inte att använda eftersom energidelning hålls (se N27-05).')
for i in ('V29-ÖVERGÅNG-04','V29-ÖVERGÅNG-05','V29-ÖVERGÅNG-06'):
    put(i, S, GR + '; lib/ediel/rulebook/guideRegistry.ts:278-317', PROBE, 'Referensdagen ska ge 27.A/E2SE7A/S19 (04 och 05 även 26.A inom tvåveckorsfönstret). Koden ger 26.A/E2SE6A utan fönster eftersom ingen efterföljande PRODAT-guide finns.')
area('DGI-END-PERMISSION-STOP', 'område D (tillstånd)')
area('DGI-END-WIRE-TIMES', 'område D (Z18/Z15-tider)')

# Beslut 2026-12-05
for i in ('1a1','1a2','1a4','1a5','D7','D15'):
    ejp(i, 'Verksamhetsbeslut om roller, ombud, BRP eller bilaterala alternativ per bolag; spänner över tenant-, ombuds- och aktiveringsdata. Delar finns (23-DDQ/23-DGI i prodatApplicationReference.ts:13; 92825 spärras i agtEngine.ts:227), helheten är inte prövad.')
for i in ('1a3','1a6','D1','D4','D5','D6','J1','J2'):
    ejp(i, 'Gridex organisations-, test- eller dataskyddskrav; inte prövat mot kod här.')
for i in ('ED-ANM-01','ED-ANM-02','ED-ANM-03','ED-ANM-04','ED-ANM-05'):
    put(i, S, FCP, 'ediel-future-capability-held.test.ts', 'Mottagning, granskning, register och avdragsberäkning för anmälningar om energidelning från 2027-01-01 finns inte; koden har bara en spärr för energidelning.')
area('D2', 'område A (CONTRL)')
area('D3', 'område F (tid/upplösning)')
area('D8', 'område A (teckenomvandling)')
put('D9', 'FEL MOT BESLUT', BP + '; lib/ediel/ack.ts:876,926; ' + GR, PROBE + '; ediel-guide-transition-selection.test.ts',
    'Beslut D9: profil versionsstyrs per giltighet med två veckors övergång. UTILTS gör det (25-A-5 med 25-A-3 2026-10-01–14), men PRODAT- och APERAK-profilen är hårdkodad E2SE6A och 26-A saknar slutdatum.')
for i in ('D10','Svk3'):
    put(i, 'OK', 'lib/ediel/prodat/prodatRegisterGroups.ts:48; lib/ediel/prodat/prodatAckMessageFunction.ts:27-31', 'ediel-ack-02-prodat-aperak.test.ts', 'HÄRLEDD. Bruten eller felstartad LIN/314-sekvens ger global_sequence_must_increment_from_one och BGM/1225 = 27 för hela meddelandet; A905 Sekvensnummer i prodatAperakText.ts:9.')
put('VF-14', 'OK', 'lib/ediel/prodat/prodatRegisterGroups.ts:48', 'ediel-ack-02-prodat-aperak.test.ts; ediel-received-z04h-structural-field-rejection.test.ts:325', 'Testkrav för LIN-löpnummer finns, bland annat Sekvensnummer saknas och Felaktigt Sekvensnummer. Lucka, fel ordning och start 2 är inte vart och ett eget test.')
for i, s in [('D11','tre veckor från att Z13 inkom, godkännandetid ur fält 326'),('E12','treveckorsregeln för alla Z13'),('Svk18','tre veckor från Z13 och spärr för ny Z13 inom fristen')]:
    put(i, S if i != 'D11' and i != 'E12' else S, 'lib/ediel/prodat/parser.ts:175; lib/ediel/rulebook/deadlinePolicy.ts:140', '', f'Ingen kontroll av {s}. Fält 326 tolkas (permissionTimestamp) men jämförs aldrig; deadlinePolicy har bara nätets 21 dagar för Z14.')
for i in ('D12','E1','E9','E10','E26','E49','Svk12','R-Z09F-X-001','R-Z09F-X-001-LUCKA','R-Z09F-X-001-SVAR'):
    area(i, 'område C (byte, korrelation, omsändning)')
for i in ('D13','E13','E14','E15','E17','E31','E32','E33','E34','E35','E37','E38','E41','E42','Svk22','Svk25','Svk26','Svk27','Svk28','Svk29','Svk30','Svk30-LUCKA','Svk31','VF-04','VF-05','VF-06','VF-07','VF-08','VF-11','VF-12','Svk-TD24','U-DUBB-01','EDI-D-043','E36','E51','Svk24'):
    area(i, 'område F (UTILTS, ERR och APERAK för UTILTS)')
for i in ('E2','E3','E5','E6','E24','E27','E28','Svk1','Svk2','Svk4','Svk7','Svk8','Svk10','Svk14','Svk36','U-APERAK-01','R-PRODAT-X-009-SVAR'):
    area(i, 'område E (APERAK för PRODAT)')
for i in ('E11','E25','E43','E47','E53','Svk9','Svk9-SVAR','Svk11','Svk33-LUCKA','Svk33-SVAR','Svk33-SVAR2','Svk33-SVAR3','Svk34','Svk35','VF-01','VF-10','VF-13','E54'):
    area(i, 'område A (kuvert, CONTRL, transport, certifikat)')
for i in ('E19','E20','E22','E29','E30','Svk6','Svk17','VF-02','VF-03','VF-09','E50','Svk21','J3','Q-D-04'):
    area(i, 'område D (tillstånd Z13–Z18)')
put('E4', 'OK', 'lib/ediel/aperakEngine.ts:321-339', 'ediel-ack-02-prodat-aperak.test.ts', 'Beslut E4: DTM+178 skickas i PRODAT-APERAK när messageReceivedAt finns, i normaltid. Utelämnas för UTILTS.')
put('E52', 'EJ PRÖVAD', '', '', NOA + 'område B (NAD+IT 235/236); ingen egen kodpunkt prövad här.')
put('R-UTILTS-531-001', 'FEL MOT BESLUT', 'lib/ediel/utilts/utiltsErrorReason.ts:21-30; lib/ediel/core/receivedUtiltsFunctionalValidationV2.ts:7-8', '',
    'Beslut E7 kräver fast ordning E55, E10, E49, E29, E50, E73, E61, E62, E51, E87, E98/E97/E90, E14 och en 531 per transaktion. Koden har en annan ordning (8 orsaker, utan E55/E73/E61/E51/E14) och V2 bär flera felkoder per transaktion.')
put('R-ALLM-X-063', 'OK', 'lib/ediel/sla/createAckTimers.ts:25-37; lib/ediel/specRegistry.ts:49', 'ediel-sc-039-partial-ack-timer-completion.test.ts', 'Beslut E8: CONTRL och APERAK förfaller 30 min från message_received_at (lokal ankomst); osäker startpunkt markeras. Gruppering och Svk22 är inte prövade.')
put('E16', 'FEL MOT BESLUT', 'lib/ediel/rulebook/utiltsApplicationReference.ts:22-27', 'ediel-u-06-request-application-reference.test.ts:10',
    'Beslut E16: E31-T till DDQ/DGI ska avvisas med 42/311. Koden har 23-DDQ-E31-T (och 23-DDK/DDX-E31-T) som giltig statisk BPI, och testet använder 23-DDQ-E31-T som giltigt mål.')
put('E18', S, 'lib/ediel/permissions/z15HandleTermination.ts', '', 'Beslut E18: larm när ingen Z15 kommit efter passerad F327 i egen Z18. Ingen sådan bevakning hittades (git grep på Z18/Z15/F327 och larm).')
put('E21', S, GR, PROBE, 'Beslut E21: Z14 i E2SE7A som svar på Z13 i E2SE6A, med mottagning av E2SE6A 2027-04-01–14. E2SE7A finns inte och PRODAT har inget övergångsfönster.')
for i in ('E23','Svk38'):
    put(i, S, 'lib/ediel/rulebook/deadlinePolicy.ts:101', '', 'HÄRLEDD. Från 2027-01-01 ska Z04L komma inom 24 h från Z03L. deadlinePolicy har bara 3 kalenderdagar (Handbok 26A) utan datumstyrning.')
for i in ('E23-GRIDEX','Svk38-GRIDEX'):
    put(i, S, 'lib/ediel/rulebook/deadlinePolicy.ts:101; lib/ediel/businessExpectations.ts:37-40', '', 'Ingen bevakning av 24-timmarsfristen i löpande timmar från egen Z03L-sändning. Förväntan räknas i 3 kalenderdagar.')
for i in ('V46-I02','V46-I03'):
    put(i, S, 'lib/ediel/rulebook/deadlinePolicy.ts:101', '', 'Beslut F-016: 24-timmarskravet från 2026-12-31 (EU 2026/855 art. 3) och Z04L inom 24 h från 2027-01-01. Koden har bara 3 kalenderdagar utan giltighetsdatum.')
for i in ('V46-I02-SVAR','V46-I03-SVAR'):
    put(i, S, 'lib/ediel/rulebook/deadlinePolicy.ts:101', '', 'HÄRLEDD. 24 h för steg 1.13–1.19 från 2026-12-31 finns inte; frister är odaterade 26A-värden.')
put('N27-01', S, 'lib/ediel/rulebook/deadlinePolicy.ts:101', '', 'Ingen mappning av bytesflödet mot steg 1.13–1.19 i EU 2026/855 och ingen frist som gäller från 2026-12-31.')
for i, s in (('D14','tre vardagars påtal efter 30 min'),('E39','gemensam bevakning med D14'),('E40','fem vardagar som intern påminnelse för E73/E74'),('E46','en kalenderdags intern marginal före Z03-fristen')):
    put(i, S, 'lib/ediel/sla/createAckTimers.ts:25-37', '', f'Gridex krav ({s}) finns inte; bara 30-minuterstimrar med varning vid −10/−5 min.')
put('E44', 'OK', 'lib/ediel/sla/createAckTimers.ts:35-36', 'ediel-sc-039-partial-ack-timer-completion.test.ts', 'criticalAt = förfallotid − 5 min, dvs. 25 min efter ankomst; checkAckDeadlines sätter status critical.')
put('E45', 'AVVIKELSE MOT GRIDEX-KRAV', 'lib/ediel/sla/createAckTimers.ts:35-36', '', 'Förlarm och larm finns för kvittenser, men förlarmet är fast (−10/−5 min) och inte konfigurerbart per frist.')
put('E48', 'FEL MOT BESLUT', 'lib/ediel/classify.ts:165-168; lib/ediel/transport/index.part-1.ts:224-226', '', 'Beslut E48: egna MIME-filnamn ska bara ha A–Z, a–z, -, _ och punkt. inferEdielFileName ger t.ex. outbound_PRODAT_Z03_20261206T120000.edi med siffror, och sanitizeMimeToken tillåter 0–9.')
put('Svk5', S, 'lib/ediel/rulebook/deadlinePolicy.ts:107', '', 'Z04A som sistahandsundantag från 2027-07-01 och 42/260 finns inte; Z04A hanteras bara som anvisning utan datumgräns.')
put('Svk13', 'FEL', GR + '; ' + BP, PROBE, 'HÄRLEDD. E2SE6A godtas utan slut och E2SE7A saknas. E2SE5A ger ediel_guide_resolution_missing (exception), inte belagt som BGM 27 + 42/312.')
put('R2-VERSION', 'FEL', GR, PROBE, 'Hänvisar till Svk13: versionsfönstret 26.A t.o.m. 2027-03-31 + 14 dagar och 27.A finns inte i koden.')
ejp('Svk15', 'Delvis: 23-DGI-PRODAT för Z13–Z18 finns (prodatApplicationReference.ts:13) men E2SE7A saknas, och gasavgränsning och 42/311–312 är inte prövade här.')
put('Svk16', 'EJ PRÖVAD', 'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts:62', '', 'L654Q finns i produktkatalogen; tröskeln > 50 MW är inte prövad (område F).')
for i, s in (('Svk19','Z13S–Z18S med S19 och E2SE7A från 2027-04-01'),('Svk20','Z13S med CCI++Z04/CAV+Z04 och krav på CAV+Z04/DTM+354:15:806 i Z14S'),('Q16','Z18S/Z15S med S19 och E2SE7A')):
    put(i, S, FCP + '; ' + GR, PROBE, f'{s} finns inte; 0 träffar på S19 och energidelning hålls.')
put('Svk23', S, 'lib/ediel/rulebook/utiltsAckPolicy.ts', '', 'Mottagna svar med fältnummer 264a ska godtas. 0 träffar på 264a i lib/__tests__. Sändning av 264 är inte prövad här (område F).')
put('Svk32', 'OK', 'lib/ediel/core/edifactEnvelopeCodec.ts:146-147', 'ediel-tgt-unb-service-positions.test.ts:41', 'UNB/0035 utelämnas i produktion och är 1 i test. Inkommande miljö styrs av brevlådan, inte av 0035.')
put('Svk33', 'OK', 'lib/ediel/core/edifactEnvelopeCodec.ts:237; lib/ediel/core/una.ts:18', 'ediel-ack-01-contrl.test.ts', "Varje utgående utbyte får UNA:+.? ' först.")
put('Svk40', 'OK', 'lib/ediel/testing/tgtRegistry.part-3.ts', 'probe: getEdielTgtTestCases', 'TGT 3.1.1 (Z05) finns i registret; 1.1.1 (Z01LK) saknas, vilket är tillåtet eftersom det är frivilligt. Registret anger TGT 6.0.5, inte 6.0.6.')
put('Ei1', 'OK', 'lib/ediel/prodat/prodatIncomingReportingPurpose.ts:32-34', 'ediel-esco-03-05-permission-responses.test.ts', 'Fält 323 godtar bara B71–B76 och annat ger blockerande PRODAT_REPORTING_PURPOSE_INVALID. Ingen sjunde kod. Gäller 26.A; 27.A-profilen saknas.')
put('Q14', 'OK', 'lib/ediel/prodat/prodatIncomingReportingPurpose.ts:32-34', 'ediel-esco-03-05-permission-responses.test.ts', 'Fält 323 tar bara B71–B76.')
put('Q13', 'OK', 'lib/ediel/rulebook/prodatApplicationReference.ts:13-15', 'ediel-at-z04c-supplier-profile.test.ts', 'metering_access ger 23-DGI-PRODAT och övriga processgrupper 23-DDQ-PRODAT; fel BPI vägras av policyn.')
ejp('Ei2', 'Kalenderregler (lib/ediel/calendar) med helgflytt enligt lag 1930:173; prövas i område C.')
put('Ei3', S, 'lib/ediel/sla/createAckTimers.ts:25-37', '', 'Kvittenskravet 30 min finns, men påtal inom tre vardagar efter utebliven kvittens (intern bevakning från dokumenterad sändning) finns inte.')
for i in ('Ei4','Ei5','Ei6','EDI-D-075','BFNAR-53','EIFS26-8-05','N27-07','N27-08','N27-14','N27-15','N27-16','N27-17','Svk37','Svk39','V13','V46-I04','V46-I04-LUCKA','V46-I06'):
    ejp(i, 'Lag-, föreskrifts- eller avtalskrav (EIFS, elmarknadslagen, EDI-avtal, bokföring) utanför Ediel-meddelandena; prövades inte mot kod här.')
put('N27-04', 'OK', FCP + '; lib/ediel/rulebook/guideRegistry.ts:15-23', 'ediel-future-capability-held.test.ts', 'Energidelningsflöden är spärrade för alla bolag (activation held; aktiveringsbevis krävs). Därmed spärras också bolag utan godkännande.')
put('N27-05', S, FCP, 'ediel-future-capability-held.test.ts', 'HÄRLEDD. Energidelning med S17/E2SE6A 2027-01-01–03-31 och egen märkning av energidelningsärenden finns inte; koden spärrar energidelning helt.')
put('N27-11', 'FEL', GR + '; ' + BP + '; ' + ACK, PROBE, 'PRODAT och PRODAT-APERAK ska ha E2SE7A från 2027-04-01 och E2SE6A tas emot t.o.m. 2027-04-14. Koden sänder och godtar E2SE6A utan slutdatum och saknar E2SE7A.')
put('V01', S, GR, '', 'Ingen versionering av mätföreskrift efter mättid (före/efter 2025-06-01) hittades; bara Ediel-guiderna är daterade.')
put('V02', 'FEL', 'lib/ediel/rulebook/guideRegistry.ts:128-141; lib/ediel/rulebook/prodatRulebook.ts:61-66', PROBE,
    'Profilen på tråden är rätt (PRODAT och APERAK E2SE6A), men koden är bunden till 26.A revision 3 (dokument 260630, 140 s.) och inte till r4 från 2026-11-04 som regeln kräver.')
put('V03', S, GR + '; ' + BP, PROBE, '27.A r1/E2SE7A för utgående svensk el från 2027-04-01 och APERAK:D:96A:UN:E2SE7A finns inte.')
put('V04', S, 'lib/ediel/rulebook/guideRegistry.ts:278-317', PROBE + '; ediel-accepted-guide-package.test.ts', 'Tvåveckorsmekanismen finns och fungerar för UTILTS (2026-10-01–14), men för PRODAT finns ingen efterföljare och 1–14 april 2027 ger inget fönster.')
ejp('V05', 'Ingen separat omsändningsväg som väljer version hittades; PRODAT har bara en version. Prövas när 27.A finns.')
ejp('V06', 'Gas (16.B/E2SE6B) ligger utanför avgränsningen. Koden har E2SE6B i prodatGasApplicability.ts:100 och edifactReferenceConstraints.ts:20.')
put('V07', 'OK', 'lib/ediel/rulebook/guideRegistry.ts:113-127; lib/ediel/rulebook/versionSelector.ts:65,69', 'ediel-utilts-25a5-governance.test.ts; ' + PROBE, '25-A-5 gäller från 2026-10-01 med E5SE5A, och valet görs på datum och association (25-A-4 ersatt). APERAK blir APERAK:D:04A:UN:E5SE5A.')
area('V09', 'område A (CONTRL UCI/0083)')
put('V10', 'OK', 'lib/ediel/rulebook/versionSelector.ts:43-48,62-67; lib/ediel/rulebook/validator.ts:276-289', 'ediel-sc-042-aperak-family-separation.test.ts', 'APERAK-profilen väljs från originalets familj (PRODAT ger E2SE6A, UTILTS ger E5SE5A); okänd familj stoppas.')
put('V12', S, FCP, PROBE, 'Z13S/S19 för energidelning finns inte.')
put('V14', S, 'lib/ediel/rulebook/deadlinePolicy.ts:107', '', 'Ingen hantering av övertagande vid bristande balansansvar eller leverans på begäran från 2027-07-01 (sistahandsleverantör).')
ejp('V15', 'Certifikatlivslängd 2/5 år och beställning två veckor före utgång; prövas i område A (lib/ediel/certificates).')
ejp('V15-GRIDEX', 'Certifikatbindning; prövas i område A.')
ejp('V16', 'AI/BI-listans format Ver20140401 finns som profil (guideRegistry.ts:345-349); fältvalideringen i aiList.ts är inte prövad här.')
put('V31-AV', S, GR, PROBE, 'Kombinationerna finns i 26.A (prodatSubtypeRegistry), men ingen 27.A-profil från 2027-04-01.')
put('V34-UTILTS', 'OK', 'lib/ediel/rulebook/utiltsApplicationReference.ts:46-51; lib/ediel/profiles/messageProfileCatalog.ts:152', '', 'E74 riktas mot E31/S03. S06 finns bara som begärantyp med manuell granskning.')
put('R-PRODAT-X-009', 'OK', 'lib/ediel/rulebook/ackGuidePolicy.ts:20', 'ediel-ack-02-prodat-aperak.test.ts', 'PRODAT-APERAK-policyn har legalQualifier 160 och legalAgency SVK för NAD+FR/NAD+DO.')
ejp('R-Z09F-X-001-GRIDEX', 'Gridex krav på teckenkodning och radslut för AI/BI-läsning; prövas i område A.')
ejp('A7-06', 'Prov TS-R044 (batterilager L652Q/L653Q); regeln hör till område F och provet kördes inte.')

# ---------- write ----------
missing = [p['id'] for p in P if p['id'] not in out]
if missing:
    print('MISSING', len(missing), missing[:50]); sys.exit(1)
def clean(s): return re.sub(r'[\t\r\n]+', ' ', s or '').strip()
with open(JMF + '/ut_G.tsv', 'w', encoding='utf-8') as f:
    f.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
    for p in P:
        u, k, t, m = out[p['id']]
        f.write('\t'.join([p['id'], p['sakerhet'], u, clean(k), clean(t), clean(m)[:330]]) + '\n')
c = collections.Counter(v[0] for v in out.values())
print(len(out), dict(c))
cs = collections.Counter((p['sakerhet'], out[p['id']][0]) for p in P)
for kk, vv in sorted(cs.items()): print(kk, vv)
