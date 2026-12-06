# Field-level verdicts: V(type, field, status) -> (utfall, kodstalle, test, motivering)
FM='lib/ediel/rulebook/utiltsFieldMatrix.ts'
PROJ='lib/ediel/utilts/fieldMatrixProjection.ts:52-58,163'
HDR='lib/ediel/utilts/headerGuide.ts'
E73B='lib/ediel/utilts.ts:399-516'
ERRB='lib/ediel/ack.ts:675-755'
APB='lib/ediel/aperakEngine.ts:300-316'
PLAN='lib/ediel/utiltsEngine.part-1.ts:1473-1485'
RECV={'S02','S03','E31','E66','S05'}
FORBID_TX={'209','533','260b','260c','262','510','524','525','526','264','226','254','507a','513','505','506','511','245','512','532','508','223'}
OK='OK';FEL='FEL';SAK='SAKNAS I KODEN';EJ='EJ PRÖVAD'
def X(st): return st in ('X','–','-','None',None,'')
# --- receive verdicts for header fields (all receive types) ---
def hdr_recv(t,f):
  if f=='311': return (FEL,'lib/ediel/rulebook/utiltsApplicationReference.ts:152; lib/ediel/flows/inboundProcessing.ts:541','prov p1 "E66 bogus BPI","E66 no BPI","E66 T-ref but S suffix"',
     'Saknad/otillåten 311 kastar undantag (utilts_application_reference_not_allowed / canonical_ediel_application_reference_required) i stället för negativ APERAK 41/42 A904 311; -S-suffix på kvartsserie godtas positivt.')
  if f=='312':
    if t=='S02': return (OK,'lib/ediel/utiltsEngine.ts:450-466','prov p1 (S02 via s02SourceGuideHeaderIssues)','S02 ger 41/42 A904 312 vid saknad/fel version (E5SE5A).')
    return (FEL,'lib/ediel/utiltsEngine.ts:1096-1100; lib/ediel/utiltsEngine.part-1.ts:1076-1085','prov p1 "E66 version E5SE1B/E5SE4A"','Fel version kastar ediel_guide_resolution_missing, ingen negativ APERAK 42/A904 312; legacy-kontrollen anger dessutom A904 201 i stället för 312.')
  if f=='202': return (FEL,HDR+':116-142; lib/ediel/rulebook/utiltsRulebook.ts:291','prov p4 "E66 unknown BGM", ediel-utilts-runtime-cutoff.test.ts (S07 1131)','1131/3055 kontrolleras (41/42 A904 202), men okänd/otillåten dokumentkod kastar utilts_profile_not_found i stället för 42/A904 202 (legacy anger dessutom A904 201).')
  if f=='203': return (OK,HDR+':143-154; lib/ediel/utiltsEngine.ts:487-499','ediel-utilts-issuer-identity-runtime.test.ts','Saknat 203 ger 41/203; återanvänt 203 i samma avsändarnamnrymd ger 42/203.')
  if f=='204': return (OK,HDR+':155-167; lib/ediel/rulebook/fieldMatrix.ts:322','prov p1 "E66 1225=5/7"','5 och 9 godtas, annat värde 42/204, saknat 41/204.')
  if f=='313': return (FEL,HDR+':168-179; lib/ediel/rulebook/fieldMatrix.ts:323','prov p1 "E66 no 4343"','Saknad BGM/4343 ger negativ APERAK 41/A904 313; källan (T 24.A r7 §2.2, U) säger att utelämnad begäran inte är fel och att ordinarie kontroll/positiv kvittens ska ske. NA godtas (OK).')
  if f=='205': return (OK,HDR+':202-224','prov p1 "E66 no DTM137","future DTM137"','Saknat 41/205, framtida eller fel format 42/205.')
  if f=='206': return (OK,HDR+':180-201','prov p1 "E66 no 735"','Saknad 41/206, ogiltig 42/206; avvikande offset från annat land läses.')
  if f=='501': return (OK,HDR+':88-113; lib/ediel/rulebook/fieldMatrix.ts:325','prov p1 "E66 MKS 27"','23/27 godtas, annat 42/501, saknat 41/501.')
  if f=='502': return (FEL,HDR+':88-113; lib/ediel/rulebook/fieldMatrix.ts:326','prov p1 "E66 MKS E04", p5 "S03 MKS E02"','Skede prövas bara mot E02/E03/E04 globalt, inte mot typen (E66 med E04 och S03 med E02 godtas positivt).')
  if f in ('207','208'): return (OK,HDR+':23-87','prov p1 "E66 MS 4 digits"; ediel-utilts-runtime-cutoff.test.ts','NAD+MS/MR: Ediel-id fem siffror med SVK/260, GLN-kontrollsiffra, 41/42 med rätt A904.')
  if f=='509': return (FEL,HDR+':26-37','prov p1 "E66 no NAD role","E66 role XYZ"','Ogiltig roll ger 42/509, men saknad underordnad roll-NAD godtas positivt (ska ge 41/A904 509).')
  if f=='505': return (OK,'lib/ediel/utiltsEngine.ts:523-541; lib/ediel/utiltsEngine.ts:500-505','prov p1 "E66 no IDE id","E66 IDE 23"','IDE+24 krävs (41/42 A904 505); dubblett 42/505 via utfärdaridentitet.')
  return None
def recv_tx(t,f,st):
  st=('X' if X(st) else st)
  if st=='X':
    if f in FORBID_TX:
      return (FEL,PROJ,'prov p1 "E66 + NAD+DDK","+DTM368"; p5 "S03 + LOC172","E31 + DTM597"; ediel-utilts-field-projection.test.ts',
        f'Fält {f} används inte i {t} men ett medskickat värde ger negativ APERAK 42/A904 {f}; T 24.A r7 §7.5 säger att det inte får ge negativ kvittens.')
    return (OK,'lib/ediel/utilts/fieldMatrixProjection.ts:128-137','prov p5 "S03 + STS8"',f'Fält {f} (obs.-nivå) avvisas inte om det skickas med i {t} (T §7.5).')
  # R / D / O
  if f=='209':
    if t in ('S02','E66'): return (OK,'lib/ediel/utilts/profiles.ts:157; lib/ediel/utiltsEngine.ts:656-716','prov p1 "E66 no LOC172"; ediel-utilts-runtime-cutoff.test.ts','Saknad 41/209; fel byråkod/GS1-kontrollsiffra 42/209 (25-A-5).')
  if f=='533': return (OK,'lib/ediel/utiltsEngine.ts:613-654','ediel-utilts-runtime-cutoff.test.ts (533)','LOC+175 kontrolleras: saknat värde 41/533, fel byråkod/kontrollsiffra 42/533.')
  if f=='260a': return (OK,'lib/ediel/utilts/profiles.ts:158; lib/ediel/utiltsEngine.ts:543-606','prov p5 "S03 no LOC239", p1 "E66 area 4ch"','Saknat nätområde där det krävs 41/260a; fel format 42/260a; Exchange-scope prövas.')
  if f in ('260b','260c'): return (OK,'lib/ediel/utiltsEngine.ts:584-604','ediel-utilts-runtime-cutoff.test.ts','260b/260c prövas som par (41 när en saknas) och krävs vid Exchange.')
  if f in ('262','510','524','525','526','507a','507b'):
    return (SAK,'lib/ediel/utilts/fieldMatrixProjection.ts:129; lib/ediel/utilts/fieldMatrixConditions.ts','prov p5 "S03 no DDK","E31 no DDQ"',f'Villkorat fält {f} i {t}: produktvillkoret utvärderas inte (dependent_condition, villkor bara för S01); saknat fält när villkoret är uppfyllt ger ingen 41/A904 {f}.')
  if f=='506': return (FEL,PROJ+'; lib/ediel/utilts/profiles.ts','prov p1 "E66 no LIN","E66 LIN bad"','Saknad 506 ger 41/506, men otillåten produktkod (t.ex. 1234567890123) godtas positivt (ska ge 42/506).')
  if f=='511': return (FEL,PROJ+'; lib/ediel/utilts/fieldMatrixConditions.ts','prov p5 "S03 no PIA","S03 bad PIA"','Saknad PIA ger 41/511, men felaktig femdelad produktkombination godtas positivt utanför S01 (varken 42/511 eller E29).')
  if f=='245': return (OK,PROJ+'; lib/ediel/utiltsEngine.part-1.ts:1159-1175','ediel-utilts-compact-delivery-period.test.ts','Saknad 41/245; fel periodformat 42/245.')
  if f=='512': return (OK,'lib/ediel/utiltsEngine.part-1.ts:1305-1307; '+PROJ,'prov p1 "E66 no 597"; ediel-sc-043-utilts-field-512.test.ts','Saknad registreringstid 41/512.')
  if f=='532': return (OK,PROJ,'prov p1 "S02 no 368", p5 "E31 no 368"','Saknad 532 ger 41/532.')
  if f=='508': return (OK,'lib/ediel/utilts/profiles.ts:163; lib/ediel/utiltsEngine.part-1.ts:1141-1157','prov p1 "E66 no DTM354","S02 res 15"','Saknad 41/508; fel upplösning (S02 ≠ 1:802) 42/508.')
  if f=='223': return (FEL,PROJ+'; lib/ediel/rulebook/utilts25A4.ts:86,196-205','prov p1 "E66 STS7 XX9","E66 STS7 Z03", p5 "E31 bad 223"','Saknad 223 ger 41/223, men otillåten kod (även Z03 som tagits bort 2026-10-01) godtas positivt; ska ge 42/A904 223. assertUtiltsTransactionReasonAllowed anropas inte i mottagningen.')
  if f=='264': return (FEL,'lib/ediel/utilts/profiles.ts:168; lib/ediel/utilts/quantityUnitScope.ts:81','prov p1 "E66 no MEA","E66 MEA WH"','Saknad enhet 41/264, men ogiltig enhetskod ger UTILTS-ERR E73 i stället för negativ APERAK 42/A904 264.')
  if f=='226': return (OK,'lib/ediel/utilts/fieldMatrixProjection.ts:129','ediel-utilts-field-projection.test.ts','Villkorat 226 avvisas inte när det saknas eller avviker (UTILTS-V33-CHK-226); ingen negativ kvittens.')
  if f=='254': return (FEL,PROJ,'prov p5 "S03 no CCI E02","E31 no CCI E02","E31 bad 254"','254 är R men saknad CCI+++E02/CAV eller otillåten kod godtas positivt (ska ge 41/42 A904 254).')
  if f=='513': return (FEL,PROJ,'prov p1 "E66 no CCI E12","E66 CAV E99"; p5 "S03 no CCI E12"','513 är R men saknad CCI+++E12/CAV eller otillåten kod godtas positivt (ska ge 41/42 A904 513).')
  if f=='514': return (OK,'lib/ediel/core/unsmGrammar.generated.json (SG8/SEQ M)','prov p1 "E66 no SEQ"','SEQ är M i SG8; saknad SEQ ger negativt CONTRL.')
  if f=='515': return (OK,'lib/ediel/utiltsEngine.part-1.ts:1205-1222; lib/ediel/utilts/profiles.ts:169','prov p5 "S03 no QTY"; ediel-utilts-s02-required-scope.test.ts','Saknad 515 ger 41/515.')
  if f=='516':
    if st=='R': return (FEL,'lib/ediel/utiltsEngine.part-1.ts:1205-1246; lib/ediel/utilts/profiles.ts:169','prov p5 "E31 no QTY","E31 neg"','Saknad 516 ger 41 men med A904 511a respektive QTY/6060 i stället för 516; negativt aggregerat värde ger 41/511a i stället för UTILTS-ERR E98 (K-07).')
    return (SAK,'lib/ediel/utilts/fieldMatrixProjection.ts:130; lib/ediel/utilts/quantityPrecision.ts:28','prov p1 "E66 4 decimals"',f'Villkorat obs.-fält 516 i {t}: bara decimalkontroll (E51); villkorsstyrd 41/516 saknas (branch_condition).')
  if f in ('527','224','517','530a','309','521','530b','259','520','522','269a','523','269b'):
    return (SAK,'lib/ediel/utilts/fieldMatrixProjection.ts:130','-',f'Obs.-fält {f} i {t} är villkorat; villkoret utvärderas inte (branch_condition) och ingen 41/42 A904 {f} byggs (endast E51-decimaler för 517/521 och legacy 224-kontroll för kvalificerare 101/203/204).')
  return (EJ,FM,'-',f'Fält {f} ({st}) i {t}: ingen särskild kontroll identifierad.')
def send_e73(f,st):
  st=('X' if X(st) else st)
  if st=='X': return (OK,E73B,'prov p2 "E73 E66/S02"',f'Fält {f} används inte i E73 och byggs inte.')
  d={'311':(OK,'lib/ediel/utilts.ts:501-513','ediel-sc-052-e73-dgi-request.test.ts','BPI för begärd typ (t.ex. 23-DDQ-E66-T, 23-DGI-E66-S); generisk E73-BPI avvisas.'),
   '312':(OK,'lib/ediel/utilts.ts:537-546','prov p2','UNH ...:E5SE5A.'),
   '202':(OK,'lib/ediel/utilts.ts:448','prov p2','BGM+E73::260 utan 1131.'),
   '203':(OK,'lib/ediel/utilts.ts:448,527-531','prov p2','Eget BGM-id, an..35 kontrolleras i preflight.'),
   '204':(OK,'lib/ediel/utilts.ts:448','prov p2','BGM/1225=9.'),
   '313':(OK,'lib/ediel/utilts.ts:448','prov p2','BGM/4343=AB.'),
   '205':(OK,'lib/ediel/utilts.ts:223-227,449','prov p2','DTM+137 i fast UTC+1, format 203.'),
   '206':(OK,'lib/ediel/utilts.ts:450','prov p2','DTM+735:?+0100:406.'),
   '501':(OK,'lib/ediel/utilts.ts:451','prov p2','MKS+23.'),
   '502':(FEL,'lib/ediel/utilts.ts:451','prov p2 "E73 S02"','Skede hårdkodat E02; vid begäran av S02 ska E04 användas (värdet enligt efterfrågad typ).'),
   '207':(OK,'lib/ediel/utilts.ts:423-425,453','prov p2','NAD+MS+<femsiffrigt>:SVK:260.'),
   '208':(OK,'lib/ediel/utilts.ts:423-425,454','prov p2','NAD+MR+<femsiffrigt>:SVK:260.'),
   '509':(FEL,'lib/ediel/utilts.ts:453-455','prov p2 "E73 E66/S02"','Underordnad roll-NAD (avsändarens roll, t.ex. NAD+DDQ/NAD+DGI) byggs inte i E73; fältet är R.'),
   '505':(OK,'lib/ediel/utilts.ts:457-458','prov p2','IDE+24+<eget transaktions-id>.'),
   '209':(OK,'lib/ediel/utilts.ts:457-460','prov p2','LOC+172+<GSRN>::9.'),
   '533':(SAK,E73B,'prov p2','LOC+175 (reglerobjekt vid begäran av E66) kan inte byggas.'),
   '260a':(OK,'lib/ediel/utilts.ts:462-464','prov p2','LOC+239+<område>:SVK:260 när nätområde finns.'),
   '506':(OK,'lib/ediel/utilts.ts:429-433,466','prov p2','LIN+++8716867000030:::9.'),
   '245':(OK,'lib/ediel/utilts.ts:229-234,468-471','prov p2','DTM+324 format 719, fast UTC+1.'),
   '223':(FEL,'lib/ediel/utilts.ts:497','prov p2','STS+7++E73::260 byggs; E73 är ingen tillåten 223-kod. 223 ska vara anledningen i det begärda meddelandet (t.ex. E88/Z01).'),
   '503':(OK,'lib/ediel/utilts.ts:500-513','prov p2; ediel-sc-052-e73-requested-type-rff.test.ts','RFF+E66 respektive RFF+S02 utan 1154.'),
   '513':(FEL,'lib/ediel/utilts.ts:497-499','prov p2','CCI+++E12::260/CAV+E17::260 byggs inte i E73 (fältet är R); i stället skickas FTX+ZZZ+++Consumption.'),
  }
  return d.get(f,(EJ,E73B,'-',f'E73 fält {f} ({st}) ej särskilt prövat.'))
ERRRECV='Mottagning: inkommande UTILTS-ERR får alltid positiv APERAK utan anvisningskontroll ('+PLAN+'; prov p3 "ERR no STS E01"), så saknat/fel fält ger inte negativ APERAK.'
def send_err(f,st):
  st=('X' if X(st) else st)
  copyf={'209','533','260a','260b','260c','262','510','524','525','526','511','245','223'}
  if f in copyf: return (FEL,'lib/ediel/utilts/errSourceCopy.ts:9-42; '+PLAN,'ediel-utilts-err-source-copy.test.ts; prov p3','Sändning OK: kopierar originalets SG5-fält. '+ERRRECV)
  d={'311':'Återger originalets UNB/0026 (prov p2).','312':'E5SE5A.','202':'BGM+ERR::260.','203':'Eget dokument-id.','204':'BGM/1225=9.','313':'BGM/4343=AB.',
     '205':'DTM+137 normaltid.','206':'DTM+735:?+0100:406.','501':'MKS kopieras från originalet.','502':'MKS kopieras från originalet.','207':'NAD+MS = originalets mottagare.',
     '208':'NAD+MR = originalets avsändare.','509':'Originalets underordnade roll kopieras.','505':'Eget IDE+24 per avvisad transaktion.','528':'STS+E01::260+41.',
     '503':'RFF+<originalkod>:<original-BGM>.','504':'RFF+<originalkod>:<original-BGM>.','529':'RFF+TN:<original-IDE>.'}
  if f=='531': return (FEL,'lib/ediel/ack.ts:608-628,738-751; lib/ediel/utiltsEngine.part-1.ts','prov p2 "ERR E10","ERR E87+E50"','STS+E01::260+41+<kod>::260 byggs, men kodvalet är ofullständigt: E29/E16/E18/E55/E47 genereras aldrig, E98 för aggregat blir APERAK 41/511a, E87 saknas för E31/S03/S05, E87 skrivs om till E10 utan objektkontext, standard E14 vid tom text. '+ERRRECV)
  if f in d: return (FEL,ERRB+'; '+PLAN,'prov p2 "ERR E10"; prov p3','Sändning OK: '+d[f]+' '+ERRRECV)
  return (EJ,ERRB,'-','ERR fält '+f+' ej särskilt prövat.')
def send_aperak(f):
  d={'A311':(OK,'lib/ediel/ack.ts:812-822','prov p2 "APERAK neg/pos"','Återger mottagen UNB/0026.'),
   'A312':(OK,'lib/ediel/aperakEngine.ts','prov p2','UNH APERAK:D:04A:UN:E5SE5A.'),
   'A202':(OK,'lib/ediel/utilts/utiltsAperak.ts:7-8; '+APB,'prov p2','BGM 312 positiv, 313 negativ.'),
   'A203':(OK,APB,'ediel-ack-emitter-reference-entropy.test.ts','Eget unikt dokument-id.'),
   'A204':(OK,APB,'prov p2','BGM/1225=9 utan 4343.'),
   'A205':(OK,APB,'ediel-utilts-ack-standard-time.test.ts','DTM+137 normaltid format 203.'),
   'A206':(OK,APB,'prov p2','DTM+735:?+0100:406.'),
   'A503':(FEL,'lib/ediel/aperakEngine.ts:309','prov p2 "APERAK neg/pos" (DOC+E66:SVK:260)','DOC skrivs alltid med 1131=SVK; källan anger SVK bara för S01–S07 (exempel DOC+E66::260+12345). E30/E31/E66/E72–E74/ERR får fel C002/1131.'),
   'A504':(OK,'lib/ediel/aperakEngine.ts:286,309','prov p2','DOC/C503/1004 = originalets BGM/1004.'),
   'A207':(OK,'lib/ediel/aperakEngine.ts:310','prov p2','NAD+MS = originalets juridiska mottagare.'),
   'A208':(OK,'lib/ediel/aperakEngine.ts:311','prov p2','NAD+MR = originalets juridiska avsändare.'),
   'A509':(OK,'lib/ediel/aperakEngine.ts:312-314','prov p2','Originalets underordnade roll kopieras.'),
   'A902':(OK,'lib/ediel/aperakEngine.ts','prov p2','ERC+100/41/42::260.'),
   'A904':(OK,'lib/ediel/aperakEngine.ts','prov p2','FTX+AAO++<fält>::260 vid 41/42.'),
   'A905':(OK,'lib/ediel/utilts/aperakSourceText.ts','ediel-utilts-aperak-source-text.test.ts','OK / MANDATORY FIELD MISSING / INCORRECT DATA <värde>.'),
   'A906':(OK,'lib/ediel/aperakEngine.ts','prov p2','RFF+DM:<eget transaktionsnr>.'),
   'A505':(OK,'lib/ediel/aperakEngine.ts:422','ediel-received-utilts-header-validation.test.ts','RFF+ACW per transaktion; utelämnas vid huvudfel.'),
  }
  return d.get(f,(EJ,APB,'-','APERAK-fält '+f+' ej prövat.'))
def V(t,f,st,mode='both'):
  """t=message type, f=field, st=status"""
  if f.startswith('A'): return send_aperak(f)
  if t=='E74': return (SAK,'lib/ediel/rulebook/utiltsMarketSemantics.ts:52; lib/ediel/utilts.ts:399-400','-','Gridex har ingen E74-byggare (E74 är manual_review och inte sändbar); fält '+f+' kan inte byggas.')
  if t=='S07' and mode!='recv': return (SAK,'lib/ediel/rulebook/utiltsMarketSemantics.ts:46; lib/ediel/utilts.ts:399-400','-','Ingen S07-byggare (S07 manual_review); sändning av fält '+f+' saknas. Mottagning: se fältkontroll.')
  if t=='E73': return send_e73(f,st)
  if t=='ERR': return send_err(f,st)
  if t in RECV or t=='S07':
    h=hdr_recv(t,f)
    if h: return h
    return recv_tx(t,f,st)
  return None
