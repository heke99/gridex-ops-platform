import gzip, json, re, collections, sys
BASE = '<JMF>'
R = [json.loads(l) for l in gzip.open(BASE + '/omrade_E.jsonl.gz', 'rt', encoding='utf-8')]

K = {
 'bgm': 'lib/ediel/prodat/prodatAckMessageFunction.ts:24-83; lib/ediel/aperakEngine.ts:317',
 'dtm137': 'lib/ediel/aperakEngine.ts:121-134,318',
 'dtm178': 'lib/ediel/aperakEngine.ts:321-339',
 'acw': 'lib/ediel/aperakEngine.ts:280-286,348',
 'nad': 'lib/ediel/aperakEngine.ts:342-351; lib/ediel/core/originalAckPartyIdentities.ts:58-61',
 'erc': 'lib/ediel/aperakEngine.ts:404-410',
 'ftx': 'lib/ediel/aperakEngine.ts:406-410; lib/ediel/rulebook/ackGuidePolicy.ts:210-221',
 'rff': 'lib/ediel/aperakEngine.ts:426-442',
 'proj': 'lib/ediel/prodat/prodatDiagnosticProjection.ts:30-35; lib/ediel/prodat/prodatAperakText.ts:51-77',
 'guide': 'lib/ediel/rulebook/ackGuidePolicy.ts:20,205-230',
 'unh': 'lib/ediel/ack.ts:870-877; lib/ediel/core/edifactEnvelopeCodec.ts:170-176',
 'unt': 'lib/ediel/core/edifactEnvelopeCodec.ts:175',
 'unb26': 'lib/ediel/ack.ts:815-823',
 'common311': 'lib/ediel/ack/prodatCommonHeaderRejectionAuthority.ts; lib/ediel/ack.ts:818-823',
 'u_bgm': 'lib/ediel/aperakEngine.ts:276,302',
 'u_dtm': 'lib/ediel/aperakEngine.ts:304-305',
 'u_doc': 'lib/ediel/aperakEngine.ts:306-309',
 'u_nad': 'lib/ediel/aperakEngine.ts:310-314,473-490',
 'u_erc': 'lib/ediel/aperakEngine.ts:360-364,404-410',
 'u_rff': 'lib/ediel/aperakEngine.ts:412-423',
 'u_unh': 'lib/ediel/ack.ts:873-876',
 'u_hdr': 'lib/ediel/utilts/headerGuide.ts:15-229',
 'u_fm': 'lib/ediel/rulebook/utiltsFieldMatrix.ts:59-125',
 'dup': 'lib/ediel/inbound/duplicateResponses.ts:58-70',
 'sla': 'lib/ediel/specRegistry.ts:49; lib/ediel/sla/createAckTimers.ts:25-40; lib/ediel/core/ackPolicy.ts:133-144',
 'life': 'lib/ediel/decisionEngine.ts:502-549; lib/ediel/flows/receivedProdatStructuralAcks.ts:33-36',
 'aibi': 'lib/ediel/aiListFormat.ts:27-55',
 'aiout': 'lib/ediel/aiListFormat.ts:59-66',
 'hdr': 'lib/ediel/prodat/prodatHeaderDateRejection.ts:31-36',
 'seq': 'lib/ediel/prodat/prodatAckMessageFunction.ts:24-34,70-83',
 'r223': 'lib/ediel/core/runtimeDecision.ts:540-543; lib/ediel/prodat/prodatTransactionReason.ts',
 'noack': 'lib/ediel/ack.ts:241-255',
 'z09d': 'lib/ediel/rulebook/prodatDateEventPolicy.ts:57',
 'mixed': 'lib/ediel/flows/receivedProdatStructuralAcks.ts:47-66; lib/ediel/aperakEngine.ts:385-402',
 'contrl': 'lib/ediel/contrlEngine.ts; lib/ediel/rulebook/ackGuidePolicy.ts:22,163-175',
 'inb': 'lib/ediel/ack/inboundAckOutcome.ts:38-60',
 'ver': 'lib/ediel/ack.ts:876,926 (E2SE6A hårdkodad; ingen E2SE7A i lib)',
 'build': 'lib/ediel/prodat/buildProdat.ts:177',
 'qual': 'lib/ediel/ack.ts:772-775',
 'ailist': 'lib/ediel/aiList.ts:144-147',
 'recon': 'lib/ediel/aiBiImportParser.ts:30-64',
 'dist': 'lib/ediel/rulebook/canonicalEdielFacade.ts (ingen DELFOR/MSCONS-APERAK; bara familjeigenkänning i lib/ediel/core/canonicalMessage.ts:101-103)',
}
T = {
 'ack02': '__tests__/ediel-ack-02-prodat-aperak.test.ts',
 'ack03': '__tests__/ediel-ack-03-10-aperak-structure.test.ts',
 'text': '__tests__/ediel-prodat-aperak-text.test.ts',
 'textev': '__tests__/ediel-prodat-aperak-text-evidence.test.ts',
 'u45': '__tests__/ediel-ack-04-05-utilts-ack.test.ts',
 'common': '__tests__/ediel-prodat-common-header-rejection.test.ts',
 'aibi': '__tests__/ediel-ai-bi-inbound-registration.test.ts',
 'cutoff': '__tests__/ediel-utilts-runtime-cutoff.test.ts',
 'inb': '__tests__/ediel-prodat-aperak-acw-match.test.ts; __tests__/ediel-prodat-aperak-inbound-consumer.test.ts',
 'timer': '__tests__/ediel-inbound-ack-timers.test.ts',
 'guard': '__tests__/ack-negative-latest-send-guard-sql.test.ts; __tests__/ediel-outbound-ack-original-dedupe.test.ts',
 'z15': '__tests__/ediel-at-z15v-esco-profile.test.ts',
 'contrl': '__tests__/ediel-ack-01-contrl.test.ts',
 'sond': 'granskningens sond (resolveCanonicalRuntimeDecision + buildAperakDraft)',
 'sondai': 'granskningens sond (parseAiBiTechnicalFile)',
 'sondu': 'granskningens sond (UTILTS NAD+BY via resolveCanonicalRuntimeDecision)',
 'none': '',
}

out = {}
def put(i, utfall, kod, test, mot):
    out[i] = (utfall, kod, test, mot)

def ok(i, kod, test, mot): put(i, 'OK', K.get(kod, kod), T.get(test, test), mot)
def ej(i, mot, kod='', test='none'): put(i, 'EJ PRÖVAD', K.get(kod, kod), T.get(test, test), mot)
def saknas(i, kod, mot, test='none'): put(i, 'SAKNAS I KODEN', K.get(kod, kod), T.get(test, test), mot)
def fel(i, kod, test, mot): put(i, 'FEL', K.get(kod, kod), T.get(test, test), mot)

idx = {r['id']: i for i, r in enumerate(R)}
def I(x): return idx[x]

# ---------- Gemensamma motiveringar ----------
M_DST = ('DTM+137 byggs med Europe/Stockholm (sommartid +02) medan DTM+178 och PRODAT-tider i övrigt är fast UTC+01; '
         'REV4-P-02 (P 26.A r4 §2.6 s.45) kräver svenskt fast UTC+01. Felet syns bara sommartid. Härledd bedömning.')
M_DOC = ('DOC byggs alltid som <kod>:SVK:260; U §5.5 s.114-115 och U-DE-115-29 kräver 1131=SVK bara för S01-S07 '
         '(ex. DOC+E66::260+12345). Sond: E66-original gav DOC+E66:SVK:260.')
M_A509B = ('Beslut E38: ogiltigt 509 ska inte återges i svarshuvudet. Sond: original med NAD+BY gav APERAK med NAD+BY '
           '(utiltsSubordinateRoles kopierar varje NAD utan part-id). ERC 42/509 INCORRECT DATA BY i sig är rätt.')
M_208 = ('Ingen kontroll att NAD+DO (fält 208) är egen juridisk identitet; sond: Z10 med NAD+DO=99999 gav positiv APERAK. '
         'Ingen gren för negativ APERAK 42/208 vid fel mottagare hittad (git grep).')
M_A05 = ('Ingen DELFOR/MSCONS-APERAK (A 05.B.5) i koden; bara familjeigenkänning. Om DELFOR/MSCONS inte ingår i Gridex roll '
         'bör raden flyttas utanför avgränsningen.')
M_AIN = ('Nätföretagets AI-detaljfält 12-17 kontrolleras inte vid mottagning (bara 11, 18, 19); sond: AI med tomt mätarnummer '
         'och Z99/X/Z77 i 13/15/16 godtogs. Elhandlarens tomma fält kontrolleras vid sändning (aiListFormat.ts:64).')
M_PAD = ('Huvud med avslutande semikolon (källans illustration, REV4-P-12) avvisas: parsern kräver exakt 10 fält. '
         'Sond: "...;Ver20140401;" gav ai_list_header_invalid.')
M_205 = ('Mottaget PRODAT med 205 i framtiden (2099) godtas; prodatHeaderDateRejection kontrollerar bara format. '
         'Bilaga 4 s.122: "ej framåt i tiden". Sond Z10.')
M_313 = ('Utelämnat 313 (BGM/4343) ger BGM 27 med ERC 41/313 (sond Z10). Raden anger T 24.A r7 §2.2: utelämnad begäran ska '
         'inte behandlas som fel. Källkonflikt med Bilaga 4 s.122; koden följer Bilaga 4.')
M_227 = ('A905 byggs som "Felaktigt Kund-id <värde>" (versalt K, test ediel-prodat-aperak-text "Felaktigt Kund-id BAD"); '
         'raden kräver "Felaktigt kund-id" vid sändning (TGT 4.3.5 s.63).')
M_SEQ = 'Sond: LIN börjar på 2 resp. lucka 1,3 gav BGM+++27, ERC 42, FTX 314 "Felaktigt Sekvensnummer <värde>", RFF Z07/LI.'
M_GEN = ('Kvittensformen (ERC 41/42, A904 = fältnr, A905 "<namn> saknas"/"Felaktigt <namn> <värde>", 260) byggs generiskt ur '
         'typad diagnos; fältdetekteringen per undertyp prövas i område B/C/D.')
M_SVK7A = 'Ingen E2SE7A/27.A-profil i lib (git grep E2SE7A tomt); E2SE6A hårdkodad på 56 ställen.'

# ---------- Fältkatalog ----------
ok(I('FK-AP-PRODAT-A204'), 'bgm', 'ack02', 'BGM+++34 vid bearbetat, 27 vid helavvisning (314, huvudfält 202/204/313/205/206/311). Sond: 314-fel gav 27.')
fel(I('FK-AP-PRODAT-A205'), 'dtm137', 'ack02', M_DST)
ok(I('FK-AP-PRODAT-A901'), 'dtm178', 'ack02', 'DTM+178 = faktisk mottagning (message_received_at) i fast UTC+01, format 203; utelämnas om okänd.')
ok(I('FK-AP-PRODAT-A255'), 'acw', 'ack02', 'RFF+ACW = originalets BGM/1004; saknas identifierbart 203 stoppas kvittensen (ingen ersättningsreferens).')
ok(I('FK-AP-PRODAT-A207'), 'nad', 'ack02', 'NAD+FR = originalets juridiska mottagare (NAD+DO) med 160:SVK och landskod; guide kontrollerar 160/SVK/landskod.')
ok(I('FK-AP-PRODAT-A208'), 'nad', 'ack02', 'NAD+DO = originalets NAD+FR med 160:SVK och landskod.')
ok(I('FK-AP-PRODAT-A209'), 'rff', 'ack02', 'RFF+Z07 återger originalets 209 när det finns; guide kräver högst 25 tecken (ackGuidePolicy.ts:229).')
ok(I('FK-AP-PRODAT-A226'), 'rff', 'ack02', 'RFF+LI alltid i positivt (krav i aperakEngine.ts:366-371), i negativt när originalet har 226.')
ok(I('FK-AP-PRODAT-A902'), 'erc', 'ack02', 'ERC+<kod>::260; tillåtna 100/40/41/42 (ackGuidePolicy.ts:20,207).')
ok(I('FK-AP-PRODAT-A903'), 'ftx', 'ack02', 'Vid ERC 40 krävs A903 med föreskriven text och 3055=260 (ackGuidePolicy.ts:214-216). Vilka A903-koder som faktiskt genereras: se A903-raderna.')
ok(I('FK-AP-PRODAT-A904'), 'proj', 'ack02', 'Huvudvägen sätter A904 = fältnr vid 41/42 (prodatDiagnosticProjection.ts:33). OBS: parallell spårmotor decisionEngine.ts:210-216 saknar A904 (visas bara i beslutsspår).')
ok(I('FK-AP-PRODAT-A905'), 'proj', 'text', 'OK/"<namn> saknas"/"Felaktigt <namn> <värde>"/A903-text, med kundid=<227> när 209/226 saknas. Undantag: "Kund-id"-versal, se 227-42-raderna.')
ok(I('FK-AP-PRODAT-UNB0026'), 'common311', 'common', 'Svarets UNB/0026 = originalets 0026; vid fel/saknat 311 används förväntad kod via common-header-auktoriteten.')
ok(I('FK-AP-PRODAT-UNH0057'), 'unh', 'ack02', 'APERAK:D:96A:UN:E2SE6A för 26.A. (E2SE7A från 2027-04-01 saknas, se versionsrader.)')
ok(I('MSG-P-APERAK'), 'bgm', 'ack02', 'E2SE6A/D.96A, BGM 27/34, svar till originalets avsändare (omvänd UNB, juridiska NAD).')
ok(I('MSG-U-APERAK'), 'u_bgm', 'u45', 'E5SE5A/D.04A, BGM 312/313, 1225=9, ingen 4343, separata positiva/negativa APERAK.')

# ---------- AI/BI ----------
def aibi_row(i, r):
    t = r['regel']; rid = r['id']
    if rid in ('AB-H10-AI', 'AB-H10-BI', 'AB-D21-BI', 'AI14-REGEL-AVGRÄNSNING'):
        return fel(i, 'aibi', 'sondai', M_PAD)
    if rid in ('AB-D06-BI', 'AI14-BI-N-D06', 'AI14-REGEL-NÄTSTRUKTUR'):
        return saknas(i, 'aibi', 'BI-detalj 6 (ny kodlista 9/89) kontrolleras inte när detalj 5 anges; sond: BI med nytt anl.id och kodlista X godtogs.', 'sondai')
    m = re.search(r'(?:Kolumn: |Detalj |Position: D)(\d+)', t)
    posD = None
    if 'Posttyp: Detalj' in t or 'Fält Detalj' in t or 'Position: D' in t:
        mm = re.search(r'Kolumn: (\d+)', t) or re.search(r'Detalj (\d+)', t) or re.search(r'Position: D(\d+)', t)
        posD = int(mm.group(1)) if mm else None
    netw = ('-AI-N-' in rid) or rid.startswith('AB-D1') or rid.startswith('R-')
    if posD in (12, 13, 14, 15, 16, 17):
        # natforetagets obligatoriska falt
        if '-AI-EH-' in rid or '-BI-' in rid:
            return ok(i, 'aiout' if '-AI-EH-' in rid else 'aibi', 'aibi', 'Tomt fält kontrolleras (sändning: aiListFormat.ts:64; BI: :50).')
        return saknas(i, 'aibi', M_AIN, 'sondai')
    if rid == 'AI14-REGEL-UTSÖKNING':
        return ej(i, 'Täckningskontroll av månadsdelade AI-filer mot begäran hittades inte och kunde inte avgöras i tiden.', 'aibi')
    if rid == 'AI14-REGEL-GILTIGHET':
        return ok(i, 'aibi', 'aibi', 'Detaljdatum måste ligga inom [FrånDatum, TillDatum) och FrånDatum<TillDatum (aiListFormat.ts:48-49).')
    if rid == 'AI14-REGEL-SYFTE':
        return ok(i, 'recon', 'aibi', 'Avstämning mot egna uppgifter: discrepancyReasonsForAiBiRow (saknad/okänd anläggning, område, nätägare).')
    if rid == 'AI14-REGEL-FILNAMN':
        return ok(i, 'ailist', 'aibi', 'AI_<avs>_<mott>_<från>_<till>_<skapad>.csv resp. BI_..._<giltig>_<skapad>.csv.')
    return ok(i, 'aibi', 'aibi', 'Positionskontrollen finns i parseAiBiTechnicalFile (huvud 10 fält, AI/BI, 5-siffriga id, namn, datum, version, detalj 22 kolumner, 9/89, AI-fält 4-7 tomma, BI-fält 8-21 tomma).')

for i, r in enumerate(R):
    if r['flik'] in ('AI och BI', 'AI och BI per filriktning', 'AI BI positionsfacit'):
        aibi_row(i, r)

# ---------- Flöden och byggregler m.fl. ----------
ej(I('VD01-115'), 'Nätets valideringsresultat till ny leverantör (EU-objekt F); svensk mappning öppen enligt raden. Inget Gridex-krav att pröva.')
ok(I('BD-03'), 'sla', 'timer', 'APERAK-frist 30 min (EDIEL_ACK_DEADLINE_MINUTES=30) för inkommande; 24-timmarskravet för stegen 1.13-1.19 är nätets.')
saknas(I('BD-03-LUCKA'), 'sla', 'Ingen datumstyrd bevakning av Z04L inom 24 h från egen Z03L från 2027-01-01 hittad (git grep 24h/Z04L-frist).')
ej(I('BD-03-SVAR'), 'Nätets skyldighet att slutföra bytet inom 24 h; Gridex-bevakning hittades inte (se BD-03-LUCKA).')
ok(I('T-32'), 'noack', 'contrl', 'Inget APERAK på APERAK/CONTRL; UTILTS-ERR får CONTRL och APERAK (ack.ts:241-255).')
saknas(I('T-33'), 'dist', M_A05)
ej(I('T-38'), 'Hantering av >10 MB och avvisning med negativ APERAK prövades inte.')
ok(I('KRAV-E58C9FB'), 'life', 'guard', 'Första utfallet på originalet är oföränderligt; korrigerat PRODAT byggs med nytt BGM-id.')
ej(I('WD-05'), 'Delning av stor nyttolast före bygge prövades inte.')
for x in ('WD-10', 'WD-11', 'WD-12', 'WD-13', 'WD-14', 'WD-16'):
    saknas(I(x), 'dist', M_A05)
for x in ('WD-17', 'WD-17-SVAR', 'RW-08', 'RW-08-LUCKA'):
    saknas(I(x), 'nad', M_208, 'sond')
saknas(I('RW-08-SVAR'), 'nad', M_208 + ' Delen "inget negativt efter positivt" finns (decisionEngine.ts:518-530).', 'sond')
ej(I('VW-16'), 'Generisk A 05-regel om DTM och markering av avbruten behandling; PRODAT/UTILTS-delen prövas i FW-04.')
ok(I('FW-04'), 'dtm178', 'u45', 'PRODAT: DTM+137 och valfri DTM+178 (203); UTILTS: 137 + 735 (+0100), ingen 178; frister räknas från mottagningstid.')
ej(I('FW-09'), 'Mottagen APERAK som sekundär evidens för CONTRL-status prövades inte.')
ej(I('BP-03'), 'Provet kräver tidsserie för EU-steg/APERAK/Z04L; inget körbart test finns och Z04L-bevakning saknas (BD-03-LUCKA).')
fel(I('PA-205'), 'dtm137', 'ack02', M_DST)
ok(I('PA-207'), 'nad', 'ack02', 'NAD+FR med 160:SVK och landskod i 3207.')
ok(I('PA-208'), 'nad', 'ack02', 'NAD+DO med 160:SVK och landskod i 3207.')
ok(I('PA-226'), 'rff', 'ack02', 'RFF+LI krävs i positivt och återges i negativt när originalet har 226.')
ok(I('PA-902'), 'erc', 'ack02', 'ERC 100/40/41/42 per objekt.')
ok(I('PA-903'), 'dup', 'guard', 'A903 103 "Dubblett av meddelandet" byggs (duplicateResponses.ts:69); övriga koder se A903-raderna.')
ok(I('PA-904'), 'proj', 'text', 'A904 = PRODAT-fältnr vid 41/42.')
ok(I('PA-905'), 'proj', 'text', 'OK utan C107; 40 fast text; 41 saknas-text; 42 fält + värde; kundid-specialregel.')
ok(I('UA-202'), 'u_bgm', 'u45', 'BGM 312 positivt / 313 negativt.')
ok(I('UA-203'), 'u_bgm', 'u45', 'Eget BGM/1004 ur buildCanonicalAckReferences.')
ok(I('UA-204'), 'u_bgm', 'u45', 'BGM/1225 = 9.')
ok(I('UA-205'), 'u_dtm', 'u45', 'DTM+137 i fast UTC+01, format 203.')
ok(I('UA-206'), 'u_dtm', 'u45', 'DTM+735:?+0100:406.')
ok(I('UA-207'), 'u_nad', 'u45', 'NAD+MS = originalets NAD+MR.')
ok(I('UA-208'), 'u_nad', 'u45', 'NAD+MR = originalets NAD+MS.')
ok(I('UA-902'), 'u_erc', 'u45', 'ERC 100/41/42 (ackGuidePolicy.ts:21).')
ok(I('UA-904'), 'ftx', 'u45', 'FTX C107/4441 fältnr (max 17) med 260 vid 41/42.')
ok(I('UA-905'), 'ftx', 'cutoff', 'OK / MANDATORY FIELD MISSING / INCORRECT DATA <värde>; sond gav "INCORRECT DATA BY".')
ok(I('UA-906'), 'u_rff', 'u45', 'Eget RFF+DM per grupp, unikt (ackGuidePolicy.ts:225,233).')
ok(I('UA-505'), 'u_rff', 'u45', 'RFF+ACW = originalets IDE/7402; utelämnas vid huvudfel.')
ej(I('TD-07'), 'Nätets besked inom tre dagar och Gridex bevakning av utebliven Z04L hör till område C.')
ok(I('R-APERAK-X-001'), 'dtm178', 'ack02', 'A205 skapandetid och A901 ankomst i format 203.')
ok(I('R-APERAK-X-002'), 'lib/ediel/core/runtimeDecision.ts:453; lib/ediel/contrlEngine.ts', 'contrl', 'Syntaxfel ger negativ CONTRL och ingen positiv APERAK.')
ej(I('REK-018'), 'Negativ teknisk CONTRL på mottagen kvittens med syntaxfel prövades inte (område A).')
ok(I('R-APERAK-X-003'), 'life', 'guard', 'Final kvittens finns: skicka inte om (already_sent_success / dedupe).')
ok(I('REK-027'), 'lib/ediel/core/runtimeDecision.ts:453', '__tests__/canonical-inbound-ack-replay-idempotency.test.ts', 'Deterministiskt beslut och idempotent replay.')
ok(I('REK-057'), 'noack', 'contrl', 'Mottagen APERAK får bara CONTRL; ingen APERAK/ERR på APERAK.')
ok(I('V22-C-K10'), 'build', 'ack02', 'Eget PRODAT byggs med E2SE6A och 4343=AB som standard (NA bara om requestAck=false).')
ej(I('V22-C-K10-LUCKA'), 'Gridex-kravet "BGM-partition och kvittensregler för lokal APP-diagnos" är för otydligt för att pröva.')
saknas(I('V22-C-K10-SVAR'), 'ver', M_SVK7A)
ok(I('V27-E-37'), 'qual', 'guard', 'Final positiv APERAK binds till skyddat original (ackSourceQualification) och fysisk objektscope.')
ok(I('U-F-108-1-02/APERAK'), 'unb26', 'u45', 'UNB/0026 kopieras från originalet.')
ok(I('U-F-108-1-03/APERAK'), 'u_unh', 'u45', 'UNH APERAK:D:04A:UN:E5SE5A.')
ok(I('U-F-108-1-04/APERAK'), 'u_bgm', 'u45', '312/313; C002/1131, 3055, 1000 skickas inte.')
ok(I('U-F-108-1-05/APERAK'), 'u_bgm', 'u45', 'Eget unikt dokument-id.')
ok(I('U-F-108-1-06/APERAK'), 'u_bgm', 'u45', '1225=9, 4343 utelämnas.')
ok(I('U-F-108-1-07/APERAK'), 'u_dtm', 'u45', 'DTM+137:CCYYMMDDHHMM:203.')
ok(I('U-F-108-1-08/APERAK'), 'u_dtm', 'u45', 'DTM+735:?+0100:406.')
fel(I('U-F-108-1-09/APERAK'), 'u_doc', 'sondu', M_DOC)
ok(I('U-F-109-1-02/APERAK'), 'u_doc', 'u45', 'DOC/C503/1004 = originalets BGM/1004.')
ok(I('U-F-109-1-03/APERAK'), 'u_nad', 'u45', 'NAD+MS med SVK:260 (eller originalets GLN/EIC).')
ok(I('U-F-109-1-04/APERAK'), 'u_nad', 'u45', 'NAD+MR med samma kodlisteregler.')
fel(I('U-F-109-1-05/APERAK'), 'u_nad', 'sondu', 'A509 kopieras även när 3035 inte är en tillåten roll (DDK...PQ): sond med NAD+BY gav NAD+BY i svaret.')
ok(I('U-F-109-1-06/APERAK'), 'u_erc', 'u45', 'ERC 100/41/42 med 260.')
ok(I('U-F-109-1-07/APERAK'), 'ftx', 'u45', 'A904 obligatoriskt vid 41/42, max 17, 260.')
ok(I('U-F-109-1-08/APERAK'), 'ftx', 'cutoff', 'OK / MANDATORY FIELD MISSING / INCORRECT DATA XXX.')
ok(I('U-F-109-1-09/APERAK'), 'u_rff', 'u45', 'RFF+DM unikt inom APERAK.')
ok(I('U-F-109-1-10/APERAK'), 'u_rff', 'u45', 'ACW alltid i positivt, inte vid huvudfel.')
ej(I('EIFS-D-11-05-001'), 'Nätföretagets skyldighet (EIFS 11 kap. 5 §); Gridex tar emot beskedet.')
for x in ('EIFS-D-11-05-002', 'EIFS-D-11-05-003', 'EIFS-D-11-05-004'):
    ej(I(x), 'Nätföretagets skyldighet (EIFS 11 kap. 5 §); Gridex tar emot beskedet.')
ej(I('V22-EU-02'), 'Nätets kvittens av C före Z04; Gridex-sidan (mottagning) ej separat prövad.')
ok(I('V43-REQ-R17'), 'sla', 'timer', '30 min gäller för APERAK/ERR på mottagen UTILTS (aperak_due för inkommande EDIFACT).')
saknas(I('V46-SV-ANKOMST-APERAK'), 'sla', 'Ingen bevakning/avisering "inom tre vardagar" vid utebliven kvittens på egen sändning hittad (bara 30-minuters ack_due_at).')
ok(I('V30-SEKVENS'), 'seq', 'sond', M_SEQ)
ok(I('DGI-REFS'), 'acw', 'inb', 'A255/ACW binder APERAK till exakt eget dokument; LI-kedjan Z13-Z14 prövas i område D.')
saknas(I('Ö-05'), 'dist', M_A05)
ej(I('V46-B05'), 'Kontaktväg efter positivt APERAK och EIFS aviseringsfrist; manuell process, ej prövad.')
ej(I('V34-AD-DAY-LIMIT'), 'Funktionell avvisning vid dygnsgräns kräver UTILTS-produktregler (område F).')

# ---------- Segmentstruktur ----------
for i, r in enumerate(R):
    if r['flik'] != 'Segmentstruktur': continue
    rid = r['id']
    if rid == 'P-S-097-SG4':
        fel(i, 'dup', 'none', 'SG4 högst 2 per SG3. Dubblettsvaret (40/103) lägger RFF+Z07 och RFF+LI för alla objekt under ett enda ERC; två objekt ger 4 RFF i samma SG3.')
    elif rid.startswith('P-S'):
        ok(i, 'lib/ediel/aperakEngine.ts:316-452', 'ack02', 'PRODAT-APERAK: UNH, BGM, DTM 137/178, SG1 RFF+ACW, SG2 NAD FR/DO, SG3 ERC/FTX, SG4 RFF Z07/LI, UNT i rätt ordning och antal.')
    else:
        ok(i, 'lib/ediel/aperakEngine.ts:300-424', 'u45', 'UTILTS-APERAK: UNH, BGM, DTM 137/735, SG1 DOC, SG3 NAD MS/MR/roll, SG4 ERC/FTX, SG5 RFF DM/ACW, UNT.')

# ---------- Elementstruktur ----------
for i, r in enumerate(R):
    if r['flik'] != 'Elementstruktur': continue
    rid = r['id']
    if rid == 'P-DE-099-16':
        saknas(i, 'ver', 'E2SE6A finns; "från 1 april 2027 E2SE7A" saknas. ' + M_SVK7A); continue
    if rid == 'U-DE-115-29':
        fel(i, 'u_doc', 'sondu', M_DOC); continue
    seg = rid[:8]
    kod = {
        'P-DE-099': 'unh', 'P-DE-100': 'lib/ediel/aperakEngine.ts:317; lib/ediel/rulebook/ackGuidePolicy.ts:188-191',
        'P-DE-101': 'lib/ediel/aperakEngine.ts:318,338', 'P-DE-102': 'acw', 'P-DE-103': 'nad', 'P-DE-104': 'nad',
        'P-DE-105': 'erc', 'P-DE-106': 'ftx', 'P-DE-107': 'rff',
        'U-DE-112': 'u_unh', 'U-DE-113': 'u_bgm', 'U-DE-114': 'u_dtm', 'U-DE-115': 'u_doc', 'U-DE-116': 'u_nad',
        'U-DE-117': 'u_erc', 'U-DE-118': 'ftx', 'U-DE-119': 'u_rff', 'U-DE-120': 'unt',
    }[seg]
    if rid in ('P-DE-107-33', 'P-DE-107-35'): kod = 'unt'
    test = 'ack02' if rid.startswith('P') else 'u45'
    t = r['regel']
    if 'status X' in t or 'status N' in t:
        mot = 'Elementet skickas inte av byggaren (X/N); positionen lämnas tom.'
    else:
        mot = 'Elementet byggs med föreskrivet värde/format.'
    if rid in ('P-DE-103-36', 'P-DE-104-34'):
        mot = 'Landskod kopieras från originalets NAD (svensk marknad: SE); guide kräver två bokstäver.'
    if rid in ('P-DE-103-12', 'P-DE-103-13', 'P-DE-104-10', 'P-DE-104-11'):
        mot = 'Identitetskomponenter kopieras från originalets NAD; guide kräver 160 och SVK (ackGuidePolicy.ts:199).'
    ok(i, kod, test, mot)

# ---------- APERAK fält ----------
ok(I('AP-UTILTS-A311'), 'unb26', 'u45', 'Mottaget UNB/0026 kopieras; inget gissat värde.')
ok(I('AP-UTILTS-A312'), 'u_unh', 'u45', 'E5SE5A alltid i svaret.')
ok(I('AP-UTILTS-A202'), 'u_bgm', 'u45', '312/313, aldrig blandat (ackGuidePolicy.ts:208).')
ok(I('AP-UTILTS-A203'), 'u_bgm', 'u45', 'Eget dokument-id.')
ok(I('AP-UTILTS-A204'), 'u_bgm', 'u45', '1225=9; 4343 utelämnas.')
ok(I('AP-UTILTS-A205'), 'u_dtm', 'u45', 'CCYYMMDDHHmm i fast UTC+01.')
ok(I('AP-UTILTS-A206'), 'u_dtm', 'u45', 'DTM+735:?+0100:406.')
fel(I('AP-UTILTS-A503'), 'u_doc', 'sondu', M_DOC)
ok(I('AP-UTILTS-A504'), 'u_doc', 'u45', 'Originalets BGM/1004; DOC utelämnas om båda saknas.')
ok(I('AP-UTILTS-A207'), 'u_nad', 'u45', 'Juridisk svarsavsändare ur originalets NAD+MR (SVK:260/GLN/EIC), skilt från UNB.')
ok(I('AP-UTILTS-A208'), 'u_nad', 'u45', 'Juridisk svarsmottagare ur originalets NAD+MS.')
put(I('AP-UTILTS-A509'), 'FEL MOT BESLUT', K['u_nad'], T['sondu'], M_A509B + ' (Beslut E38)')
ok(I('AP-UTILTS-A509-SVAR'), 'u_hdr', 'cutoff', 'Ogiltigt 509 ger 42/509 "INCORRECT DATA BY" (sond); roll hämtas från originalet. Se dock A509-beslutsraden om att utelämna ogiltig roll.')
ok(I('AP-UTILTS-A902'), 'u_erc', 'u45', '100/41/42 med 260.')
ok(I('AP-UTILTS-A904'), 'ftx', 'u45', 'Obligatoriskt vid 41/42, max 17, 260.')
ok(I('AP-UTILTS-A905'), 'ftx', 'cutoff', 'OK / MANDATORY FIELD MISSING / INCORRECT DATA <värde>.')
ok(I('AP-UTILTS-A906'), 'u_rff', 'u45', 'Eget DM per grupp.')
ok(I('AP-UTILTS-A505'), 'u_rff', 'u45', 'ACW i positivt; utelämnas vid huvudfel.')
ok(I('AP-PRODAT-A204'), 'bgm', 'sond', '27 vid 314-fel och kvalificerade huvudfel, annars 34; ' + M_SEQ)
fel(I('AP-PRODAT-A205'), 'dtm137', 'ack02', M_DST)
ok(I('AP-PRODAT-A901'), 'dtm178', 'ack02', 'Faktisk ankomst, format 203.')
ok(I('AP-PRODAT-A255'), 'acw', 'ack02', 'Originalets 203; utan identifierbart 203 stoppas kvittensen (aperak_prodat_document_reference_required).')
ok(I('AP-PRODAT-A207'), 'nad', 'ack02', 'NAD+FR 160:SVK + landskod.')
ok(I('AP-PRODAT-A208'), 'nad', 'ack02', 'NAD+DO 160:SVK + landskod.')
ok(I('AP-PRODAT-A209'), 'rff', 'ack02', 'Originalets 209, max 25 tecken (guide).')
ok(I('AP-PRODAT-A226'), 'rff', 'ack02', 'LI alltid i positivt, i negativt när originalet har 226.')
ok(I('AP-PRODAT-A902'), 'erc', 'sond', 'Helavvisning prövas före objektutfall (27 vid 314). Separata ERC per fel (sond: 9 saknade fält gav 9 ERC).')
saknas(I('AP-PRODAT-A903'), 'proj', 'Huvudvägen genererar bara A903 109 (typad diagnos, prodatFieldDiagnostic.ts:24) och 103 (duplicateResponses.ts:69). 100, 102, 104-108 och 110 genereras inte; sond: mottaget Z08/Z03 gav 42/223 i stället för 40/100.', 'sond')
ok(I('AP-PRODAT-A904'), 'proj', 'text', 'Tresiffrigt fältnr (suffix bortskalat via fältnamnstabellen).')
ok(I('AP-PRODAT-A905'), 'proj', 'text', 'Föreskrivna texter, A903-texter (prodatAperakText.ts:37-48), kundid-specialregel, max 70.')
ok(I('AP-PRODAT-UNB0026'), 'common311', 'common', 'Originalets BPI; vid fel/saknat 311 förväntad kod endast via kvalificerad common-header-väg.')
ok(I('AP-PRODAT-UNH0057'), 'unh', 'ack02', 'E2SE6A med APERAK:D:96A:UN (2026).')

# ---------- Kvittens och fel (Bilaga 4 PRODAT) ----------
pk = {
 'P-K-122-1-02': ('OK', 'common311', 'common', 'Fel/saknat 311 ger förväntad kod i svarets UNB (kvalificerad väg).'),
 'P-K-122-1-03': ('OK', 'unh', 'ack02', 'Bilaga 4 trycker E2SE5A men T r7/V22-C-K10-SVAR ger E2SE6A, som koden använder. Källkonflikt noterad.'),
 'P-K-122-1-04': ('OK', 'hdr', 'sond', 'Okänd 202 ger BGM 27 med 42/202 "Felaktigt Meddelandenamn Z77" (sond Z10).'),
 'P-K-122-1-05': ('OK', 'acw', 'sond', 'Saknat 203 ger 41/203 i beslutet men kvittensen stoppas (ingen ersättnings-ACW, SF-02).'),
 'P-K-122-1-06': ('OK', 'hdr', 'sond', 'NA godtas; XX ger 27 med 42/313; saknat ger 27 med 41/313 (Bilaga 4). Se konflikt mot T7 i V31-AK-A-F313-MISSING.'),
 'P-K-122-1-07': ('OK', 'hdr', 'none', '204 kontrolleras mot 9/5 (prodatHeaderDateRejection.ts:34).'),
 'P-K-122-1-08': ('FEL', 'hdr', 'sond', M_205),
 'P-K-122-1-09': ('OK', 'hdr', 'sond', 'Offset 2 i DTM+ZZZ gav BGM 27 med 42/206 "Felaktigt Tidszon 2".'),
 'P-K-122-1-11': ('EJ PRÖVAD', '', 'none', 'Kontroll mot Ediel-registret (godkänd aktör) och Z13-avtal ej lokaliserad i tiden; A903 110 genereras inte (se A903-rader).'),
 'P-K-122-1-13': ('SAKNAS I KODEN', 'nad', 'sond', M_208),
 'P-K-122-1-14': ('OK', 'seq', 'sond', M_SEQ),
 'P-K-123-1-02': ('SAKNAS I KODEN', 'proj', 'none', '"Anläggn.id måste finnas i mottagarens system": ingen 40/105-gren i huvudvägen (105 bara i testläge med engelsk text, decisionEngine.ts:232-239).'),
 'P-K-123-1-05': ('OK', 'z09d', 'none', 'Både 210 och 211 i Z09D ger ERC 40 med A903 109.'),
 'P-K-123-1-08': ('OK', 'lib/ediel/prodat/prodatDateFields.ts:63', 'sond', 'Ogiltigt 216 gav 42/216 (sond Z10, DTM+157). A905 visar hela kompositen "157:20261301:102".'),
 'P-K-123-1-11': ('OK', 'lib/ediel/prodat/prodatDateFields.ts', 'sond', '508=0 och 2379=803 gav båda 42/508 (sond Z10).'),
 'P-K-124-1-06': ('OK', 'r223', 'sond', 'Saknat 223 gav 41/223, otillåtet E99 gav 42/223 (sond Z10, Z15).'),
 'P-K-125-1-02': ('OK', 'lib/ediel/prodat/prodatPermissionAckFields.ts', 'sond', 'A99 i 322 gav 42/322 "Felaktigt Tillståndets status A99" (sond Z15).'),
 'P-K-125-1-05': ('FEL', 'lib/ediel/rulebook/fieldMatrix.ts', 'sond', 'Z10 med 224 = 225 (RFF+MG=RFF+Z02=NEW) gav positiv APERAK. Bilaga 4 s.125: "Z10: fält 224 får ej ha samma värde som fält 225".'),
}
for i, r in enumerate(R):
    if r['flik'] != 'Kvittens och fel': continue
    rid = r['id']
    if rid in pk:
        u, kod, test, mot = pk[rid]
        put(i, u, K.get(kod, kod), T.get(test, test), mot); continue
    t = r['regel']
    if rid.startswith('P-K'):
        if 'Tryckt källkolumn 4' not in t:
            ej(i, 'Raden anger ingen mottagningskontroll (bara fältnamn).')
        else:
            ej(i, 'Fältspecifik mottagningskontroll i PRODAT (område B1/C/D); kvittensformen är generisk men kontrollen prövades inte för detta fält.', 'lib/ediel/prodat/prodat26AFieldMatrix.ts')
        continue
    # UTILTS Bilaga 1
    if 'EDIFACT-segment/' in t:
        ej(i, 'Rubrikrad i källtabellen, ingen byggregel.'); continue
    m = re.search(r'Tryckt källkolumn 1: ([^;]+)', t); seg = m.group(1) if m else ''
    if seg.startswith(('BGM', 'DTM+137', 'DTM+735', 'MKS', 'SG2/NAD')):
        if seg == 'BGM/C106/1004':
            ej(i, 'Unikhet över tid för mottaget UTILTS-dokument-id (42) kräver historik; ej prövad.', 'u_hdr')
        else:
            ok(i, 'u_hdr', 'cutoff', 'Huvudkontroll finns i headerGuide (202/1131/3055, 204, 313, 205 ej framtid, 206 +0100, 501/502, 207/208 SVK/GS1, 509-roller) med 41/42 och A904.')
        continue
    if seg.startswith('SG5/IDE+24') and 'Ej blankt' in t:
        ej(i, 'Unikhet över tid för transaktionsnr (42) kräver historik; ej prövad.', 'u_fm'); continue
    if seg.startswith('SG5/IDE'):
        ok(i, 'u_fm', 'cutoff', 'IDE+25 ger 42/505 (test "keeps an invalid IDE+25 separate").'); continue
    if seg.startswith('SG5/LIN/C212/7140'):
        saknas(i, 'u_fm', 'Kodlistan för 506 saknas: bara 8716867000030 finns i lib (git grep ...016/...023/...047/...054/...061 tomt).'); continue
    if seg.startswith('SG5/MEA/C174/6411'):
        saknas(i, 'u_fm', 'Enhetslistan (KVR, KVA, 3B, K3, E08, E46, D90, HTZ m.fl.) saknas i lib (git grep tomt).'); continue
    if seg.startswith('SG12/CAV/C889/7111') and '309' in t:
        saknas(i, 'u_fm', 'Koderna E26/E27/E28 för 309 kontrolleras inte (E26/E28 finns inte i lib).'); continue
    if seg.startswith('UNH'):
        ej(i, 'Mottaget UTILTS-UNH prövas i område A/F.', 'lib/ediel/core/syntaxValidator.ts'); continue
    ej(i, 'UTILTS-fältkontroll enligt Bilaga 1 (område F); närvaro styrs av utiltsFieldMatrix, värdekontrollen prövades inte fält för fält.', 'u_fm')

# ---------- Allmän APERAK 05B ----------
for i, r in enumerate(R):
    if r['flik'] != 'Allmän APERAK 05B': continue
    rid = r['id']
    if rid == 'A05-REGEL-RÄCKVIDD':
        ej(i, 'Ingen A 05-profil finns; vad som händer om APERAK begärs för MSCONS/DELFOR-original (PRODAT-gren i aperakEngine) prövades inte.')
    elif rid == 'A05-REGEL-ROUTNING':
        ok(i, 'qual', 'guard', 'Svar byggs först efter verifierad källkvalificering och korrelation (för PRODAT/UTILTS).')
    elif rid == 'A05-FÄLT-UNB-PARTER':
        ok(i, 'lib/ediel/ack.ts:806-813', 'ack02', 'UNB-parter vänds från originalet inklusive subadress.')
    elif rid == 'A05-FÄLT-UNB-TEST':
        ok(i, 'lib/ediel/ack.ts:865', 'ack02', 'Testflagga 0035 speglas från originalet.')
    elif rid == 'A05-FÄLT-UNB-SYNTAX':
        ej(i, 'Mottagning av UNOB/UNOC hör till kuvert (område A).')
    else:
        saknas(i, 'dist', M_A05)

# ---------- Kvittensregler Z04A och Z25 ----------
for i, r in enumerate(R):
    if r['flik'] not in ('Kvittensregler Z04A och Z25',): continue
    rid = r['id']
    if rid in out: continue
    if re.search(r'-F223-4[12]$', rid):
        ok(i, 'r223', 'sond', '41/223 "Transaktionstyp (undertyp) saknas" och 42/223 "Felaktigt Transaktionstyp (undertyp) <värde>" med BGM 34 (sond Z10).')
    elif re.search(r'-F209-41$', rid):
        ok(i, 'proj', 'sond', 'LIN utan 209 gav 41/209 "Anläggnings-id saknas" (+", kundid=<227>" när 227 finns), A226 kvar, ingen Z07. Gränsfall: LIN+1++:::9 gav 42/209 med kompositen som värde.')
    elif re.search(r'-F226-41$', rid):
        ok(i, 'proj', 'text', '41/226 "Ärendereferens saknas, kundid=<227>", A209 kvar, ingen LI (sond och test).')
    elif re.search(r'-F(226|260|262)-4[12]$', rid) or re.search(r'-F260-41$', rid):
        ok(i, 'proj', 'sond', M_GEN + (' Sond: saknat 260 gav 41/260 "Nätområdesid saknas".' if '260' in rid else ''))
    elif re.search(r'-F314-', rid):
        ok(i, 'seq', 'sond', M_SEQ)
    elif rid.endswith('-MIX'):
        ok(i, 'mixed', 'ack02', 'BGM 34 med ERC 100/OK per godkänt objekt och 40/41/42 per felobjekt; varje objekt måste besvaras (APERAK_PRODAT_OBJECT_OUTCOME_MISSING).')
    elif rid.endswith('-BOTH-REF'):
        ok(i, 'proj', 'textev', 'Separata 41/209 och 41/226 med eget kundid i A905; referenser fabriceras inte.')
    elif rid.endswith('-BILAT-UNKNOWN'):
        ej(i, 'PROV kopplat till FK-PF-Z04-Z25-202 (annat område); inget körbart test.')
    elif rid.endswith('-BILAT-NO') or rid.endswith('-BILAT-BRIDGE'):
        ej(i, 'Bilateral Z25-tillämpning; kräver avtalsdata som inte finns i koden att pröva.')
    elif rid.endswith('-F302-42'):
        ok(i, 'proj', 'sond', M_GEN)
    elif '-F302-' in rid or rid.endswith('-R2-OK'):
        ej(i, 'Fältvillkor för 302/senare register (område B); ej prövat.')
    elif rid.endswith('-R2-F258'):
        ok(i, 'lib/ediel/core/runtimeDecision.ts:573,1004', 'none', 'Ogiltigt 258 i andra register ger egen negativ APERAK med typad 258-diagnos.')
    elif '-ROLE-' in rid or rid.endswith('OTHER-BILAT') or '-MOVE-' in rid or '-C-' in rid or rid.endswith('PRODUCTION'):
        ej(i, 'Z04A/Z04C-processvillkor (område C); ej prövat här.')
    elif rid == 'V32-AK-T-CCC':
        ok(i, 'contrl', 'contrl', 'CONTRL med UNH/UCI/UNT.')
    elif rid == 'V32-AK-T-ACK':
        ok(i, 'noack', 'contrl', 'CONTRL på APERAK; CONTRL besvaras inte.')
    elif rid == 'V32-AK-T-RECEIVE':
        ok(i, 'contrl', 'contrl', 'UCI/0083 1 eller 4.')
    elif rid == 'V32-AK-F243-DECOY':
        ok(i, 'guide', 'ack02', '243 finns inte i fältnamnstabellen; okänt A904 avvisas av guiden (ackGuidePolicy.ts:215).')
    elif rid == 'V32-AK-APP-27-HEADER':
        saknas(i, 'proj', 'Ingen generator för ERC 40/A903 102 (oläsbart huvud); bara 103 och 109 genereras.')
    elif rid == 'V32-AK-APP-BGM-INVALID':
        ej(i, 'Hantering av mottaget APERAK med annat BGM/1225 än 27/34 prövades inte.', 'inb')
    elif rid == 'V32-AK-APP-BAD-ACW':
        ok(i, 'inb', 'inb', 'Mottagen APERAK utan/konflikt i ACW hålls i stället för att matchas.')
    elif rid == 'V32-AK-APP-BAD-OBJECT':
        ej(i, 'Kvalificering av mottaget positivt objektsvar mot egna referenser prövades inte.', 'inb')
    elif rid == 'V32-AK-APP-ALT-ERC':
        ok(i, 'guide', 'ack02', '40 kräver A903, 41/42 A904, 100 OK utan C107.')
    elif rid == 'V32-AK-APP-LATER':
        ok(i, 'bgm', 'ack02', 'BGM 34 för bearbetat innehåll.')
    elif rid == 'V32-AK-APP-REVISION':
        saknas(i, 'dup', '40/103 finns (duplicateResponses.ts), men 40/104 och 40/106 genereras inte.')
    elif rid == 'V32-AK-APP-OPPOSITE':
        ok(i, 'life', 'guard', 'Motsatt final kvittens blockeras (blocked_final_ack_exists).')
    elif rid == 'V32-AK-APP-F311':
        ok(i, 'common311', 'common', 'Förväntad BPI i svarets UNB; ACW kopierar 203.')
    elif rid == 'V32-AK-APP-F313':
        fel(i, 'hdr', 'sond', M_313)
    elif rid == 'V32-AK-APP-F312':
        ok(i, 'unh', 'ack02', 'Aktuell profil E2SE6A.')
    elif rid == 'V32-AK-APP-F202-MIX':
        ej(i, 'Förbud mot blandade PRODAT-funktioner i samma överföring prövades inte (område A/B).')
    elif rid == 'V32-AK-APP-F202-NOSUPPORT':
        saknas(i, 'proj', 'Ingen 40/A903 100. Sond: mottaget Z08/Z03/Z13 gav 42/223 i stället.', 'sond')
    elif rid == 'V32-AK-APP-WRONG-ACTOR':
        saknas(i, 'nad', 'Ingen negativ APERAK för fel mottagare, 40/110 eller 40/107. ' + M_208, 'sond')
    else:
        ej(i, 'Ej prövad i tiden.')

# ---------- Kvittensregler avslut (Z15/Z18) ----------
for i, r in enumerate(R):
    if r['flik'] != 'Kvittensregler avslut': continue
    rid = r['id']
    if rid in out: continue
    if rid == 'V31-AK-A903-MISSING':
        ok(i, 'guide', 'ack02', 'ERC 40 utan giltig A903/föreskriven text avvisas av guiden (ackGuidePolicy.ts:214-216).')
    elif rid.startswith('V31-AK-A903-'):
        c = rid.split('-')[-1]
        if c == '103':
            ok(i, 'dup', 'guard', 'Dubblett ger BGM 27, ERC 40, FTX 103 "Dubblett av meddelandet" (native kvalificering).')
        elif c == '109':
            ok(i, 'z09d', 'none', 'ERC 40/A903 109 med text "En period anges där endast en dag/tidpunkt förväntas".')
        else:
            saknas(i, 'proj', f'ERC 40/A903 {c} genereras inte i huvudvägen (typad diagnos tillåter bara 109; 103 via dubblettflödet). Texten finns bara i guidetabellen.')
    elif rid.endswith('-SCOPE'):
        ok(i, 'mixed', 'z15', 'BGM 34, eget 100/OK per rätt objekt och 40/41/42 per felobjekt.')
    elif '-SEQ-' in rid:
        ok(i, 'seq', 'sond', M_SEQ)
    elif rid.endswith('-P209'):
        ok(i, 'proj', 'z15', '41/209 med kundid i A905, egen LI, ingen Z07 (Z15V-test + sond).')
    elif rid.endswith('-P226'):
        ok(i, 'proj', 'text', '41/226 med kundid i A905, egen Z07, ingen LI.')
    elif rid.endswith('-BOTHREF'):
        ok(i, 'proj', 'textev', 'Separata 41/209 och 41/226; inga fabricerade referenser.')
    elif rid.endswith('-HEAD'):
        saknas(i, 'proj', 'Ingen generator för ERC 40/A903 102 (oläsbart huvud).')
    elif rid.endswith('-SENDNEW'):
        ok(i, 'lib/ediel/core/referenceRegistry.ts', 'ack02', 'Nytt PRODAT får nytt eget BGM/1004; svarets ACW binder till det.')
    elif re.search(r'-227-42$', rid):
        fel(i, 'proj', 'text', M_227)
    elif re.search(r'-(209|223|322|324|260|226|325|327|227)-4[12]$', rid):
        f = re.search(r'-(\d{3})-4[12]$', rid).group(1)
        extra = {'223': ' Sond: saknat 223 i Z15 gav 41/223.', '322': ' Sond: A99 gav 42/322.', '227': ' Sond: saknat 227 gav 41/227 "Kund-id saknas".'}.get(f, '')
        ok(i, 'proj', 'z15', M_GEN + extra)
    elif rid.endswith('-326-O'):
        ok(i, 'lib/ediel/prodat/prodat26AFieldMatrix.ts', 'z15', 'Utelämnat 326 (O) ger inget 41/326 (Z15V-test listar inte 326 som obligatoriskt).')
    elif rid.endswith('-226-LINK'):
        ej(i, 'LI-koppling Z15/Z18/Z15C (område D); ej prövad här.')
    elif rid == 'V31-AK-A-F313-NA':
        ok(i, 'hdr', 'sond', 'NA ensam ger inte avvisning (sond Z10 med NA gav positiv APERAK).')
    elif rid == 'V31-AK-A-F313-MISSING':
        fel(i, 'hdr', 'sond', M_313)
    elif rid == 'V31-AK-A-F311':
        ok(i, 'common311', 'common', 'Förväntad referens i svarets UNB; ACW = F203.')
    elif rid == 'V31-AK-A-F312':
        ok(i, 'unh', 'ack02', 'Aktuell guideprofil E2SE6A (2026).')
    elif rid == 'V31-AK-A-SUB':
        ej(i, 'Negativ APERAK vid fel subadress prövades inte (subadress hanteras i UNB-routing).')
    elif rid == 'V31-AK-A-ERC43':
        ok(i, 'guide', 'ack02', 'Endast 100/40/41/42 tillåts (ackGuidePolicy.ts:20,207).')
    elif rid == 'V31-AK-A-RFF261':
        ok(i, 'rff', 'ack02', 'Svaret använder ACW (A255), Z07 (A209) och LI (A226); ANJ/Z09 återges inte.')
    elif rid == 'V31-AK-A-AP27-100':
        ok(i, 'guide', 'ack02', 'BGM 27 med ERC 100 avvisas (ackGuidePolicy.ts:209).')
    elif rid == 'V31-AK-A901-O':
        ok(i, 'dtm178', 'ack02', 'DTM+178 valfri; korrelation via ACW.')
    elif rid == 'V31-AK-A901-SEM':
        ok(i, 'dtm178', 'ack02', 'A901 = faktisk mottagning av originalet.')
    elif rid == 'V31-AK-A208-WRONG':
        saknas(i, 'nad', M_208, 'sond')
    elif rid in ('V31-AK-A209-CROSS', 'V31-AK-A226-CROSS'):
        ok(i, 'guide', 'ack02', 'Guiden kräver att Z07/LI matchar exakt eget originalobjekt (ACK_PRODAT_OWN_OBJECT_REFERENCE_MISMATCH).')
    elif rid == 'V31-AK-A903-MISSING':
        ok(i, 'guide', 'ack02', 'ERC 40 utan giltig A903/text avvisas av guiden.')
    elif rid == 'V31-AK-A904-MISSING':
        ok(i, 'guide', 'ack02', '41/42 utan A904 avvisas (ackGuidePolicy.ts:214-215). OBS decisionEngine-spåret bygger 41/42 utan A904.')
    elif rid == 'V31-AK-A905-FTX':
        ok(i, 'guide', 'ack02', 'Exakt en FTX+AAO per ERC; OK för 100; rätt A903/A904 för negativt.')
    elif rid == 'V31-AK-A-HEAD-203':
        ok(i, 'acw', 'sond', 'Saknat 203 ger 41/203 i beslutet; kvittensen stoppas eftersom ACW inte kan fyllas.')
    elif rid == 'V31-AK-A-HEAD-205':
        fel(i, 'hdr', 'sond', M_205 + ' Saknat/felformat ger 41/42-205.')
    elif rid == 'V31-AK-A-HEAD-206':
        ok(i, 'hdr', 'sond', 'Fel offset gav 42/206 (sond).')
    elif rid == 'V31-AK-A-HEAD-207':
        saknas(i, 'proj', '41/42-207 finns som fältregel men 40/A903 110 (okänd/ogiltig avsändare) genereras inte.')
    elif rid == 'V31-AK-A-HEAD-208':
        saknas(i, 'nad', M_208, 'sond')
    elif rid == 'V31-AK-A-Z18-E37':
        ej(i, 'PROV för Z18V 324=E37 (Gridex skickar Z18; mottagande nät). Inget körbart test.')
    else:
        ej(i, 'Ej prövad i tiden.')

# ---------- Kvittensfält / koder / samband ----------
af = {
 'V32-AF-T07': ('OK', 'contrl', 'contrl', 'UCI/0083 1/4.'),
 'V32-AF-T11': ('OK', 'lib/ediel/ack.ts:863-865', 'contrl', 'CONTRL begärs (UNB/0031) och skickas på mottagen PRODAT/APERAK.'),
 'V32-AF-Z04A': ('EJ PRÖVAD', '', 'none', 'Rollbeskrivning för Z04A (område C).'),
 'V32-AF-Z04-Z25': ('EJ PRÖVAD', '', 'none', 'Bilateral Z04-Z25 (område C).'),
 'V32-AF-204': ('OK', 'hdr', 'none', '9 eller 5 godtas.'),
 'V32-AF-205': ('OK', 'hdr', 'none', 'Saknat/felformat 205 ger 41/42 (framtidskontroll saknas, se P-K-122-1-08).'),
 'V32-AF-208': ('SAKNAS I KODEN', 'nad', 'sond', M_208),
 'V32-AF-209': ('OK', 'rff', 'ack02', 'A209 = eget fysiskt 209 i RFF+Z07.'),
 'V32-AF-210': ('EJ PRÖVAD', '', 'none', 'Fältregel 210 (område B/C).'),
 'V32-AF-226': ('EJ PRÖVAD', '', 'none', 'LI-kedja Z04A/Z04C (område C).'),
 'V32-AF-258': ('EJ PRÖVAD', '', 'none', 'Registerfält (område B).'),
 'V32-AF-260': ('EJ PRÖVAD', '', 'none', 'Områdesvillkor Z04A (område C).'),
 'V32-AF-262': ('EJ PRÖVAD', '', 'none', 'Registerkontroll 262 (område B).'),
 'V32-AF-302': ('EJ PRÖVAD', '', 'none', 'Villkor för 302 (område B).'),
 'V32-AF-311': ('OK', 'common311', 'common', 'Förväntad BPI i svarets UNB.'),
 'V32-AF-314': ('OK', 'seq', 'sond', M_SEQ),
 'V32-AF-A02': ('OK', 'bgm', 'ack02', '34 vid bearbetat inkl. partiellt, 27 vid belagd helavvisning.'),
 'V32-AF-A03': ('FEL', 'dtm137', 'ack02', M_DST),
 'V32-AF-A04': ('OK', 'dtm178', 'ack02', 'Faktisk mottagning.'),
 'V32-AF-A07': ('OK', 'nad', 'ack02', 'NAD+DO med Ediel-id och landskod.'),
 'V32-AF-A10': ('OK', 'erc', 'sond', 'Separata ERC per fel i samma objekt (sond: 9 fel gav 9 ERC).'),
 'V32-AF-A11': ('OK', 'guide', 'ack02', 'Guiden godtar bara A903 100, 102-110 med föreskriven text.'),
 'V32-AF-A12': ('OK', 'proj', 'text', 'Tresiffrigt fältnr.'),
 'V32-AF-A13': ('OK', 'proj', 'text', 'Fast text för 40, saknas-text för 41, felaktigt+värde för 42, exakt FTX+AAO+++OK för 100.'),
 'V32-AF-213': ('EJ PRÖVAD', '', 'none', 'Fältkontroll 213 (område B).'),
 'V32-AF-222': ('EJ PRÖVAD', '', 'none', 'Fältkontroll 222 (område B).'),
 'V32-AF-242': ('EJ PRÖVAD', '', 'none', 'Fältkontroll 242 (område B).'),
 'V32-AF-R2': ('EJ PRÖVAD', '', 'none', 'Bilaga 2-villkor (område B).'),
 'V31-AF-F312': ('SAKNAS I KODEN', 'ver', 'none', 'E2SE6A finns, E2SE7A saknas. ' + M_SVK7A),
 'V31-AF-F204': ('OK', 'hdr', 'none', '9/5.'),
 'V31-AF-F313': ('OK', 'hdr', 'sond', 'NA ensam avvisas inte (sond).'),
 'V31-AF-F205': ('FEL', 'hdr', 'sond', M_205),
 'V31-AF-F206': ('OK', 'hdr', 'sond', 'Offset 1; annat ger 42/206.'),
 'V31-AF-F207': ('EJ PRÖVAD', '', 'none', 'Kontroll av legal avsändare mot register/riktning ej lokaliserad.'),
 'V31-AF-F208': ('SAKNAS I KODEN', 'nad', 'sond', M_208),
 'V31-AF-F314': ('OK', 'seq', 'sond', M_SEQ),
 'V31-AF-F209': ('OK', 'rff', 'ack02', 'Fysiskt eget 209, max 25 i A209.'),
 'V31-AF-F322': ('OK', 'lib/ediel/prodat/prodatPermissionAckFields.ts', 'sond', 'Ogiltigt 322 ger 42/322.'),
 'V31-AF-F324': ('EJ PRÖVAD', '', 'none', 'Kodval 324 (område D).'),
 'V31-AF-F260': ('EJ PRÖVAD', '', 'none', 'Områdesid i mottagarens system ej prövat; sond: 4-teckens 260 i Z10 godtogs (oklart om 260 används i Z10).'),
 'V31-AF-F226': ('EJ PRÖVAD', '', 'none', 'LI-kedja Z15/Z18/Z15C (område D).'),
 'V31-AF-F325': ('EJ PRÖVAD', '', 'none', 'Känt tillstånds-id (område D).'),
 'V31-AF-F327': ('EJ PRÖVAD', '', 'none', 'Upphörandetid (område D).'),
 'V31-AF-F227': ('OK', 'proj', 'text', 'Kund-id används i A905 när 209/226 saknas.'),
 'V32-AC-A903-106': ('SAKNAS I KODEN', 'proj', 'none', 'A903 106 genereras inte.'),
 'V32-AC-A903-109': ('OK', 'z09d', 'none', 'A903 109 med föreskriven text.'),
 'V32-AC-B27': ('OK', 'bgm', 'sond', '27 vid helavvisning.'),
 'V32-AC-B34': ('OK', 'bgm', 'ack02', '34 vid bearbetat.'),
 'V32-AC-E41': ('OK', 'proj', 'text', 'ERC 41 för saknade obligatoriska data.'),
 'V32-AC-U4': ('OK', 'contrl', 'contrl', 'UCI 4 = avvisat.'),
 'V32-AC-U7': ('OK', 'contrl', 'contrl', 'Bara 1/4 tillåts (ackGuidePolicy.ts:22,168).'),
 'V31-AC-A903-106': ('SAKNAS I KODEN', 'proj', 'none', 'A903 106 genereras inte.'),
 'V31-AC-A903-109': ('OK', 'z09d', 'none', 'A903 109.'),
 'V31-AC-B27': ('OK', 'bgm', 'sond', '27 vid helavvisning.'),
 'V31-AC-B34': ('OK', 'bgm', 'ack02', '34 vid bearbetat.'),
 'V31-AC-E41': ('OK', 'proj', 'text', 'ERC 41.'),
 'V31-AC-B78': ('EJ PRÖVAD', '', 'none', 'Betydelse av 324=B78 (område D).'),
 'V32-S-01': ('EJ PRÖVAD', '', 'none', 'Områdeskontroll Z04A (område C).'),
 'V32-S-01-LUCKA': ('SAKNAS I KODEN', 'ver', 'none', 'Från 2027-04-01 (P27, Z04A Z26 sistahand): ingen 27.A-gren i koden. ' + M_SVK7A),
 'V32-S-01-SVAR': ('EJ PRÖVAD', '', 'none', 'Bilaga 4-villkor för Z04A 260/209 (område C).'),
 'V32-S-02': ('EJ PRÖVAD', '', 'none', 'P27 sistahandsgren (2027).'),
 'V32-S-03': ('EJ PRÖVAD', '', 'none', 'Z04A-Z04C-kedja (område C).'),
 'V32-S-Z03': ('EJ PRÖVAD', '', 'none', 'Bilateral Z25.'),
 'V32-S-Z04': ('EJ PRÖVAD', '', 'none', 'Bilateral Z25.'),
 'V32-S-Z05': ('EJ PRÖVAD', '', 'none', 'Bilateral Z25.'),
 'V32-S-04': ('OK', 'acw', 'inb', 'UCI speglar originalets UNB; A255 = originalets BGM/1004.'),
 'V32-S-05': ('EJ PRÖVAD', '', 'none', '210/302/register (område B).'),
 'V31-S-01': ('OK', 'contrl', 'contrl', 'UCI återger 0020, S002, S003; egen UNH/UNT.'),
 'V31-S-02': ('OK', 'acw', 'inb', 'A255 via RFF+ACW till originalets BGM/1004.'),
 'V31-S-04': ('EJ PRÖVAD', '', 'none', 'Z15V-process (område D).'),
 'V31-S-05': ('EJ PRÖVAD', '', 'none', 'Z15VH-process (område D).'),
 'V31-S-06': ('EJ PRÖVAD', '', 'none', 'Z15C-process (område D).'),
 'V31-S-07': ('EJ PRÖVAD', '', 'none', 'Z18V-Z15V-process (område D).'),
 'V31-S-08': ('OK', 'inb', 'inb', 'Mottagen APERAK matchas mot eget PRODAT via ACW.'),
}
for a in ('A02','A03','A04','A07','A10','A11','A12','A13'):
    af['V31-AF-'+a]=af['V32-AF-'+a]
for rid, (u, kod, test, mot) in af.items():
    put(I(rid), u, K.get(kod, kod), T.get(test, test), mot)

# ---------- Fyll i resterande ----------
for i, r in enumerate(R):
    if i not in out:
        ej(i, 'Ej prövad i tiden.')

# ---------- Skriv ----------
def clean(s): return re.sub(r'[\t\r\n]+', ' ', s or '').strip()
with open(BASE + '/ut_E.tsv', 'w', encoding='utf-8') as f:
    f.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
    for i, r in enumerate(R):
        u, kod, test, mot = out[i]
        mot = clean(mot)
        if len(mot) > 320: mot = mot[:317] + '...'
        f.write('\t'.join([r['id'], r['sakerhet'], u, clean(kod), clean(test), mot]) + '\n')
c = collections.Counter(out[i][0] for i in range(len(R)))
print(len(R), len(out), dict(c))
rest = [R[i]['id'] for i in range(len(R)) if out[i][3] == 'Ej prövad i tiden.']
print('restfall', len(rest), rest[:40])
