import re
OK='OK';FEL='FEL';SAK='SAKNAS I KODEN';EJ='EJ PRÖVAD'
SYN='lib/ediel/utiltsEngine.ts:1031-1072; lib/ediel/core/syntaxValidator.ts'
PLAN='lib/ediel/utiltsEngine.part-1.ts:1440-1535'
PACK='lib/ediel/utilts/packagingGuide.ts:4-41; lib/ediel/utiltsEngine.ts:1123-1143'
def has(T,*ps): return any(re.search(p,T) for p in ps)
# Each rule: (predicate(p,T) , verdict tuple or function)
def rules():
  R=[]
  def add(pred,v): R.append((pred,v))
  # --- CONTRL / technical
  add(lambda p,T: has(T,r'UCI/0083=4|Negativt CONTRL med UCI') and not has(T,r'DUP|dubblett'),
      (OK,SYN+'; '+PLAN,'prov p1 "E66 no SEQ","E66 + PIA"','Syntax-/UNSM-fel klassas syntax_rejected och ger negativt CONTRL utan APERAK.'))
  add(lambda p,T: has(T,r'UNB-DUP|dubblett av samma UNB|Aktiv dubblett av samma UNB'),
      (EJ,'lib/ediel/core/dedupe.ts','-','UNB-dubblett och negativt CONTRL hör till CONTRL/kuvert-området; inte prövat här.'))
  add(lambda p,T: has(T,r'T-LONG|första 14 tecknen|UCI-regeln'),(EJ,'lib/ediel/ack/buildContrl.ts','-','CONTRL-rendering (UCI) prövas i CONTRL-området.'))
  add(lambda p,T: has(T,r'T-OK\b|CONTRL 1 med eget UCI|Teknisk CONTRL 1'),(OK,PLAN+':1527-1535','prov p1 "E66 baseline"','Godkänd syntax ger positivt CONTRL och därefter separat anvisningskontroll.'))
  add(lambda p,T: has(T,r'tre minuter|trettio minuter|30 minuter|T-TIME'),(EJ,'lib/ediel/sla','-','Svarstider (CONTRL/APERAK/ERR) är SLA-frister; inte prövade i område F.'))
  add(lambda p,T: has(T,r'PHYSICAL-UNKNOWN'),(OK,SYN,'prov p1','Odekodbar källa ger typad syntaxavvisning utan påhittad referens (utiltsEngine.ts:1040-1058).'))
  # --- 313
  add(lambda p,T: has(T,r'313-ABSENT|BGM/4343 saknas|utelämnad begäran'),(FEL,'lib/ediel/utilts/headerGuide.ts:168-179','prov p1 "E66 no 4343"','Saknad BGM/4343 ger negativ APERAK 41/313; källan (T §2.2) säger att utelämnad begäran inte är fel.'))
  add(lambda p,T: has(T,r'313-NA|mottagaren ska kunna ta emot NA|NA får tas emot'),(OK,'lib/ediel/utilts/headerGuide.ts:168-179; lib/ediel/rulebook/fieldMatrix.ts:323','prov p1 "E66 4343=NA"','NA godtas utan avvisning.'))
  add(lambda p,T: has(T,r'313-WRONG'),(OK,'lib/ediel/utilts/headerGuide.ts:168-179','ediel-received-utilts-header-validation.test.ts','Otillåten 4343-kod ger huvud-APERAK 313 med 42/A904 313.'))
  # --- 312 version
  add(lambda p,T: has(T,r'312-VERSION'),(FEL,'lib/ediel/utiltsEngine.ts:1096-1100; lib/ediel/utiltsEngine.part-1.ts:1076-1085','prov p1 "E66 version E5SE1B"','Otillåten version kastar ediel_guide_resolution_missing (utom S02); ingen negativ huvud-APERAK med A904 312 och förväntad A312.'))
  add(lambda p,T: has(T,r'312-RESENT|versionen vid sändningstidpunkten|version som gäller när omsändningen'),(OK,'lib/ediel/core/versionRegistry.ts; lib/ediel/rulebook/guideRegistry.ts','ediel-utilts-effective-date.test.ts','Utgående version väljs efter sänddag; mottagning godtar föregående guide under 14 dagar (resolveEdielGuideAcceptance).'))
  # --- 311 head
  add(lambda p,T: has(T,r'HEAD-311'),(FEL,'lib/ediel/rulebook/utiltsApplicationReference.ts:152; lib/ediel/flows/inboundProcessing.ts:541','prov p1 "E66 bogus BPI"','Fel/saknad 311 kastar undantag i stället för huvud-APERAK 313 med 41/42 A904 311.'))
  # --- 509 head / E73 missing role
  add(lambda p,T: has(T,r'E73-HEAD-509-41'),(FEL,'lib/ediel/utilts.ts:453-455','prov p2 "E73"','Gridex E73 saknar roll-NAD (509) och skulle få 313/41/509 från nätet.'))
  add(lambda p,T: has(T,r'HEAD-509-41|roll-NAD saknas'),(FEL,'lib/ediel/utilts/headerGuide.ts:26-37','prov p1 "E66 no NAD role"','Saknad underordnad roll-NAD godtas positivt; ska ge 313/41/A904 509 utan ACW.'))
  add(lambda p,T: has(T,r'HEAD-509-42'),(OK,'lib/ediel/utilts/headerGuide.ts:26-37','prov p1 "E66 role XYZ"','Fel rollkod ger 313/42/A904 509 utan ACW.'))
  add(lambda p,T: has(T,r'HEAD-203'),(OK,'lib/ediel/utilts/headerGuide.ts:143-154; lib/ediel/utiltsEngine.ts:487-499','ediel-utilts-issuer-identity-runtime.test.ts','Dubblett 42/203, saknat 41/203, huvud-APERAK utan ACW.'))
  add(lambda p,T: has(T,r'DOC-PARTIAL'),(EJ,'lib/ediel/aperakEngine.ts:307-309','-','Fall där BGM/1001 eller 1004 saknas inte prövat (DOC skrivs om någon av dem finns).'))
  # --- E73 request rows (Gridex own E73)
  add(lambda p,T: has(T,r'E73-NO-512|fysiskt tillagt 597'),(FEL,'lib/ediel/utilts.ts:473-476','prov p2 "E73"','Gridex E73 bygger DTM+597 som inte hör till Request-fältlistan (och RFF+TN i huvudet, FTX+AAO/ZZZ).'))
  add(lambda p,T: has(T,r'REQ-E73-PRODUCT'),(FEL,'lib/ediel/utilts.ts:466,497-499','prov p2 "E73"','506 byggs, men 513 (CCI+++E12/CAV) saknas i Gridex E73 och skulle ge 313/41/A904 513.'))
  add(lambda p,T: has(T,r'REQ-E73-503|REQ-MIX|REQ-OBJECT|E73-OK|E73-IDE'),(OK,'lib/ediel/utilts.ts:457-460,500-513','prov p2; ediel-sc-052-e73-requested-type-rff.test.ts','Gridex E73: en transaktion, RFF+<begärd typ>, LOC+172, BPI för begärd typ.'))
  add(lambda p,T: has(T,r'REQ-ERR-16-18|E16|E18|E55') and has(T,r'ERR|531'),(SAK,'lib/ediel/utiltsEngine.part-1.ts','-','UTILTS-ERR E16/E18/E55 (obehörig leverantör/BRP/aktör) genereras aldrig; ingen behörighetskontroll mot objekt/område i UTILTS-runtime.'))
  # --- ERR
  add(lambda p,T: has(T,r'ERR-NO-ERR|ERR får aldrig besvaras med ytterligare ERR'),(OK,'lib/ediel/ack.ts:228-256','ediel-ack-04-05-utilts-ack.test.ts','UTILTS-ERR besvaras endast med CONTRL och APERAK, aldrig ERR.'))
  add(lambda p,T: has(T,r'ERR-CROSSED-REF'),(FEL,'lib/ediel/utiltsEngine.part-1.ts:1473-1485','prov p3 "ERR no STS E01"','Egen ERR byggs med samma 504 och rätt TN, men mottagen ERR anvisningskontrolleras inte (alltid positiv APERAK).'))
  add(lambda p,T: has(T,r'ERR-ROLE'),(OK,'lib/ediel/ack.ts:427-440,715','prov p2 "ERR E10"','ERR kopierar originalets underordnade roll.'))
  add(lambda p,T: has(T,r'ABOUT-ACK'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1473-1485','ediel-ack-04-05-utilts-ack.test.ts','Mottagen ERR får CONTRL och APERAK; ingen CONTRL på CONTRL eller APERAK på APERAK.'))
  add(lambda p,T: has(T,r'APP-POLARITY|bara bära en polaritet|-MIX\b'),(OK,'lib/ediel/utiltsEngine.part-1.ts:199-255','ediel-sc-044-047-utilts-scenarios.test.ts','Per IDE: accepted→312/100, guide_rejected→313/41–42, processability→ERR; polariteter blandas inte.'))
  add(lambda p,T: has(T,r'APP-FOREIGN-CODE'),(OK,'lib/ediel/utilts/utiltsAperak.ts:7-8; lib/ediel/aperakEngine.ts:300-316','prov p2','APERAK använder 312/313, 1225=9 och ERC 100/41/42.'))
  add(lambda p,T: has(T,r'F226-SAKNAS|226.*ingen negativ APERAK'),(OK,'lib/ediel/utilts/fieldMatrixProjection.ts:129','ediel-utilts-field-projection.test.ts','Saknad/avvikande 226 ger ingen negativ kvittens.'))
  add(lambda p,T: has(T,r'ENERGI-U5|tagit bort E19|E19'),(OK,'lib/ediel/rulebook/utilts25A4.ts:84-89; lib/ediel/utiltsEngine.ts:408-440','prov p1 "E66 neg qty"; ediel-utilts-effective-date.test.ts','Från 2026-10-01 tas E19 bort och E90/E97/E98 tillämpas inte på enskild E66-punkt.'))
  add(lambda p,T: has(T,r'PERIOD-FUNC'),(OK,'lib/ediel/utiltsEngine.ts:850-884','e66-period-registration.test.ts','Funktionellt periodfel ger UTILTS-ERR E50; formatfel 42/245.'))
  add(lambda p,T: has(T,r'F512-41'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1305-1307','prov p1 "E66 no 597"','Saknad DTM+597 i E66 ger 313/41/A904 512 med ACW.'))
  add(lambda p,T: has(T,r'F512-42'),(OK,'lib/ediel/utiltsEngine.ts:775-848','ediel-sc-043-utilts-field-512.test.ts','Fel format/framtida 512 ger 42/512.'))
  add(lambda p,T: has(T,r'F512-OLD|F512-NEW'),(OK,PLAN,'prov p1 "E66 baseline"','Korrekt E66 med äldre/nyare 512 utan annat fel kvitteras positivt.'))
  add(lambda p,T: has(T,r'E66-OK|-OK\b') and has(T,r'ERC 100|312'),(OK,'lib/ediel/aperakEngine.ts:300-316; '+PLAN,'prov p2 "APERAK pos"','Godkänd serie ger 312, ERC 100, FTX OK, DOC, DM och ACW.'))
  add(lambda p,T: has(T,r'DGI-REASON|E88.*DGI|DGI.*E88'),(OK,'lib/ediel/utiltsEngine.ts (ingen 223-kodkontroll)','prov p1 "E66 STS7 Z03"','E88 i DGI-profil avvisas inte (ingen avvisning på 223-kod sker alls).'))
  add(lambda p,T: has(T,r'AVIS-12|tolv dagar'),(EJ,'-','-','Aviseringsregel för rättelser hör till nätets sändning; ingen Gridex-kontroll identifierad.'))
  add(lambda p,T: has(T,r'IDE\b') and has(T,r'UCI 4|505') and has(T,r'-IDE\b'),(OK,'lib/ediel/utiltsEngine.ts:523-541','prov p1 "E66 IDE 23"','Läsbart IDE med fel ger 313/41–42/A904 505; M-brist ger CONTRL.'))
  # --- packaging and resolution
  add(lambda p,T: re.search(r'(SG5|transaktion|IDE)[^.]{0,80}\b999\b|\b999\b[^.]{0,80}(SG5|transaktion|IDE)',p['regel']) is not None,'PKG999')
  add(lambda p,T: re.search(r'99 ?999',p['regel']) is not None and re.search(r'SG8',p['regel']) is not None,(OK,'lib/ediel/core/unsmGrammar.generated.json (SG8 max 99999)','prov p1','SG8 högst 99 999 per SG5 kontrolleras av UNSM-grammatiken (negativt CONTRL vid överskridande).'))
  add(lambda p,T: has(T,r'[Bb]landa|kvart och månad|blandad upplösning|MIXED_RESOLUTION|Kvarts- och månads'),(OK,PACK,'prov p3 "mixed res"','Blandad kvart/månad i samma UTILTS ger negativ APERAK 42/A904 508 per transaktion.'))
  add(lambda p,T: re.search(r'suffix|BPI-suffix|-T eller -S|-S eller -T',p['regel']) is not None and re.search(r'upplösning|kvart|månad',p['regel']) is not None,'BPISUF')
  add(lambda p,T: has(T,r'[Ss]amtliga transaktioner.*samma 223|en anledning|samma anledning|flera anledningar'),(OK,PACK,'prov p3 "mixed reasons"','Olika STS+7-anledning i samma meddelande ger 42/A904 223.'))
  add(lambda p,T: has(T,r'[Ff]lera UNH|en UNH|UNH–UNT per|flera UNH–UNT|flera NAD\+MR|olika NAD\+MR|juridisk mottagare per|en juridisk mottagare'),(OK,PACK+'; lib/ediel/core/messageBuilder/payloadPreflight.ts:456-466','ediel-imp-04-env-03-utilts-envelope.test.ts','Mer än ett UNH eller flera NAD+MR i UTILTS ger anvisningsfel (U §3.6.19); utgående stoppas i preflight.'))
  # --- 530a
  add(lambda p,T: has(T,r'530a') and has(T,r'S07'),(OK,'lib/ediel/utilts/fieldMatrixProjection.ts:130','-','530a i S07 avvisas inte (Gridex tolkning: valfritt, T §7.5).'))
  add(lambda p,T: has(T,r'530a'),(SAK,'lib/ediel/utilts/fieldMatrixProjection.ts:130','-','Ingen kontroll av 530a (DTM+597 per mätarställning) i E66: saknad 530a när 517 skickas ger ingen 41/530a, fel/framtida datum ingen 42/530a.'))
  # --- ERR codes
  add(lambda p,T: has(T,r'\bE29\b'),(SAK,'lib/ediel/utiltsEngine.part-1.ts; lib/ediel/utilts/fieldMatrixConditions.ts','prov p5 "S03 bad PIA"','UTILTS-ERR E29 (serieinstans mot masterdata) genereras inte någonstans i koden.'))
  add(lambda p,T: has(T,r'\bE16\b|\bE18\b|\bE55\b|\bE47\b'),(SAK,'lib/ediel/utiltsEngine.part-1.ts','-','UTILTS-ERR E16/E18/E47/E55 genereras inte; ingen behörighets-/aktörskontroll i UTILTS-runtime.'))
  add(lambda p,T: has(T,r'\bE9[078]\b') and has(T,r'E31|S03|S05|S01|aggreg|andelstal'),(FEL,'lib/ediel/utiltsEngine.part-1.ts:1227-1246','prov p5 "E31 neg"','Negativt/orimligt aggregerat värde ger APERAK 41/A904 511a i stället för UTILTS-ERR E98/E90 (K-07: gäller E30 och aggregat).'))
  add(lambda p,T: has(T,r'\bE9[078]\b'),(OK,'lib/ediel/utiltsEngine.ts:408-440','prov p1 "E66 neg qty"','E90/E97/E98 tillämpas inte på enskild E66-punkt från 25-A-4/5 (K-07).'))
  add(lambda p,T: has(T,r'\bE87\b') and has(T,r'E31|S03|S05|aggreg'),(FEL,'lib/ediel/utiltsEngine.part-1.ts:1112-1130,1199-1258','prov p5 "E31 count"','Antalskontroll (E87) finns bara för E66/S02; E31/S03/S05 med fel antal observationer godtas positivt.'))
  add(lambda p,T: has(T,r'\bE87\b'),(OK,'lib/ediel/utiltsEngine.ts:360-380; lib/ediel/utiltsEngine.part-1.ts:1112-1130','ediel-utilts-transaction-disposition.test.ts','Fel antal observationer mot period/upplösning ger UTILTS-ERR E87 (E66/S02).'))
  add(lambda p,T: has(T,r'\bE10\b') and has(T,r'S02|S07'),(FEL,'lib/ediel/utiltsEngine.part-1.ts:377-394','-','E10 för okänd anläggning prövas bara för E30/E66; okänd punkt i S02/S07 ger ingen E10.'))
  add(lambda p,T: has(T,r'\bE10\b'),(OK,'lib/ediel/utiltsEngine.part-1.ts:377-394','ediel-sc-044-047-utilts-scenarios.test.ts','Okänd/ej matchad anläggning i egen tenant ger UTILTS-ERR E10.'))
  add(lambda p,T: has(T,r'\bE49\b'),(OK,'lib/ediel/utiltsEngine.part-1.ts:394-410','prov p4 "S03 base" (E49)','Okänt nätområde i S03/E31 ger UTILTS-ERR E49.'))
  add(lambda p,T: has(T,r'\bE50\b'),(OK,'lib/ediel/utiltsEngine.ts:850-884; lib/ediel/utiltsEngine.part-1.ts:1248-1262','e66-period-registration.test.ts','Period-/registreringsavvikelse ger UTILTS-ERR E50.'))
  add(lambda p,T: has(T,r'\bE51\b|decimal'),(OK,'lib/ediel/utilts/quantityPrecision.ts:20-79','prov p1 "E66 4 decimals"; ediel-utilts-quantity-precision.test.ts','För många decimaler ger UTILTS-ERR E51; fel decimalformat 42.'))
  add(lambda p,T: has(T,r'\bE6[12]\b'),(OK,'lib/ediel/utilts/structuralComparison.ts; lib/ediel/utilts/qualifyReceivedStructure.ts','ediel-utilts-structural-comparison.test.ts','Mätare/register mot strukturinformation ger E61/E62.'))
  add(lambda p,T: has(T,r'\bE73\b') and has(T,r'enhet|264'),(OK,'lib/ediel/utilts/quantityUnitScope.ts','prov p1 "E66 MEA WH"','Enhet som inte passar produkten ger UTILTS-ERR E73.'))
  add(lambda p,T: has(T,r'\bE14\b'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1433-1437; lib/ediel/ack.ts:700-704','prov p2','Övrigt fel som hindrar lagring ger E14 (standardkod).'))
  # --- APERAK BGM
  add(lambda p,T: has(T,r'BGM 31[23]|BGM\+31[23]|312/100|313/4[12]|A202 31'),(OK,'lib/ediel/utilts/utiltsAperak.ts:7-8; lib/ediel/aperakEngine.ts:300-316','prov p2 "APERAK neg/pos"','Positiv APERAK BGM 312/ERC 100, negativ BGM 313/ERC 41–42 med FTX+AAO och ACW.'))
  add(lambda p,T: has(T,r'DOC\+') and has(T,r'1131|SVK'),(FEL,'lib/ediel/aperakEngine.ts:309','prov p2','DOC skrivs alltid med SVK; ska bara ha 1131=SVK för S01–S07.'))
  return R
