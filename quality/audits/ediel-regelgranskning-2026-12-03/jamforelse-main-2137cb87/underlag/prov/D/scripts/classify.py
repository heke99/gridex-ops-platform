import gzip,json,collections,re,sys
JMF='<JMF>'
exec(open(JMF+'/D/lib.py').read())
LINE={}
for i,l in enumerate(open(WT+'lib/ediel/prodat/prodat26AFieldMatrix.ts'),1):
  m=re.search(r"fieldNumber:'([^']+)'",l)
  if m: LINE[m.group(1)]=i
def MAT(f):
  f={'END_USER_GROUP':'END_USER_GROUP','INSTALLATION_GROUP':'INSTALLATION_GROUP'}.get(f,f)
  if f.startswith('X?') and 'IV' in f: f='INVOICEE_GROUP'
  return f'lib/ediel/prodat/prodat26AFieldMatrix.ts:{LINE[f]}' if f in LINE else 'lib/ediel/prodat/prodat26AFieldMatrix.ts:38-115'
SEND='lib/ediel/intent/renderers/servicePermission.ts:45-74'
RT='lib/ediel/core/runtimeDecision.ts:453'
SUBREQ='lib/ediel/prodat/prodatSubtypeRequirement.ts:19-30'
ESREF='lib/ediel/rulebook/guideRegistry.ts:15-23; lib/ediel/core/futureCapabilityPolicy.ts:16-21'
V27='lib/ediel/rulebook/guideRegistry.ts:128-135; lib/ediel/rulebook/versionSelector.ts:61'
INGAP='lib/ediel/rulebook/canonicalPolicyFieldValidator.ts:303-304; lib/ediel/rulebook/prodatZ14Policy.ts:15-19'
Z18E37='lib/ediel/services/evidenceReview.ts:9; lib/ediel/intent/renderers/servicePermission.ts:69; lib/ediel/prodat/prodatPermissionAckFields.ts:47'
REPEAT='supabase/migrations/20260930184042_ediel_service_administration_commands_v1.sql:338-348; lib/ediel/services/commands.ts:4-15'
PRIOR='lib/ediel/prodat/prodatPriorPermissionFlow.ts:63-101'
DIAG='lib/ediel/prodat/prodatDiagnosticProjection.ts:36-39'
ACKF='lib/ediel/prodat/prodatPermissionAckFields.ts:47'
DEAD='lib/ediel/rulebook/deadlinePolicy.ts:363-384'
TIMING='lib/ediel/services/requestTiming.ts:10-21'
REPPOL='lib/ediel/rulebook/prodatReportingPermissionPolicy.ts:20-150'
RZ14='lib/ediel/prodat/receivedZ14ReportingContext.ts:118-156'
STATE='lib/ediel/permissions/permissionStateMachine.ts:31-59; lib/ediel/permissions/permissionEngine.ts:26-55'
Z14H='lib/ediel/permissions/z14HandleResponse.ts:4-17'
Z15H='lib/ediel/permissions/z15HandleTermination.ts:4-17'
REG='lib/ediel/rulebook/prodatSubtypeRegistry.ts:54-70'
APPREF='lib/ediel/rulebook/prodatApplicationReference.ts:17-21'
SEQ='lib/ediel/prodat/prodatAckMessageFunction.ts:79'
DUP='lib/ediel/inbound/duplicateResponses.ts:69'
PART='lib/ediel/permissions/permissionMarketTransition.ts:35-71'
ECP='lib/ediel/transportReadiness.ts:39,101-105'
REPORT='lib/ediel/services/reporting.ts:12-13'
PURP='lib/ediel/prodat/prodatReportingPermissionContext.ts:5; lib/ediel/prodat/prodatIncomingReportingPurpose.ts:32'
T={'Z13V':'__tests__/ediel-at-z13v-esco-profile.test.ts','Z13VH':'__tests__/ediel-at-z13vh-esco-profile.test.ts',
   'Z14V':'__tests__/ediel-at-z14v-esco-profile.test.ts','Z14VH':'__tests__/ediel-at-z14vh-esco-profile.test.ts','Z14N':'__tests__/ediel-at-z14n-esco-profile.test.ts',
   'Z15V':'__tests__/ediel-at-z15v-esco-profile.test.ts','Z15VH':'__tests__/ediel-at-z15vh-esco-profile.test.ts','Z15C':'__tests__/ediel-at-z15c-z18v-esco-profile.test.ts','Z18V':'__tests__/ediel-at-z15c-z18v-esco-profile.test.ts'}
TREQ='__tests__/ediel-at-z13-esco-required-fields.test.ts'; TIN='__tests__/ediel-z14-incoming-source-required-fields.test.ts'
TTIME='__tests__/ediel-service-request-timing.test.ts'; TPART='__tests__/ediel-sc-016-partial-permission-membership.test.ts'
TOWN='__tests__/ediel-permission-own-partition.test.ts'; TACK='__tests__/ediel-prodat-permission-ack.test.ts'
TRESP='__tests__/ediel-esco-03-05-permission-responses.test.ts'; T18='__tests__/ediel-esco-08-z18-fields.test.ts'
TREP='__tests__/ediel-prodat-reporting-permission.test.ts'
SOND='egen sond (ej i repo)'
SEND_V={'Z13V','Z13VH','Z18V'}; RECV_V={'Z14V','Z14VH','Z14N','Z15V','Z15VH','Z15C'}
def R(u,k,t,m): return (u,k,t,m)
ES_RX=re.compile(r'energidel|Z1[3458]S\b|S19|delad el|delade el')
def is_es(p):
  return bool(ES_RX.search(p['flik']+' '+p['meddelande']+' '+p['regel'])) or p['id'].endswith('-ED') or '-ED-' in p['id']
SAK_ES=lambda p: R('SAKNAS I KODEN',ESREF,'',"Energidelning är hållen: EDIEL_ENERGY_SHARING_CAPABILITY activation 'held'; assertEdielFutureCapabilityHeld kastar alltid. Inget energidelningsflöde (S17-gren jan–mar 2027 eller S19/Z1xS) kan byggas eller särskiljas.")
SAK_27=lambda p: R('SAKNAS I KODEN',V27,'',"Gäller från 2027-04-01 (27.A). Koden har bara PRODAT 26-A/E2SE6A (effectiveTo null) och inget E2SE7A/27.A-stöd; regeln kan inte uppfyllas datumstyrt. Ev. likalydande 26.A-regel prövas på egen rad.")

# ---------- field rows -----------
def field_row(p):
  v=kv(p,'Variant'); f=fieldkey(p); ap=kv(p,'Tillämpad status','Status')
  if v in SEND_V:
    if v=='Z18V' and f=='324':
      return R('FEL',Z18E37,SOND,"Z18-modellen anger B77–B80; koden tillåter E37 som avslutsorsak (enum i evidenceReview/administration) och renderar den i Z18; utgående Z18 med E37 godtas av validering (sond).")
    multi='-SG8-N' in p['id']
    extra=' Z13 skickas alltid med ett SG8 (reporting.ts:13 kräver exakt ett objekt), så SG8-N-villkoret inträffar inte.' if multi and v.startswith('Z13') else ''
    if ap in ('UTELÄMNA',) or ap.startswith('-'):
      return R('OK',SEND+'; '+MAT(f),T.get(v,''),f"Fält {f} utelämnas i {v}: rendererad tråd saknar fältet (sond/test av utkast), matrisen har '-' för huvudtypen.{extra}")
    return R('OK',SEND+'; '+MAT(f),T.get(v,''),f"{v} byggs med fält {f} enligt väg/format (sond av buildServicePermissionDraft: BGM+{v[:3]}, CCI++Z13/CAV+{'S18' if v=='Z13VH' else 'S17'}, E2SE6A, 23-DGI-PRODAT).{extra}")
  if v in RECV_V:
    main=v[:3]
    path=kv(p,'Fysisk väg','Fysisk fältväg')
    if f in ('316','233') and ('3035=' in path and '3039' not in path and '3207' not in path): f='GROUP_'+f
    if f=='316' and ap.startswith('R'):
      return R('FEL',MAT('316')+'; '+DIAG,SOND,f"Mottagarkontroll: 'Ingen kontroll, varken om fältet finns eller saknas (Bil. 4 s. 121)'. Koden behandlar 316 som R och ger negativ APERAK ERC 41/A904 316 när NAD+UD/3207 saknas i {v} (sond).")
    if f=='205':
      return R('FEL',MAT('205')+'; '+RT,SOND,f"Bilaga 4: framtida skapandedatum ska anges som fel på f205. Mottagen {main} med DTM+137 år 2099 godkänns med positiv APERAK (sond).")
    if main=='Z14' and v!='Z14N' and f in ('217','222','513','260','233'):
      what={'217':'okänd mätmetod (Z99/Z05) och dubbel CCI Z04','222':'okänd frekvens (:::Z) och dubbel CCI Z12','513':'okänd riktning (E99) och dubbel CCI Z22','260':'nätområde med fel längd (SYLONG) eller dubbel RFF+Z05','233':'NAD+IT med annat id än LIN/209'}[f]
      return R('FEL',INGAP+'; '+MAT(f),SOND,f"Mottagen {v} med {what} godkänns med positiv APERAK. Kodlistor/entydighet i prodatZ14Policy körs bara utgående; inkommande filtrerar bort Z14-beroende fält (canonicalPolicyFieldValidator).")
    if main=='Z15' and f=='260':
      return R('FEL',MAT('260')+'; '+RT,SOND,"Format 'treställig områdeskod': mottagen Z15 med RFF+Z05:SYLONG godkänns med positiv APERAK; endast närvaro kontrolleras (sond).")
    if f.startswith('GROUP_'): f={'GROUP_316':'END_USER_GROUP','GROUP_233':'INSTALLATION_GROUP'}[f]
    ref=RT+'; '+MAT(f)+('; '+SUBREQ if main=='Z14' else '')
    if ap in ('UTELÄMNA','D-FALSKT') or ap.startswith('-'):
      return R('OK',ref,T.get(v,''),f"Fält {f} ska utelämnas i {v}; extra fält ger ingen negativ APERAK (sond: Z14N med RFF+Z09/DTM+90/NAD+UD, Z15V med NAD+IT/DTM+90/CCI Z24 godkänns).")
    return R('OK',ref,T.get(v,'')+('; '+TIN if main=='Z14' else ''),f"{v}: fält {f} kontrolleras enligt status/väg; saknat obligatoriskt fält ger ERC 41/A904 {f}, fel kod 42 (sond och test).")
  return None

def classify(p):
  pid=p['id']; fl=p['flik']
  if pid in OVR: return OVR[pid](p) if callable(OVR[pid]) else OVR[pid]
  if p['sakerhet']=='PROV':
    return prov(p)
  if p['giltig_fran']=='2027-04-01': return SAK_27(p)
  if p['giltig_fran']=='2027-01-01': return SAK_ES(p)
  if fl=='Fält vid energidelning' or is_es(p): return SAK_ES(p)
  if fl in ('Fält för Z13 och Z14','Fält för Z15 och Z18'):
    r=field_row(p)
    if r: return r
  if fl=='Fält per meddelande':
    f=p['falt']; m=p['meddelande'][:3]
    return R('OK',MAT(f if f!='X' else 'END_USER_GROUP'),T.get(m+'V',''),f"Tryckt status för fält {f} i {m} överensstämmer med kodens 26.A-matris för huvudtypen ({'sänds' if m in ('Z13','Z18') else 'tas emot'} av Gridex).")
  if fl=='Fältkombinationer avslut': return combo(p)
  if fl in ('Marknadsfält Z13 och Z14','Marknadsfält Z15 och Z18'):
    v=kv(p,'Variant') or p['id'].split('-F-')[0]; f=p['id'].split('-F-')[-1]
    fk={'Anläggning':'INSTALLATION_GROUP','Elanvändare':'END_USER_GROUP'}.get(f,f)
    if v in SEND_V: return R('OK',SEND+'; '+MAT(fk),T.get(v,''),f"{v} byggs med fält {f} enligt regeln (sond av utkast: 23-DGI-PRODAT, AB, rätt F223, utelämnade '-'-fält).")
    return R('OK',RT+'; '+MAT(fk)+('; '+SUBREQ if v.startswith('Z14') else ''),T.get(v,''),f"Mottagen {v}: fält {f} hanteras enligt status (obligatoriskt kontrolleras, utelämnade/extra fält avvisas inte).")
  return None

def combo(p):
  k=p['kolumner']; v=k['Variant']; s322=k['F322']; s324=k['F324']; out=k['Fältutfall']
  if v=='Z18V':
    if s324=='E37':
      if s322=='—': return R('FEL',Z18E37,SOND,"Z18V med F324=E37 ('Källskillnad vid E37'): Z18-modellen anger B77–B80, men koden tillåter och bygger E37 i Z18 och validerar det som giltigt (sond).")
    if s322!='—': return R('OK',SEND,T['Z18V'],f"Z18V byggs aldrig med F322 (renderaren sätter ingen CCI Z23 för Z18; matrisen har '-'); kombinationen med F322={s322} kan inte uppstå.")
    if s324=='—': return R('OK',SEND+'; '+ACKF,T['Z18V'],"Z18 utan F324 kan inte valideras: 324 är R för Z18 och saknat fält stoppar utkastet (test 'Z18V refuses missing required termination field 324').")
    return R('OK',SEND,T['Z18V'],f"Z18V med S17 och F324={s324} byggs och valideras (sond/test).")
  ref=ACKF+'; '+RT
  if out.startswith('Byggfel'):
    why='saknat F322' if s322=='—' else ('saknat F324' if s324=='—' else f'F322={s322} hör inte till Z15')
    return R('OK',ref,T.get(v,''),f"Mottagen {v} med {why} avvisas med negativ APERAK (41/42 A904 322/324) enligt sond och profiltest.")
  return R('OK',ref,T.get(v,''),f"Mottagen {v} med F322={s322}, F324={s324} godtas och prövas vidare mot tidigare tillstånd (prodatPriorPermissionFlow).")

PFAIL={}
for s in ['030','031','036','041','042','045','046','058','059','065','082','086','119']:
  for v in ('Z14V','Z14VH'): PFAIL[f'V30-{v}-{s}']=s
PFAIL['V30-Z14V-006']='006'
def prov(p):
  pid=p['id']; tgt=p['provar_regel']
  if pid in PFAIL:
    return R('FEL',INGAP+'; '+RT,SOND,f"Provet förväntar negativ APERAK (42) för ogiltigt/dubblerat innehåll men mottagen Z14 godkänns (eller går till manuell granskning) i koden (sond). Rapporteras mot {tgt}.")
  if p['flik'] in ('Lokala fältprov energidelning','Lokala byggprov energidelning') or is_es(p):
    if re.search(r'S19 är okänd i 26\.A',p['regel']): return R('OK',REG+'; '+RT,SOND,"S19 avvisas under 26.A med negativ APERAK 42/A904 223 (sond: Z14/Z15 med S19).")
    if re.search(r'S18 (är inte tillåten för Z18|ej tillåten i Z18)',p['regel']): return R('OK',REG,'',"Registret tillåter S18 (VH) bara i Z13/Z14/Z15, inte i Z18.")
    return R('SAKNAS I KODEN',ESREF,'',f"Provet avser energidelningsmeddelande ({p['meddelande']}) som koden håller; provet kan inte köras. Mål: {tgt}.")
  if tgt in RES: 
    u,k,t,m=RES[tgt]
    return R(u,k,t,f"Kopplat prov; utfall enligt {tgt}: {m}"[:300])
  if tgt.startswith(('FK-P27','P27-')) or tgt=='Q16':
    return R('SAKNAS I KODEN',V27,'',f"Provet prövar 27.A-regeln {tgt}; E2SE7A/27.A saknas i koden.")
  if tgt in ('ENV-UNA-1','ENV-UNB-S002-0004'):
    return R('OK','lib/ediel/core/una.ts; lib/ediel/core/edifactEnvelopeCodec.ts',T['Z15VH'],f"Kuvertregeln {tgt}: UNA med alternativa skiljetecken och UNB-identiteter tolkas (profiltester körs med tre alfabet). Ombytt teknisk UNB är öppen fråga L-Svk14/L-Svk33.")
  if tgt in ('BD-04','VP-07'): return R('OK',APPREF+'; '+SEND,T['Z13V'],f"{tgt}: 23-DGI-PRODAT i UNB/0026 och BGM/4343=AB i egen DGI-PRODAT (sond av utkast).")
  if tgt in ('FK-PF-Z13V-261','FK-PF-Z13V-321'): return R('OK',SEND+'; lib/ediel/intent/renderers/servicePermission.ts:39',TREQ,f"{tgt}: Z13 kräver ANJ (avtalsreferens) och sätter DTM+91 vid begränsad period; utkast utan ANJ vägras.")
  if tgt=='FK-PF-Z14V-260':
    if 'FEL' in p['id']: return R('FEL',MAT('260')+'; '+INGAP,SOND,"TGT 8.2.1 avsiktligt felaktigt Z14V med fel F260: koden kontrollerar bara närvaro av RFF+Z05 i mottagen Z14V (fel längd/okänt område godkänns, sond).")
    return R('OK',MAT('260')+'; '+SUBREQ,TIN,"F260 krävs i positiv Z14 (D→R per undertyp); saknat fält ger 41/A904 260 (sond).")
  return None

def OK(k,t,m): return R('OK',k,t,m)
def EJ(m,k=''): return R('EJ PRÖVAD',k,'',m)
def SAK(k,m): return R('SAKNAS I KODEN',k,'',m)
def FEL(k,t,m): return R('FEL',k,t,m)
OVR={}
def o(ids,val):
  for i in ids.split(): OVR[i]=val
# Meddelanden och undertyper
o('MSG-P-Z13V',OK(SEND+'; '+REG,T['Z13V'],'Z13V byggs med BGM Z13, F223=S17, LIN utan anläggnings-id och kräver ANJ/avtalsunderlag (servicePermission.ts:38-40).'))
o('MSG-P-Z13VH',OK(SEND+'; '+DEAD,T['Z13VH'],'Z13VH byggs med S18; 302/321 krävs och får inte vara framtida (deadlinePolicy 363-375, prodatReportingPermissionPolicy FUTURE_END).'))
o('MSG-P-Z14V MSG-P-Z14VH MSG-P-Z14N',OK(RT+'; '+Z14H,T['Z14V']+'; '+T['Z14N'],'Mottagen Z14V/VH/N tolkas per undertyp (S17/S18/Z96) och ger tillståndsövergång active/A13/A76.'))
o('MSG-P-Z15V MSG-P-Z15VH MSG-P-Z15C',OK(RT+'; '+PRIOR+'; '+Z15H,T['Z15V']+'; '+T['Z15VH']+'; '+T['Z15C'],'Mottagen Z15V/VH/C godtas och korreleras mot tidigare tillstånd/Z18/Z15 (Z15VH stöds, policy subtype VH).'))
o('MSG-P-Z18V',OK(SEND,T['Z18V'],'Z18V byggs med S17, F325 tillstånds-id, F327, F324 och separat LI.'))
# Flöden och byggregler
o('SF-07',FEL(INGAP,SOND,'HÄRLEDD: identitet = id + 3055. Mottagen Z14V där NAD+IT har annat id eller annan 3055 än LIN godkänns; 233=209-kontrollen finns bara utgående.'))
o('SF-08',EJ('GRIDEX-krav om verkställd återkallelse i köade export-/faktureringsflöden; DB-logiken för grants (ediel_data_access_grants) ej spårad i sin helhet.'))
o('SF-17',OK(Z15H+'; '+ACKF,TRESP,'Orsakerna B79/B80/E37/B77/B78 hålls isär och ger skilda tillstånd (z15HandleTermination).'))
o('SF-19',SAK(ESREF,'Energidelningens definitioner (förnybart, 250/50/43/6 MW, organisatör) finns inte; kapabiliteten är hållen.'))
o('SF-19-SVAR',OK('lib/ediel/intent/renderers/servicePermission.ts:39; lib/ediel/flows/prodatServicePermission.ts:39',TREQ,'Z13 kräver avtalsreferens (ANJ) och legal ESCO-roll; ingen automatisk behörighet.'))
o('SF-20 KRAV-925A2C8',OK(PART,TPART+'; '+TOWN,'Positivt Z14 ger tillstånd bara för listade objekt; per-objekt-manifest (applied/rejected/held), utelämnat objekt får ingen rätt.'))
o('OM-06',SAK(ECP,'Gridex som ombud: separata ECP-endpoints och EIC-V per företrädd aktör saknas; ECP/EDX-transport är inte byggd (ecpEnabled false).'))
o('OM-06-LUCKA OM-06-SVAR',EJ('Avtalsfråga (EDI-avtal, Svk-godkännande av ombud); inget kodkrav att pröva.'))
o('ES-01 DGI-THREE-AGREEMENTS',OK('lib/ediel/services/administration.ts:12; lib/ediel/intent/renderers/servicePermission.ts:39','__tests__/ediel-service-administration.test.ts','Underlag kräver end_user_contract/dso_contract-bevis och avtalsreferens F261 före Z13.'))
o('ES-07 EIFS-D-12-10-001',OK(STATE+'; '+Z15H,TRESP,'Både DGI (Z18) och kund (Z15 B79) kan avsluta; tillståndet går till terminated.'))
o('ES-10 TF-21 V30-TID-KÄLLA-01',OK(DEAD+'; '+TIMING,TTIME,'Z13V: start senast idag, tidigast max(3 år bakåt, nätavtalsstart); slut om angivet ska vara framtida (requestTiming).'))
o('ES-11 V30-TID-KÄLLA-02 DGI-Z13VH Z1314-K-VH',OK(DEAD+'; '+REPPOL,TTIME+'; '+T['Z13VH'],'Z13VH: start/slut krävs, senast igår, ≥ max(3 år, nätavtalsstart); framtida slut avvisas.'))
o('ES-12 DGI-PENDING KRAV-00F2E67',OK(STATE,T['Z13V'],'CONTRL/APERAK ändrar bara meddelande-/ärendestatus; kundbeslut kommer separat i Z14 (sena kvittenser skriver inte över marknadsbeslut).'))
o('ES-13 DGI-Z14-YES KRAV-FBC3D5C Z1314-K-POS-V',OK(RT+'; '+ACKF+'; '+PART,T['Z14V'],'Positivt Z14 med A74 per bekräftat objekt; LI/rapportstart prövas mot egen begäran.'))
o('ES-14 REV3-FLOW-06 DGI-Z14N-ACTIVE DGI-Z14N-PASSIVE V30-TID-KÄLLA-07 V31-BESLUT-08 Z1314-K-N-TIMEOUT Z1314-K-N-NO-ADDED V30-TID-KÄLLA-09',OK(Z14H+'; '+ACKF,T['Z14N'],'Z14N/Z96 med A13 eller A76 tas emot; A13→denied_withdrawn, A76→denied_timeout; positiv APERAK på korrekt N.'))
o('ES-14-GRIDEX TF-22-GRIDEX REV3-FLOW-06-GRIDEX',OK(PART,TOWN,'Val hålls per objekt och ärende via per-objekt-manifest i native permission-källan.'))
o('ES-15 TE-09 DGI-NEW-OBJECT V30-TID-KÄLLA-10',SAK(REPEAT,'Ingen spärr mot ny Z13 för samma tidigare ej godkända begäran inom 21 dagar från nätets mottagande: koordinatorn skapar nytt tillstånd/ny Z13 så fort tidigare är nekat; ingen 21-dagarskontroll i TS eller SQL.'))
o('V30-TID-KÄLLA-08',OK(REPEAT,'','Ny Z13 för tillkommande anläggning blockeras inte (det finns ingen 21-dagarsspärr alls).'))
o('ES-16 KRAV-78337AA TF-25',EJ('Z18 skickas på uttryckligt kommando (prepareAndQueueServicePermissionZ18); frist "så snart avtalet upphört" och separat registrering av beslut/sändning/upphörande inte verifierad.'))
OVR['ES-16']=OK(SEND,T['Z18V'],'Z18V refererar tillståndets id (RFF+Z09), mätpunkt (LIN/209), nätområde och nätägare; 326 skickas inte (frivilligt).')
o('ES-17 REV3-FLOW-03 ES-25 V31-BESLUT-01 V31-BESLUT-10 Z1518-R-STATUS Z1518-R-CAUSE',OK(ACKF+'; '+Z15H,T['Z15V'],'F322 A74/A75 och F324 B77–B80/E37 hålls som skilda fält; A13/A76 i Z15 ger 42/A904 322 (sond).'))
o('ES-18 KRAV-D247CDA FE-03 FT-17 FT-17-SVAR TF-24 TF-24-SVAR V31-BESLUT-06 DGI-END-CANCEL Z1518-R-CANCEL V29-S19-24',OK(PRIOR+'; '+STATE,T['Z15C'],'Z15C (Z24) korreleras mot exakt tidigare mottagen Z15 (LI, tillstånd, objekt, 327); inte mot Z18; återställer aktivt tillstånd.'))
o('TF-24-LUCKA',R('OK',PRIOR+'; lib/ediel/permissions/permissionEngine.ts:50-52',T['Z15C'],'BESLUT: Z15C korreleras till återtagen Z15 (Z18-kandidat ger intern granskning); rapportering återupptas först via korrelerad Z15C med status.'))
o('ES-21 V29-S19-K03 V29-S19-K03-SVAR V30-DGI-K01 V29-S19-12',OK(REG,T['Z13V'],'S17=V (Z13/14/15/18), S18=VH (Z13/14/15), Z96=N (Z14), Z24=C (Z15) i registret.'))
o('ES-22 V29-S19-K07 Z1314-G-SG8-DTM Z1518-G-SG8-DTM Z1518-R-TIME',OK(MAT('302')+'-63',T['Z14V'],'DTM 90/91/693/164 per huvudtyp enligt matrisen; Z14N utan DTM.'))
o('ES-23 V30-DGI-12 V30-DGI-K09 Z1314-K-LIN-SEQ Z1518-K-SEQ',OK(SEQ+'; '+DIAG,SOND,'Bruten LIN-sekvens ger BGM 27 och ERC 42/A904 314 (sond: LIN+2 → 42/314).'))
o('ES-27 ES-27-LUCKA ES-27-SVAR KRAV-04323A0 DGI-CUST-PURPOSE V30-DGI-K06 Z1314-K-F323-COMPANY Z1314-K-F323-REPLY EIFS-D-12-08-011 EIFS-D-12-08-013',OK(PURP+'; '+REPORT,TREP,'F323 endast B71–B76; privatkund kräver syfte; saknat bedömt syfte stoppar Z13 (koden kräver syfte även för företag – striktare, ej i strid).'))
o('KRAV-575BDDA',EJ('Versionerad lagring av begärt vs bekräftat intervall och VH-begränsning vid V-start ligger i DB-RPC; ej verifierad.'))
o('KRAV-F543BE5',OK('lib/ediel/permissions/permissionMarketTransition.ts:75-96',TOWN,'Positivt korrelerat Z14 tillämpas per objekt av native källexekutor; ingen anropare kan ange status/datum.'))
o('KRAV-CAF4B96',OK('lib/ediel/permissions/permissionMarketTransition.ts:98-107',TRESP,'Fristbevakning avancerar bara källgodkänd sluttid och fabricerar aldrig ett Z14N.'))
o('KRAV-8248C6D',EJ('Information till kund om att godkänna på nätets Mina sidor: ingen kodväg hittad i lib/ediel; kan ligga i extern kundkommunikation.'))
o('KRAV-C9E1716 REV5-FLOW-04 DGI-END-CHANGED-MOVE V31-BESLUT-07',EJ('Retroaktiv/framflyttad inflytt: matchning mot tidigare godkänt tillstånd per objekt inte spårad i koden.'))
o('KRAV-1DD76C7 DGI-DELIVERY-SLA V30-TID-KÄLLA-11 V30-TID-KÄLLA-12',EJ('Nätets rapporteringsfrist (1 vecka/40 dagar); Gridex bevakning av utebliven E66 efter godkännande inte verifierad.'))
o('KRAV-CBDE568',EJ('Avgiftsrad kopplad till nätets publicerade avgift: ingen kodväg hittad; kostnadshantering ej prövad.'))
o('KRAV-41273BD',OK('lib/ediel/services/administration.ts; lib/ediel/services/commands.ts','__tests__/ediel-service-administration.test.ts','ESCO-roller, uppdrag (assignments) och tillstånd finns i services/*.'))
o('E-10-01',EJ('Avser leveransstart/leverantörsbyte (område C), inte DGI-flödet.'))
o('TF-22 TE-04 EIFS-D-12-10-003 V30-TID-KÄLLA-05 R-Z13V-X-001',OK('lib/ediel/rulebook/deadlinePolicy.ts:140-142; '+STATE,TRESP,'21 dagar för Z14 V/VH/N; tillstånd blir aktivt först vid Z14V och A76 ger denied_timeout. Obs: deadlinePolicy anger äldre källa (11.3 s. 207).'))
o('TF-23',EJ('GRIDEX designval om nätets Z15-sändning efter avslut; Gridex-sidan (bevakning) ej verifierad.'))
o('R-Z15-X-001 FT-15',EJ('Separata tidsgränser (beslut, stopp vid dygnsskifte, E37 dagen efter utflytt, sommartid) ej spårade som egna fält.'))
o('R-Z13-X-002',OK(DEAD,TTIME,'Historikfönster tre år bakåt (begränsat av nätavtalsstart) i Z13V/VH; tvåårsgrafen är nätets.'))
o('FT-17-SVAR2 R-Z15V-X-001 R-Z15C-327-001 R-Z15C-327-002 R-Z15C-327-003 R-Z15C-327-004',OK('lib/ediel/services/requestTiming.ts:14; '+MAT('327'),T['Z15C'],'Tider i fast UTC+1 med format 203; 327 i Z15C jämförs mot tidigare Z15 (wrong-end ger intern granskning).'))
o('FT-17-LUCKA',EJ('Gridex tolkning om DTM+693 i Z15C (jämför mot original, avvikelse till handläggning): jämförelsen av 326 i prodatPriorPermissionFlow ej verifierad.'))
o('GT7-09 GT7-09-SVAR GT7-10',SAK(ESREF,'Anmälan/register för delad el (energidelning) saknas; kapabiliteten är hållen.'))
o('REV3-FLOW-02 REV3-FLOW-04 V30-DGI-K02 V30-DGI-K03 Z1314-K-F217-ASK-DEFAULT Z1314-K-F513-ORDINARY Z1314-K-F217-ASK-QUARTER Z1314-K-F508-TWO-UNITS DGI-QUARTER V29-S19-K05',OK(SEND+'; '+MAT('217'),T['Z13V'],'Z13 sänder F217 (källans Z03/Z04), F222 CAV+:::D/M i första 7110, F506 i andra 7110, F513=E19.'))
o('REV3-FLOW-01',OK(SEND,T['Z13V'],'Ordinarie Z13: F217 Z04 vid kvartsavtal, Z03 när nätet avgör. Energidelningsdelen (S17 jan–mar) saknas (hållen).'))
o('REV3-FLOW-05',EJ('Z13V med framtida start: koden förbjuder start efter idag (deadlinePolicy.ts:381), i linje med H; EIFS-grenen med senare avtalad start är inte implementerad – oklart om krav.'))
o('P26P27-Z13-311 P26P27-Z14-311 P26P27-Z15-311 P26P27-Z18-311 P-F-002/Z13',OK(APPREF+'; '+MAT('311'),T['Z13V'],'23-DGI-PRODAT i UNB/0026 för Z13/Z14/Z15/Z18 (process metering_access).'))
o('Z18-F324-MODEL Z1518-K-F324-E37-Z18 V31-BESLUT-10-SVAR V31-BESLUT-02',FEL(Z18E37,SOND,'Z18-modellen anger B77–B80 och E37 ska inte skickas i Z18. Koden tillåter E37 som avslutsorsak och bygger/validerar Z18 med CAV+E37 utan fel (sond).'))
o('V27-E-01 V27-E-R01 V27-E-R09 V27-E-K04 P26-F310-Z17-Z41 P27-F310-Z17-Z41',EJ('Avser dödsfall/kundstatus Z17/Z41 i Z05LK/Z06E/Z09E (område B/C), inte DGI-flödet.'))
o('V27-E-K04-SVAR Z1314-K-N-EXTRA-F260 Z1314-K-N-EXTRA-F260-SVAR Z1518-K-REG-EXTRA',OK(RT,SOND,'Oanvända X/D-fält vars villkor inte är uppfyllt avvisas inte (sond: Z14N med extra RFF+Z09/DTM+90/NAD+UD, Z15V med NAD+IT godkänns).'))
OVR['Z1518-K-REG-EXTRA']=FEL('lib/ediel/prodat/prodatRegisterGroups.ts; '+RT,SOND,'Extra C829 (register) i mottagen Z15V ger negativ APERAK 42/A904 258; källan: extra X ger ej negativ APERAK enbart på den grunden.')
o('V29-S19-09 V29-S19-23 V29-S19-31 V29-S19-R07',OK(STATE,T['Z18V'],'Z18 leder till z18_sent och väntar på eget Z15 (B80/B79/E37) innan avslut markeras.'))
o('V29-S19-20 V30-DGI-22',OK(RZ14+'; '+REPORT,'__tests__/ediel-z14-received-reporting-context.test.ts','Z14:s syfte/term prövas mot egen förseglad Z13-begäran.'))
o('V29-S19-K06 V30-DGI-K07 V30-DGI-K08 V30-DGI-K11 Z1314-G-SG8 Z1314-G-SG8-SG14 Z1314-G-SG8-SG16 Z1314-G-SG8-SG17 Z1314-G-HEAD-DTM Z1314-G-HEAD-FTX Z1314-G-SG4-SG6 V30-REGISTER Z1518-G-HEAD-DTM',OK(MAT('226')+'; '+SUBREQ,T['Z14V']+'; '+T['Z14N'],'Fältstatus per huvudtyp/undertyp enligt 26.A-matrisen och undertypsöverlägg (Z14N utan positiva fält).'))
o('V29-S19-K06-LUCKA V30-DGI-K09-LUCKA',OK(PRIOR+'; '+RZ14,T['Z15C'],'LI och tillstånds-id binds till respektive eget original/objekt.'))
o('R-Z14V-209-001',OK(SUBREQ,TIN,'Z14V F209 D→R per undertyp enligt P26 §2.2 (källhänvisning).'))
o('V30-DGI-05 Z1314-K-ACK-N-POS',OK(RT,T['Z14N'],'Korrekt Z14N/A76 eller A13 får positiv CONTRL och APERAK (sond).'))
o('V30-DGI-06 Z1314-K-STATUS-N-MISSING Z1518-K-F322-MISSING',OK(ACKF+'; '+DIAG,SOND,'Saknad F322 ger ERC 41/A904 322 (sond Z14N/Z15V).'))
o('V30-DGI-07 Z1314-K-STATUS-N-WRONG Z1314-K-STATUS-POS-WRONG Z1518-K-F322-Z14N',OK(ACKF+'; '+DIAG,SOND,'F322-kod i fel F223-kombination ger ERC 42/A904 322 (sond: Z14N A74/A75, Z14V A76, Z15V A13).'))
o('V30-DGI-09 Z15-Z18-APERAK-F-A903 Z15-Z18-APERAK-F-A904 Z15-Z18-APERAK-F-A905',OK(DIAG+'; lib/ediel/prodat/prodatAperakText.ts:40-47',SOND,'ERC 41/42 med A904=fältnummer och feltext; ERC 40 med fördefinierad A903.'))
o('V30-DGI-10 V30-DGI-13 V30-DGI-23 V30-DGI-24 V30-DGI-28 Z1314-K-ACK-PARTIAL Z1518-K-ACK-PARTIAL Z15-Z18-APERAK-F-A204',EJ('Kvittenskorrelation/APERAK-funktion (område E); ej prövad här.'))
o('V30-DGI-27',OK('lib/ediel/permissions/permissionEngine.ts:26-33',T['Z13V'],'Sena CONTRL/APERAK ändrar inte etablerat marknadsbeslut.'))
o('V30-DGI-29',OK(PART,TOWN,'Ett Z14 med flera fysiska scope får egen partition per rättighet.'))
o('V30-DGI-30 Z1314-K-LI-MISSING Z1518-K-F226-MISSING',OK(MAT('226')+'; '+DIAG,SOND,'Saknad LI ger 41/A904 226 per objekt (sond Z14V/Z14N).'))
o('V30-DGI-K01-LUCKA',OK(SEND,T['Z13V'],'Ombud/teknisk avsändare anges bara i UNB (route.senderEdielId); NAD+FR bär legal DGI (test visar UNB 99111, NAD+FR 21660).'))
o('V30-DGI-K01-SVAR',OK('lib/ediel/flows/prodatServicePermission.ts:46',T['Z13V'],'Z13/Z18 skapas alltid med market electricity.'))
o('V30-DGI-K04 V30-DGI-K04-SVAR Z1314-K-DATE-203 Z1314-K-UD-DOB Z1314-K-NO-POINT-REQUEST',OK(SEND+'; '+MAT('302'),T['Z13V'],'302 i format 203; födelsedatum används aldrig som F227 i Z13 (utkast vägras), 209/260 utelämnas i Z13.'))
o('V30-DGI-K05 V30-DGI-K05-SVAR Z1314-K-VH-END-MISSING Z1314-K-VH-FUTURE-START Z1314-K-VH-FUTURE-END Z1314-K-V-OPEN DGI-Z13V',OK(REPPOL+'; '+DEAD,TREP,'321 utelämnas vid tills vidare, krävs och får inte vara framtida i Z13VH.'))
o('V30-DGI-K11-LUCKA V30-DGI-R02 V30-DGI-R03 V30-DGI-R04 V30-DGI-R05 V30-DGI-R07 V30-DGI-R09',EJ('GRIDEX intern design (ACK-/källbevis, felgrunder); ej verifierad i detalj.'))
o('V30-DGI-K12',OK(MAT('226'),T['Z13V'],'Egen RFF+LI an..35; release-tecken läses enligt UNA (test med tre alfabet).'))
o('V30-DGI-R01',OK('lib/ediel/services/reporting.ts:38-55',T['Z13V'],'Sändning laddar förseglat original, LI, mode och period och jämför med persisterat underlag.'))
o('V30-DGI-R08',OK(REPPOL,TREP,'Historisk VH kräver begränsad period; tills vidare med S18 avvisas.'))
o('EIFS-D-01-04-003',EJ('Kvittensbevakning/avisering vid saknad kvittens (område A/E, SLA-timer) ej prövad här.'))
o('EIFS-D-07-03-003 EIFS-D-07-12-003 EIFS-D-07-12-004',EJ('Nätets rapportering av producentvärden till utsett företag (UTILTS-flöde); ej DGI Z13–Z18.'))
o('EIFS-D-12-08-001 EIFS-D-12-08-003 EIFS-D-12-08-004 EIFS-D-12-08-005 EIFS-D-12-08-006 EIFS-D-12-08-007 EIFS-D-12-08-008 EIFS-D-12-08-009 EIFS-D-12-08-010 EIFS-D-12-08-012',OK(SEND,T['Z13V'],'Z13 innehåller nät-id (NAD+DO), DGI-id (NAD+FR), kund-id (NAD+UD SE1/SE2), start/slut (DTM 90/91), riktning (513), energiprodukt (506), tidsplan (222).'))
o('EIFS-D-12-10-002 DGI-END-ACTUAL-MOVE-OUT V31-BESLUT-04',OK(Z15H,TRESP,'Mottagen Z15 E37 ger terminated_due_to_moveout.'))
o('Z1314-K-V Z1314-K-SUBSET Z1314-K-N-NO-POSITIVE-FIELDS Z1314-K-N-NO-POSITIVE-FIELDS-SVAR Z1314-K-N-NO-POSITIVE-FIELDS-LUCKA',OK(RT+'; '+SUBREQ,T['Z14N'],'Z14N bär bara LIN, Z96, A13/A76 och LI; positiva fält är förbjudna per undertyp men extra fält avvisas inte.'))
o('Z1314-K-POS-MISSING-F209 Z1518-K-F209-MISSING',OK(SUBREQ+'; '+DIAG,T['Z14VH']+'; '+T['Z15VH'],'Saknad F209 ger 41/A904 209.'))
o('Z1314-K-POS-MISSING-F260 Z1518-K-F260-MISSING',OK(DIAG,SOND,'Saknad F260 ger 41/A904 260 (sond Z14V/Z15V).'))
o('Z1314-K-AREA-WRONG Z1518-K-F260-CONTENT',FEL(INGAP+'; '+MAT('260'),SOND,'Felaktigt nätområdes-id ska ge 42/A904 260. Mottagen Z14V/Z15V med RFF+Z05 av fel längd eller dubblerad godkänns; inget innehåll/känt område prövas.'))
o('Z1314-K-AREA-NOTFOUND Z1518-K-F209-OBJECT Z1518-K-PARTY-OBJECT Z1518-K-F327-PERIOD',EJ('Oidentifierad anläggning (40/105), aktör ej knuten (40/107), period (40/109): kräver DB-korrelation; ej prövad. (Sond: Z15V 327 som period avvisas men utan APERAK-plan.)'))
o('Z1314-K-TRANS-MISSING Z1518-K-F223-MISSING',OK(DIAG,SOND,'Saknad F223 ger 41/A904 223 (sond).'))
o('Z1314-K-TRANS-INVALID Z1518-K-F223-C-WRONG Z1518-K-F223-Z24',OK(REG+'; '+DIAG,SOND,'Okänd/otillåten F223 i huvudtypen ger 42/A904 223 (sond: Z14 Z24, Z15 Z96).'))
o('Z1314-K-TRANS-SWAPPED',FEL(RZ14,'','HÄRLEDD (Gridex tolkning F-028): Z14 med fel undertyp mot egen Z13 ska ge 42/A904 223. Koden kräver exakt lika scope inkl. reason; avvikelse ger lokal hållning/intern granskning, inte 42/223 (kodläsning).'))
o('Z1314-K-LI-WRONG',EJ('Konstaterat fel LI i Z14: mottagen Z14 utan matchande källa ger intern granskning eller ingen kontext (receivedZ14ReportingContext); ej verifierat mot DB.'))
o('Z1314-K-ANJ-MISSING',OK('lib/ediel/intent/renderers/servicePermission.ts:39',TREQ,'Gridex skickar alltid ANJ i Z13; utkast utan avtalsreferens vägras.'))
o('Z1314-K-NETWORK-AGREEMENT',OK(STATE,T['Z13V'],'Negativ APERAK (t.ex. 40/110) på egen Z13 ger aperak_negative → rejected_by_grid_owner.'))
o('Z1314-K-DUPLICATE-DOC Z1518-K-DOC-DUP',OK(DUP,'__tests__/ediel-sc-018-056-independent-service-and-incident.test.ts','Dubblett ger ERC 40/A903 103 "Dubblett av meddelandet"; egen BGM/1004 slumpas per avsikt.'))
o('Z1314-K-POS-CREATED-MISSING Z1314-K-POS-ID-MISSING Z1314-K-F217-GRANT-MISSING Z1314-K-F508-GRANT-MISSING Z1314-K-F513-MISSING Z1314-K-IT-MISSING Z1518-K-F325-MISSING Z1518-K-F324-MISSING Z1518-K-F327-MISSING DGI-END-ERRORS',OK(DIAG+'; '+SUBREQ,SOND,'Saknat obligatoriskt fält ger 41/A904 fältnummer (sond: 326, 325, 217, 508, 513, 233/234, 324, 327).'))
o('Z1314-K-F506-BAD Z1518-K-F324-UNKNOWN-CODE Z1518-K-F327-WRONG Z1518-K-F227-CODE',OK(DIAG,SOND,'Konstaterat felvärde ger 42/A904 (sond: 506, 324 X99, 327 fel format, 227 SE9).'))
o('Z1314-K-F323-PRIVATE-MISSING',OK('lib/ediel/prodat/receivedZ14ReportingContext.ts:144','__tests__/ediel-z14-received-reporting-context.test.ts','Känd privatkund/syfte utan F323 ger 41/A904 323.'))
o('Z1314-K-IT-MISMATCH',FEL(INGAP,SOND,'Bilaga 4 kräver att 233 = 209; mottagen Z14V med NAD+IT-id skilt från LIN godkänns (kontrollen i prodatZ14Policy.ts körs bara utgående).'))
o('Z1314-K-ACK-ASK-POS Z1518-K-ACK-POS Z1314-G-APERAK-SG4 Z1518-G-APERAK-SG1 Z15-Z18-APERAK-F-A209',OK(DIAG+'; lib/ediel/aperakEngine.ts:363-375',SOND,'APERAK refererar originalets dokument-id (ACW) och objektets Z07/LI; positiv med ERC 100.'))
o('Z1518-K-ACK-SYNTAX',OK(RT,SOND,'Syntaxfel (t.ex. för lång NAD-komponent) ger negativ CONTRL och ingen app-bedömning (sond).'))
o('Z1518-K-ACK-NA V30-Z13V-011',OK(MAT('313'),SOND,'Egen PRODAT byggs med AB; mottagen NA avvisas inte (sond: Z14V 4343=NA godkänns).'))
o('Z1518-K-DGI-ROUTE',EJ('Vilken APERAK som kan skapas vid fel DGI-rutt (311) – kod håller saknad 311 för manuell granskning; ej entydigt prövat.'))
o('Z1518-K-F223-Z18VH',OK(REG,'','S18 är inte tillåten i Z18 (registret); utkast med S18 i Z18 kan inte valideras.'))
o('Z1518-K-F322-C-POS Z1518-K-F322-V-POS Z1518-K-F322-Z18-OMIT Z1518-K-F326-OMIT Z1518-R-DIR Z1518-R-TYPE Z1518-R-ORDER Z1518-R-REF-Z18 Z1518-R-PERMISSION Z1518-R-UD Z1518-R-PURPOSE Z1518-R-MULTI Z1518-R-ACK Z1518-R-DATES-CODE',OK(ACKF+'; '+PRIOR+'; '+SEND,T['Z15V']+'; '+T['Z18V'],'Z15/Z18-samband: 322/324/325/327, egen LI per SG8, inget 323/ANJ, 326 frivillig; Z18 utan 322 (sond/test).'))
o('Z1518-K-F316-MISSING',FEL(MAT('316')+'; '+DIAG,SOND,'Bilaga 4 har gråmarkerat F316; ingen tvingande negativ APERAK enbart av utelämning. Koden ger 41/A904 316 för mottagen Z15V/Z14V utan NAD+UD/3207 (sond).'))
o('Z1518-K-F226-C-WRONG Z1518-K-F226-A209 Z1518-K-F325-UNKNOWN',FEL(PRIOR,T['Z15C'],'HÄRLEDD (F-029): konstaterat fel LI/okänt tillstånds-id ska ge 42/A904 226 resp. 325. Koden ger intern granskning (PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED) utan negativ APERAK.'))
o('Z1518-K-F226-ORIGINAL-NOTFOUND Z1518-K-F226-ORIGINAL-NOTFOUND-SVAR',OK(PRIOR,T['Z15C'],'Okänt LI i Z15C: inget tillstånd ändras förrän originalet identifierats (intern granskning); kvittenskod obeslutad.'))
o('Z1518-K-F223-Z24',OK(REG,T['Z15C'],'Z15C har Z24 i F223; F323 (CCI Z24) utelämnas.'))
o('R-Z15-311-001 P26-E2SE6A-Z15VH-el P26-E2SE6A-Z15C-el R-Z15-311-002 V30-DGI-K01-SVAR',OK(APPREF+'; '+REG,T['Z15VH'],'Z15V/VH/C och Z18V med 23-DGI-PRODAT och E2SE6A i el.'))
o('DGI-END-ACTORS DGI-END-TIMERS DGI-END-DGI-AGREEMENT DGI-END-NETWORK-DGI-AGREEMENT DGI-END-HISTORICAL DGI-END-WIRE-REFS V31-BESLUT-03 V31-BESLUT-05 V31-BESLUT-09 V31-BESLUT-11',OK(PRIOR+'; '+Z15H+'; '+STATE,T['Z15V']+'; '+T['Z15VH'],'Z15 till DGI/Z18 till nät, korrelation via LI/F325/F209, B77–B80/E37 ger skilda tillstånd.'))
o('DGI-END-CONTINUING-V DGI-VH-OVERLAP V30-TID-KÄLLA-03',EJ('Nätets begränsning av VH vid överlapp med V; Gridex hantering av överlapp inte verifierad.'))
o('Z15V-F-312 Z15VH-F-312 Z15C-F-312 Z18V-F-312 DGI-PROFILE',SAK(V27,'E2SE6A används i 26.A (OK), men E2SE7A från 2027-04-01 saknas; regeln omfattar båda.'))
o('V31-WIRE-P26-Z15V V31-WIRE-P26-Z15C V31-WIRE-P26-Z18V V31-PAR-01 V31-PAR-02 V31-PAR-03 V31-WIRE-K03 V31-WIRE-K04 V31-WIRE-K05 V31-WIRE-K06 V31-WIRE-K07 V31-WIRE-K08 R-Z15C-223-001 R-Z13V-X-004 R-Z14V-X-003 R-Z15V-X-002 R-Z18V-X-002 R-Z13-X-005 R-Z13-X-006 R-Z13-260-001 P26-TRÅD-Z13V-Z14V P26-TRÅD-Z13V-Z14N Z1518-C-324-16',OK(SEND+'; '+RT,T['Z15C']+'; '+T['Z13V'],'Tryckta 26.A-exempel: koden bygger/tar emot samma segmentföljd (S17/A75/B79, Z24/A74/E37, Z18 S17/B79; Z13 med LI/ANJ, Z14V med Z05/LI/Z09).'))
o('V31-PAR-04 V31-PAR-05 P27-TRÅD-Z13V-Z14V P27-TRÅD-Z13V-Z14N',SAK(V27,'27.A-exempel (P27); E2SE7A saknas.'))
o('V29-AGT-N9 V29-AGT-N10 V29-AGT-N11 V29-AGT-N12',EJ('AGT-fall för nätföretag som testaktör; inte Gridex roll.'))
o('V29-AGT-E3 V29-AGT-E4 V29-AGT-E8',OK(SEND,T['Z13V']+'; '+T['Z13VH'],'Gridex bygger Z13V/Z13VH/Z18V som DGI; portalens negativa APERAK ger aperak_negative.'))
o('V29-AGT-E5 V29-AGT-E6 V29-AGT-E7',EJ('AGT: negativ APERAK på okända uppgifter i verksamhetssystemet kräver DB-korrelation (intern granskning i koden); ej prövat.'))
o('F260-27B',FEL(INGAP,SOND,'Publicerat prov kräver 40 eller 42 vid felaktigt F260 i Z14V; koden godkänner fel F260 (fel längd/okänt) i mottagen Z14V.'))
OVR['V30-TID-KÄLLA-04']=OK(RT+'; '+RZ14,T['Z14V'],'Positivt Z14 för valda anläggningar med senare start än begärt godtas; rapportering följer bekräftad start.')
OVR['DGI-ROLES']=OK(SEND+'; lib/ediel/flows/prodatServicePermission.ts:36-39',T['Z13V'],'Z13 från legal DGI till valt nätföretag; Z14 korreleras mot samma nät och DGI.')
OVR['DGI-CONSENT']=OK(PART,TPART,'Gridex bekräftar/rapporterar bara den godkända delmängden (per-objekt-manifest från positivt Z14).')
OVR['DGI-MOVE']=OK(DEAD+'; '+TIMING,TTIME,'Z13V-start ≥ nätavtalsstart och ≤ idag, så begäran kan inte sändas före inflyttningsdagen. Flyttkorrigering prövas ej här.')
OVR['DGI-F260']=OK(SEND+'; '+SUBREQ,T['Z13V'],'Z13 utelämnar RFF+Z05 (gridAreaId null för Z13); positiv Z14 kräver F260, Z14N förbjuder.')
o('BD-05 ES-24 ES-24-SVAR KRAV-09923FF-SVAR FT-16 FT-16-GRIDEX V29-S19-21 Z1518-R-VERSION Z1518-K-S19-VERSION ES-04',None)
for k in 'BD-05 ES-24 ES-24-SVAR KRAV-09923FF-SVAR FT-16 FT-16-GRIDEX V29-S19-21 Z1518-R-VERSION Z1518-K-S19-VERSION'.split(): OVR[k]=SAK_ES
OVR['ES-04']=OK('lib/ediel/permissions/permissionMarketTransition.ts:75-96',TPART,'Tillstånd per anläggning skapas först från nätets positiva Z14 (kundgodkännande och nätavtal prövas av nätet).')
OVR['Z1314-TGT-ESCO-34']=OK(SEND+'; '+SUBREQ,T['Z13V'],'Z13V utan F260; positivt Z14V kräver F260 (TGT-celler C34/D34/E34).')
OVR['Z1314-TGT-ESCO-61']=OK(SEND+'; '+SUBREQ,T['Z13VH'],'Z13VH utan F260; positivt Z14VH kräver F260 (TGT C61/D61).')
OVR['Z1314-TGT-ESCO-34-FEL']=FEL(INGAP+'; '+MAT('260'),SOND,'TGT 8.2.1: avsiktligt felaktigt Z14V med fel F260 ska avvisas; koden kontrollerar bara närvaro (sond: fel längd/dubbel RFF+Z05 godkänns).')
OVR['BP-04']=FEL(INGAP,SOND,'Provet muterar NAD+IT (fel 233, skild 3055 m.m.) i positiv Z14; koden godkänner mottagen Z14V med avvikande IT-id/3055 (sond).')
OVR['V30-Z13V-BYGG-GEN-006']=SAK(V27,'Kopplat till 27.A-regel FK-P27-PF-Z13V-217; E2SE7A saknas. (Gridex bygger ändå bara källans Z03/Z04.)')
for k in ('V30-Z13V-BYGG-GEN-016','V30-Z13V-BYGG-ACK-002'): OVR[k]=OK('lib/ediel/intent/renderers/servicePermission.ts:39',TREQ,'Z13 kräver ANJ (F261); utkast utan avtalsreferens vägras.')
OVR['V30-Z13V-BYGG-GEN-020']=OK(REPPOL,TREP,'Begränsad period kräver F321; Z14N får inte bära F321.')

RES={}
uncl=[]
order=[p['id'] for p in P]
assert len(set(order))==len(order)
for p in P:
  if p['sakerhet']=='PROV' and p['id'] not in OVR: continue
  r=classify(p)
  if r is None: uncl.append(p); continue
  RES[p['id']]=r
for p in P:
  if p['id'] in RES: continue
  if p['sakerhet']!='PROV': continue
  r=classify(p)
  if r is None: uncl.append(p); continue
  RES[p['id']]=r
if '--uncl' in sys.argv:
  for p in uncl: print('UNCL',p['id'],p['sakerhet'],p['flik'],p['giltig_fran'],p['provar_regel'],p['regel'][:120])
  print(len(uncl)); sys.exit()
def clean(s): return re.sub(r'[\t\r\n]+',' ',str(s)).strip()
with open(JMF+'/ut_D.tsv','w',encoding='utf-8') as fh:
  fh.write('id\tsakerhet\tutfall\tkodstalle\ttest\tmotivering\n')
  for p in P:
    u,k,t,m=RES.get(p['id'],('EJ PRÖVAD','','','Ej klassificerad.'))
    if p['sakerhet']=='BESLUT' and u=='FEL': u='FEL MOT BESLUT'
    if p['sakerhet']=='GRIDEX' and u=='FEL': u='AVVIKELSE MOT GRIDEX-KRAV'
    m=clean(m)
    if len(m)>300: m=m[:297]+'...'
    fh.write('\t'.join([p['id'],p['sakerhet'],u,clean(k),clean(t),m])+'\n')
c=collections.Counter(); 
for p in P: c[RES.get(p['id'],('EJ PRÖVAD',))[0]]+=1
print(c, len(P), len(uncl))
