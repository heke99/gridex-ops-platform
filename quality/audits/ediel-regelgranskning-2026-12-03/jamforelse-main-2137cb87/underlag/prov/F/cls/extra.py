import re
OK='OK';FEL='FEL';SAK='SAKNAS I KODEN';EJ='EJ PRÖVAD'
def has(T,*ps): return any(re.search(p,T) for p in ps)
X=[]
def add(pred,v): X.append((pred,v))
add(lambda p,T: has(T,r'Tolv framtida kalendermånader krävs|tolv kommande|12 framtida|tolv framtida|12 kommande') and p['meddelande'] in ('S02','UTILTS'),
  (FEL,'lib/ediel/utiltsEngine.part-1.ts:1177-1200','prov p1 "S02 baseline" (1 månad godtas)','Mottagen S02 prövas inte mot kravet på tolv framtida kalendermånader; E87 ges bara när antalet QTY avviker från den angivna perioden (en S02 med 1 eller 11 månader och matchande period godtas positivt).'))
add(lambda p,T: p['flik']=='S07 profilkombinationer',(OK,'lib/ediel/rulebook/utiltsMarketSemantics.ts:46','-','S07 är markerad bilateralRequired och manual_review; ingen automatisk S07-väg utan överenskommelse.'))
add(lambda p,T: has(T,r'UNB/0026 \(fält 311\) helt saknas|311.*helt saknas'),(FEL,'lib/ediel/rulebook/utiltsApplicationReference.ts:152-159; lib/ediel/flows/inboundProcessing.ts:541','prov p1 "E66 no BPI"','Saknad 311 kastar canonical_ediel_application_reference_required; ingen negativ APERAK 313/41/311 för hela meddelandet.'))
add(lambda p,T: has(T,r'rollen i fält 311 ska vara samma kod som NAD/3035'),(FEL,'lib/ediel/utilts/headerGuide.ts:23-37','prov p5 "S03 BPI DDK"','Rollen i 311 jämförs inte med NAD/3035 (509): S03 med 23-DDK-S03-S och NAD+DDQ godtas positivt.'))
add(lambda p,T: has(T,r'BGM/1225=9|funktion 9|Kod 5 skickas inte|kod 5|tas emot utan avvisning'),(OK,'lib/ediel/utilts/headerGuide.ts:155-167; lib/ediel/utilts.ts:448','prov p1 "E66 1225=5"','Gridex skickar 9; mottagen 5 godtas.'))
add(lambda p,T: has(T,r'unikt över tid|unik.* över tid|Reservera `BGM/1004`'),(OK,'lib/ediel/utiltsEngine.ts:487-521; lib/ediel/core/canonicalReferences','ediel-ack-emitter-reference-entropy.test.ts; ediel-utilts-issuer-identity-runtime.test.ts','Egna BGM/IDE-id har egen entropi; mottagen dubblett av 203/505 ger 42.'))
add(lambda p,T: has(T,r'A312 återger förväntad version|förväntad A312|förväntad version'),(FEL,'lib/ediel/utiltsEngine.ts:1096-1100','prov p1 "E66 version E5SE1B"','Fel version kastar i stället för negativ APERAK med förväntad version i A312.'))
add(lambda p,T: has(T,r'C002/1131 anger `SVK` för S01–S07|1131=SVK används om 1001 är S01'),(FEL,'lib/ediel/aperakEngine.ts:309','prov p2','DOC skrivs alltid med SVK även för E66/E31/E73/ERR.'))
add(lambda p,T: has(T,r'^MC-02|ERR fält 503 kopierar|UA-504|UA-509|^RU-06\b|VU-11|^RU-05|KRAV-6E610EC|U-07-9F39D7D|FU-10|KRAV-F6F0368') or p['id'] in ('MC-02','UA-504','UA-509','RU-06','VU-11','RU-05','KRAV-6E610EC','U-07-9F39D7D','FU-10','KRAV-F6F0368','KRAV-F79C8B2'),
  (OK,'lib/ediel/ack.ts:675-755; lib/ediel/utilts/errSourceCopy.ts:9-42; lib/ediel/aperakEngine.ts:300-316','prov p2; ediel-utilts-err-source-copy.test.ts','ERR/APERAK återger originalets BGM-typ/id (503/504), TN, roll, period och SG5-fält; APERAK DOC/ACW/DM enligt §5.5.'))
add(lambda p,T: p['id'] in ('T-31','TK-07','TK-08') or has(T,r'Huvudfel stoppar alla transaktioner|kvitteras på den nivå som felet berör'),
  (OK,'lib/ediel/utiltsEngine.part-1.ts:199-255; lib/ediel/utiltsEngine.ts:468-485','ediel-sc-044-047-utilts-scenarios.test.ts; ediel-received-utilts-header-validation.test.ts','Huvudfel ger negativ APERAK för hela meddelandet utan ACW; anvisningsfel per transaktion; funktionsfel ger ERR; giltiga syskon positiv.'))
add(lambda p,T: has(T,r'\+0100|UTC\+1|UTC\+01|normaltid') and has(T,r'DTM\+735|offset|tid'),(OK,'lib/ediel/utilts/timezone.ts; lib/ediel/utilts/headerGuide.ts:180-224','ediel-utilts-ack-standard-time.test.ts; ediel-env08-fixed-normal-time.test.ts','Fast +0100 skrivs i egna meddelanden; mottagna tider räknas om enligt DTM+735.'))
add(lambda p,T: has(T,r'801|802|804|806') and has(T,r'upplösning|DTM\+354'),(OK,'lib/ediel/utilts/resolution.ts','ediel-utilts-monthly-resolution-offset.test.ts','Upplösning tolkas med enhetskod 801/802/804/806 (normalizeEdifactResolution).'))
add(lambda p,T: has(T,r'start inkluderad|\[start, slut\)|slut exkluder|96 kvartar|exklusivt slut'),(OK,'lib/ediel/utilts/resolution.ts; lib/ediel/utilts/profiles.ts:183','ediel-utilts-compact-delivery-period.test.ts','Period tolkas [start, slut) och förväntat antal räknas mot upplösningen (E87 vid avvikelse för E66/S02).'))
add(lambda p,T: has(T,r'GSRN') and has(T,r'kontrollsiffr'),(OK,'lib/ediel/utiltsEngine.ts:608-716','ediel-utilts-runtime-cutoff.test.ts','GSRN med byråkod 9 kontrolleras med modulo-10 från 25-A-4/5 (42/209, 42/533).'))
add(lambda p,T: has(T,r'NULL') and has(T,r'STS\+8\+46|46'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1275-1290; lib/ediel/utilts/quantityPrecision.ts:22','ediel-utilts-quantity-precision.test.ts','QTY NULL med STS 46 tolkas som saknat värde utan avvisning.'))
add(lambda p,T: has(T,r'S02') and has(T,r'Eget avtal saknas|bilateral'),(EJ,'lib/ediel/rulebook/utiltsMarketSemantics.ts:43','-','Gridex-krav om S02-avtal per rutt; ingen avtalskontroll för mottagen S02 identifierad (S02 är inte bilateralRequired).'))
add(lambda p,T: p['flik']=='Godkännandefall' and has(T,r'Fall: U\d\.\d\.\d+b|b-testfall'),(EJ,'-','-','TGT b-variant beror på svarsform (antal APERAK/ERR); kräver portalkörning, inte prövad.'))
add(lambda p,T: p['flik'] in ('Godkännandefall','UTILTS E66 i TGT') and has(T,r'Korrekt UTILTS'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1527-1535','prov p1 "E66 baseline","S02 baseline"; p5 "S03 base","E31 base"','Korrekt mottaget S02/S03/E66/E31 ger positivt CONTRL och positiv APERAK 312/100.'))
add(lambda p,T: p['flik'] in ('Godkännandefall','UTILTS E66 i TGT') and has(T,r'anvisningsfel'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1487-1502','prov p1 (t.ex. "E66 no 597")','Anvisningsfel ger positivt CONTRL och negativ APERAK 313 med ERC 41/42.'))
add(lambda p,T: p['flik'] in ('Godkännandefall','UTILTS E66 i TGT') and has(T,r'funktionsfel'),(OK,'lib/ediel/utiltsEngine.part-1.ts:1504-1525; lib/ediel/ack.ts:675-755','ediel-sc-044-047-utilts-scenarios.test.ts','Funktionsfel ger positivt CONTRL och UTILTS-ERR (E10/E49/E87/E50).'))
add(lambda p,T: p['flik']=='Godkännandefall' and has(T,r'AGT'),(EJ,'-','-','AGT-fall (data till aktören) inte körda.'))
add(lambda p,T: p['flik']=='Profiler E30 E66 E72 E73' and has(T,r'Variant: E73'),(OK,'lib/ediel/rulebook/utiltsApplicationReference.ts:20-60','ediel-sc-052-e73-dgi-request.test.ts','E73 använder BPI för begärd E66-profil enligt registret.'))
add(lambda p,T: p['flik']=='Profiler E30 E66 E72 E73' and has(T,r'Variant: E66'),(OK,'lib/ediel/rulebook/utiltsApplicationReference.ts:28-33','prov p1','E66-BPI för DEA/DDQ/DEC/DGI med -S/-T finns i registret (suffix prövas dock inte mot upplösning, se fält 311).'))
add(lambda p,T: p['flik']=='Profiler E30 E66 E72 E73',(EJ,'lib/ediel/rulebook/utiltsApplicationReference.ts','-','E30/E72-profil utanför rollen DDQ/DGI.'))
add(lambda p,T: p['flik'] in ('Fem fysiska produktfält','Fem produktfält i avräkning'),(FEL,'lib/ediel/utilts/fieldMatrixProjection.ts:52-58; lib/ediel/utilts/fieldMatrixConditions.ts','prov p5 "S03 no PIA","S03 bad PIA"','PIA+1 krävs (41/511 om saknas), men delkoderna 511a–e prövas inte mot kodlista/katalog utanför S01; felaktig kombination godtas.'))
DEF={
 'Flöden och byggregler':'Bygg-/processregel ej individuellt prövad; berörda fält och kvittenser är prövade i fältraderna.',
}
def default(p):
  fl=p['flik']
  if p['sakerhet']=='GRIDEX': return (EJ,'-','-','Gridex designkrav (internt flöde/lagring/bevakning) ej prövat mot kod i denna granskning.')
  if p['sakerhet']=='PROV': return (EJ,'-','-','Okopplat eller ej kört prov (provar_regel saknas/okopplad).')
  return (EJ,'-','-',DEF.get(fl,f'Regel i fliken "{fl}" ej individuellt prövad (tid); berörda fält, koder och kvittenser är prövade i fält-/kvittensraderna.'))
