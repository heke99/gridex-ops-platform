# Kodställen (relativt WT)
ENC='lib/ediel/core/edifactEnvelopeCodec.ts:135-157'
ENCM='lib/ediel/core/edifactEnvelopeCodec.ts:163-177,232-236'
UNA='lib/ediel/core/una.ts:11-19'
VAL='lib/ediel/core/edifactValidation.ts:89-216'
VALCNT='lib/ediel/core/edifactValidation.ts:38-42,160-163,191-194'
VALUNB='lib/ediel/core/edifactValidation.ts:117-136'
CTE='lib/ediel/contrlEngine.ts:44-77'
ACK='lib/ediel/ack.ts:808-881'
ACKM='lib/ediel/ack/canonicalAckEngine.ts:13-49'
INACK='lib/ediel/ack/inboundAckOutcome.ts:143-165'
SYN='lib/ediel/core/syntaxValidator.ts:72-127; lib/ediel/flows/inboundProcessing.ts:1001-1048'
REF='lib/ediel/core/referenceRegistry.ts:92-100'
DUP='lib/ediel/core/dedupe.ts:61-120; lib/ediel/orchestrator/autoAckOrchestrator.ts:36-52; lib/ediel/inbound/duplicateResponses.ts:26-79'
SMI='lib/ediel/transport/index.part-1.ts:229-243,316-372; lib/ediel/transport/index.part-2.ts:645-700'
PROD='lib/ediel/transport/index.part-2.ts:490-491; lib/ediel/transport/exception/source.ts:26-27,61-64'
TRUST='lib/ediel/security/certificateTrust.ts:27-74'
REC='lib/ediel/security/outboundRecipientCertificate.ts:229-263'
CRL='lib/ediel/transport/exception/previousCrl.ts:15-89; lib/ediel/transport/exception/source.ts:71-77; lib/ediel/transport/exception/administratorAlarms.ts:14-63'
LDAP='lib/ediel/security/expisoftCertificateDirectory.ts:385-450'
SUBJ='lib/ediel/transport/index.part-1.ts:184-199; lib/ediel/transport/index.part-2.ts:539-541'
MIME='lib/ediel/transport/index.part-1.ts:245-276'
TLS='lib/email/sendEdielEmail.ts:127-134'
CORR='lib/ediel/ack/sourceCorrelation.ts:44-52,166-176,204-218'
ALARM='lib/inbound-mail/canonicalInboundAckStatusUpdater.ts:25-50,626,676'
DEAD='lib/ediel/specRegistry.ts:49; lib/ediel/sla/createAckTimers.ts:24-39; lib/inbound-mail/inboundOverdueMonitor.ts:41-79'
DSN='lib/inbound-mail/dsnClassifier.ts; lib/inbound-mail/dsnDisposition.ts'
SMIMEIN='lib/ediel/transport/smime.ts:134-150,174-208'
FROM='lib/ediel/mailReadiness.ts:107-119; lib/ediel/transport/index.part-2.ts:502-503'
STAT='lib/ediel/security/certificateStatus.ts:97-99'
T_C='__tests__/ediel-ack-01-contrl.test.ts'
T_CO='__tests__/ediel-contrl-original-envelope.test.ts'
T_ENV='__tests__/ediel-envelope-syntax-integrity.test.ts'
T_REP='__tests__/ediel-envelope-service-syntax-repertoire.test.ts'
T_CAN='__tests__/ediel-canonical-envelope.test.ts'
T_TGT='__tests__/ediel-tgt-unb-service-positions.test.ts'
T_ACKREQ='__tests__/ediel-unb-ack-request.test.ts'
T_SM='__tests__/ediel-smime-roundtrip.test.ts; __tests__/ediel-cms-recipient-set.test.ts'
T_CRL='__tests__/ediel-transport-exception-crl.test.ts; __tests__/ediel-tr09-administrator-alarms.test.ts'
T_TR='__tests__/ediel-certificate-trust-crypto.test.ts'
T_DSN='__tests__/ediel-dsn-classification.test.ts'
T_FR='__tests__/ediel-mail-edifact-framing.test.ts'
T_DUP='__tests__/ediel-genuine-duplicate-103-response.test.ts; __tests__/ediel-inbound-duplicate-scope.test.ts'
PRB='prov i granskningen (A/probe)'
A={}
def s(ids,u,k,t,m):
    for i in ids.split():
        A[i]=(u,k,t,m)
# ---------- FK-CONTRL (sänd CONTRL) ----------
s('FK-CONTRL-UNA CONTRL-UNA KRAV-8491D54','OK',UNA+'; '+ENC,T_C,'Sänt CONTRL börjar alltid med UNA:+.? \' (DEFAULT_UNA serialiseras i EdifactEnvelopeCodec.encode). Mottagning av avvikande/saknad UNA följer L-Svk33 (läses enligt UNA/standard).')
s('FK-CONTRL-UNB-S001-0001 FK-CONTRL-UNB-S001-0002 CONTRL-UNB-S001-0001 CONTRL-UNB-S001-0002','OK',ENC+' (rad 139)',T_C,'CONTRL sänds alltid med UNOC:3, vilket källan tillåter för CONTRL (UNOB:2 eller UNOC:3).')
s('FK-CONTRL-UNB-S002-0004 CONTRL-UNB-S002-0004','OK','lib/ediel/ack.ts:808-812,863-869',T_CO,'Svarets UNB-avsändare tas från originalets UNB/S003/0010 (fysiskt original via contrlSourceEnvelope). Prov: original 91100->21660 ger CONTRL UNB+UNOC:3+21660:ZZ+91100:ZZ:PRODAT.')
s('FK-CONTRL-UNB-S002-0007 CONTRL-UNB-S002-0007','OK','lib/ediel/ack.ts:866; lib/ediel/core/edifactEnvelopeCodec.ts:125-133',T_CO,'Kvalificeraren kopieras från originalets S003/0007. Saknas den i originalet sätts ZZ som standard (edifactEnvelopeCodec.ts:128) – endast avvikande original påverkas.')
s('FK-CONTRL-UNB-S002-0008 CONTRL-UNB-S002-0008','OK','lib/ediel/ack.ts:810',T_CO,'Valfri; koden sätter svarets egen subadress = originalets S003/0014 (svarandens egen registrerade adress) eller utelämnar den. UTILTS-original saknar subadress och ger därför ingen.')
s('FK-CONTRL-UNB-S003-0010 CONTRL-UNB-S003-0010','OK','lib/ediel/ack.ts:811,868',T_CO,'Svarets mottagare = originalets UNB/S002/0004.')
s('FK-CONTRL-UNB-S003-0007 CONTRL-UNB-S003-0007','OK','lib/ediel/ack.ts:869',T_CO,'Kvalificeraren kopieras från originalets S002/0007 (ZZ som standard om originalet saknar den).')
s('FK-CONTRL-UNB-S003-0014 CONTRL-UNB-S003-0014','OK','lib/ediel/ack.ts:812',T_CO,'Originalets S002/0008 kopieras till svarets S003/0014 (prov: 91100:ZZ:PRODAT -> mottagare 91100:ZZ:PRODAT).')
s('FK-CONTRL-UNB-S004-0017 FK-CONTRL-UNB-S004-0019 CONTRL-UNB-S004-0017 CONTRL-UNB-S004-0019','OK','lib/ediel/core/edifactEnvelopeCodec.ts:108-123,136,142',T_CAN,'Datum YYMMDD och tid HHmm skrivs i Europe/Stockholm (sommartid inkluderad) vid skapandet. Prov gav 261206:2040 för 19:40 UTC.')
s('FK-CONTRL-UNB-0020 CONTRL-UNB-0020','OK',REF+'; lib/ediel/messages.ts:38-41',T_CO,'Egen ny referens: 7 slumpbyte hex = 14 tecken per kuvert, aldrig originalets; samma värde i UNZ. Unikhet över tid vilar på slump + namnrymdsreservation.')
s('FK-CONTRL-UNB-S005-0022 FK-CONTRL-UNB-S005-0025 FK-CONTRL-UNB-0029 FK-CONTRL-UNB-0032 CONTRL-UNB-S005-0022 CONTRL-UNB-S005-0025 CONTRL-UNB-0029 CONTRL-UNB-0032','OK',ENC,T_TGT,'Lösenord, prioritet och kommunikationsavtal skrivs aldrig (positionerna lämnas tomma/trunkeras).')
s('FK-CONTRL-UNB-0026','OK','lib/ediel/ack.ts:815-822',T_C,'UNB/0026 kopieras oförändrad från originalets UNB (prov: 23-DDQ-PRODAT och 23-DDQ-E66 återgavs).')
s('CONTRL-UNB-0026','FEL',ENC+' (rad 149-153); lib/ediel/ack.ts:815-822',PRB,'Kopiering OK, men när originalet saknar 0026 skriver koden tomma avslutande element (prov: UNB+...+7FD199063994E0++\'). Källan: utelämna. Låg påverkan (Gridex tar emot PRODAT/UTILTS/APERAK som alltid har 0026).')
s('FK-CONTRL-UNB-0031 CONTRL-UNB-0031 REK-003','OK','lib/ediel/ack/canonicalAckEngine.ts:25-32; lib/ediel/ack.ts:864; '+ENC+' (rad 145)',T_C+'; '+T_ACKREQ,'CONTRL-regeln har technicalAck=none, så requiresContrl=false och 0031 utelämnas i sänt CONTRL. Test bekräftar att CONTRL aldrig begär CONTRL.')
s('FK-CONTRL-UNB-0035 CONTRL-UNB-0035','OK','lib/ediel/ack.ts:865; lib/ediel/core/edifactEnvelopeCodec.ts:147',T_TGT,'0035=1 sätts bara när det kvitterade originalet själv är testmärkt (Svk32: CONTRL får 1 bara som testmeddelande); annars utelämnas flaggan. Prov bekräftar.')
s('FK-CONTRL-UNH-0062 CONTRL-UNH-0062 KRAV-25A2FCE','OK','lib/ediel/messages.ts:42; '+ENCM,T_C,'Egen UNH/0062 (\'1\') unik i svarskuvertet, samma värde i UNT/0062.')
s('FK-CONTRL-UNH-S009-0065 FK-CONTRL-UNH-S009-0052 FK-CONTRL-UNH-S009-0054 FK-CONTRL-UNH-S009-0051 FK-CONTRL-UNH-S009-0057 CONTRL-UNH-S009-0065 CONTRL-UNH-S009-0052 CONTRL-UNH-S009-0054 CONTRL-UNH-S009-0051 CONTRL-UNH-S009-0057 KRAV-2D85A14','OK','lib/ediel/ack.ts:870-872',T_C,'Sänt UNH är alltid CONTRL:2:2:UN:EDIEL2 (prov bekräftar). Mottagningssidans profilkontroll redovisas på ENV-UNH-CONTRL.')
s('FK-CONTRL-UNH-0068 FK-CONTRL-UNH-S010-0070 FK-CONTRL-UNH-S010-0073 CONTRL-UNH-0068 CONTRL-UNH-S010-0070 CONTRL-UNH-S010-0073','OK',ENCM,T_C,'UNH skrivs bara med 0062 och S009; 0068 och S010 används aldrig.')
s('FK-CONTRL-UCI-0020 CONTRL-UCI-0020 KRAV-996EF3B V36-AK-T-LONG V35-AK-T-LONG GW7-04','OK',CTE+' (rad 59,73)',T_CO,'UCI/0020 = originalets avkodade UNB/0020, de första 14 tecknen, frigörs på nytt (prov: ABCDEFGHIJKLM?+OPQ -> UCI+ABCDEFGHIJKLM?+). Full referens bevaras i diagnostics.')
s('FK-CONTRL-UCI-S002-0004 FK-CONTRL-UCI-S002-0007 FK-CONTRL-UCI-S002-0008 FK-CONTRL-UCI-S003-0010 FK-CONTRL-UCI-S003-0007 FK-CONTRL-UCI-S003-0014 CONTRL-UCI-S002-0004 CONTRL-UCI-S002-0007 CONTRL-UCI-S002-0008 CONTRL-UCI-S003-0010 CONTRL-UCI-S003-0007 CONTRL-UCI-S003-0014 KRAV-1D02A16 KRAV-5B6BF79','OK',CTE+' (rad 55,69-73)',T_CO,'UCI S002/S003 kopieras komponent för komponent från originalets UNB (även tom kvalificerare bevaras: prov 91100::PRODAT).')
s('FK-CONTRL-UCI-0083 CONTRL-UCI-0083 KRAV-8A92398 VW-02 VW-02-SVAR V31-AF-T07 V36-AF-T-0083 V35-AF-T-0083 V31-AC-U4 V31-AC-U7 V36-AC-CODE-4 V35-AC-CODE-4','OK',CTE+' (rad 71); '+INACK,T_C,'Sänt 0083 är 1 (positivt) eller 4 (negativt); mottaget 1/4 klassas positivt/negativt, andra koder (t.ex. 7) blir ogiltiga och ger brådskande ärende.')
s('FK-CONTRL-UCI-0085 FK-CONTRL-UCI-0013 FK-CONTRL-UCI-S011-0098 FK-CONTRL-UCI-S011-0104 CONTRL-UCI-0085 CONTRL-UCI-0013 CONTRL-UCI-S011-0098 CONTRL-UCI-S011-0104 VW-02-LUCKA V31-AK-T-CCC','OK',CTE+' (rad 73)',T_C,'UCI byggs med exakt fyra element (0020, S002, S003, 0083); 0085, 0013, S011 samt UCM/UCS/UCD/UCF skrivs aldrig – i linje med Ediels basprofil (kandidaten "saknar UCM/UCS/0085" är alltså inget fel).')
s('FK-CONTRL-UNT-0074 CONTRL-UNT-0074 FK-CONTRL-UNT-0062 CONTRL-UNT-0062 KRAV-754F9F4','OK',ENCM,T_C,'UNT+3+1: räknar UNH, UCI, UNT utan inledande nollor; 0062 = UNH/0062.')
s('FK-CONTRL-UNZ-0036 FK-CONTRL-UNZ-0020 CONTRL-UNZ-0036 CONTRL-UNZ-0020 KRAV-B5831C1','OK','lib/ediel/core/edifactEnvelopeCodec.ts:235',T_C,'UNZ+1+<svarets egen UNB/0020>.')
s('MSG-T-CONTRL BYGG-C-01 VW-01 T-28','OK',CTE+'; '+ACK+'; lib/ediel/core/ackPolicy.ts:115-117',T_C+'; '+T_CO,'UNA-UNB-UNH-UCI-UNT-UNZ, en av varje; UCI återger originalets referens och parter; inget CONTRL på CONTRL. Prov bekräftar hela tråden.')
