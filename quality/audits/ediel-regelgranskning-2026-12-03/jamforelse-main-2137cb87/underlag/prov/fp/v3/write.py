import json,sys,collections
sys.path.insert(0,'<JMF>/fp/v3')
from load import *
J='<JMF>/'
out=json.load(open(J+'fp/v3/members.json'))
Ms={a:load(a)[0] for a in ['C1','C2','F']}
P='fp/v3/probe/'
K={}
def k(cid,sak,ver,alv,kod,kalla,bevis,mot): K[cid]=dict(sakfraga=sak,verdikt=ver,allvarlighet=alv,kodstalle=kod,kalla=kalla,bevis=bevis,motivering=mot)

k('27A-GLOBAL','PRODAT 27.A/E2SE7A från 2027-04-01 saknas (inkl. 27.A-innehåll utan datum: 312, versionsrader, kopplade prov)','BEKRÄFTAD (verifieras av v1)','HÖG',
 'lib/ediel/rulebook/guideRegistry.ts:129-135; lib/ediel/rulebook/prodatRulebook.ts:41,61; lib/ediel/rulebook/versionSelector.ts:46,64',
 'P 27.A r1 s. 8 och 19; T 24.A r7 s. 19 (E2SE7A från 1 april 2027)',
 'git grep E2SE7A -- lib supabase: inga träffar (bara lib/ediel/testing). Stickprov: Z05-2027-PROFILE, Z03C-F-312, R-Z04LK-X-002-SVAR, V28-Z02L-005 (prov kopplat till 27.A-regeln Z02L-F-313).',
 'Hänvisas till klustret 27A-GLOBAL hos v1. Datum inom 4 månader. Felklassade i klustret: GRIDEX-rader ska vara AVVIKELSE MOT GRIDEX-KRAV; kopplade prov som prövar nätets mottagning av Gridex Z03L/Z08/Z09B/Z09D är nätets roll (UTANFÖR-ANM).')
k('C1-24H-NAT','24-timmarsregeln för Z04L/Z05L (EU 2026/855 från 2026-12-31, branschbeskedet från 2027-01-01) saknas i koden','FALSKT POSITIV','',
 'lib/ediel/rulebook/deadlinePolicy.ts:101-109 (katalogdata, direction inbound); lib/inbound-mail/inboundOverdueMonitor.ts:42',
 'Energiföretagen 2026-09-04: "Z04L ska skickas inom 24 timmar från och med mottagen Z03L"; EU 2026/855 bilagan steg 1.13–1.19; F-016 svar: "nätföretaget ... ska sända Z04L inom 24 timmar"',
 'Läst raderna Z04L-SWEDISH-24H-2027-01-01, Z05-2027-SWEDISH-24H, TF-08, V46-EU-R02, Z04D-2027-24H-SCOPE: alla beskriver nätets sändskyldighet (Z04L/Z05L/Z04D). Gridex sänder bara Z03L (steg 1.13) och kvitterar inom 30 min (finns). Katalogens Z04L-rad är inbound-förväntan som inte används vid körning (enda konsument evaluateCanonicalEdielActionDeadline hanterar inte Z04).',
 'Skyldigheten att sända inom 24 timmar ligger hos nätföretaget och är utanför Gridex roll. Gridex del (att mäta och larma på nätets 24 h) prövas i C1-Z04-BEVAKNING.')
k('C1-Z04-BEVAKNING','Gridex bevakning av Z04 efter sänd Z03: inline 24 h från APERAK-mottagning, för alla Z03 (L/LK/C), utan datumstyrning; katalogen säger 3 dagar','BEKRÄFTAD','MEDEL',
 'lib/inbound-mail/inboundOverdueMonitor.ts:42,82-89; lib/inbound-mail/edielMailboxPoller.part-3.ts:105; lib/ediel/rulebook/deadlinePolicy.ts:101-103',
 'Ägarens svar F-016 (Tillämpning i Gridex): "Mät Z04L:s 24 timmar från nätföretagets verifierade tidpunkt för mottagen Z03L"; EIFS 2025:1 11 kap. 6 § (tredje dagen) t.o.m. 2026-12-30',
 'Kodläsning: z04Deadline = 24*60 inline, filtrerar message_code=Z03 (även LK/C) och räknar från acknowledged_at; anropas med standardvärden. Ingen datumgren 2026-12-31/2027-01-01. Stickprov: VD01-CAL, TF-08-LUCKA, Z04L-Z04LK-CONFIRM-3D, R-Z03L-X-004.',
 'Intern bevakning, ingen kvittens påverkas: före 2027 larmar den två dagar för tidigt, ankaret är APERAK-mottagning (upp till 30 min efter nätets mottagning) i stället för nätets mottagning, och Z03C/Z03LK larmas med Z04L-regeln. R-Z03L-X-004/R-Z03C-X-003: Gridex avvisar inte sena Z04, så godta-nästa-vardag-delen hålls; avvikelsen är bara larmet.')
k('C1-HELGDAG','Ingen svensk helgdagskalender (vardag enligt EIFS 1 kap. 2 § och 1989:253)','BEKRÄFTAD','MEDEL',
 'lib/ediel/calendar/marketCalendar.ts:13-41 (fallback lör/sön); supabase/migrations/20260602152000_ediel_operations_completion_hardening.sql:216 (tom tabell)',
 'EIFS 2025:1 1 kap. 2 §: "Med vardag avses dag som inte är söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton."',
 'git grep -i midsommar/påsk/julafton/helgdag i lib och migrationer: inga träffar; ediel_market_calendar_entries fylls inte av någon migration. addBusinessDays används av manualGridOwnerFollowUps.ts:91.',
 'Vardagsberäkningar (uppföljningsfrister, nästa-vardag-regeln enligt 1930:173) räknar helgdagar som vardagar. Påverkar interna frister, inte kvittenser.')
k('C1-SE2','Mottaget Z02 (fält 227, NAD+UD): SE2 prövas inte för 12 tecken och kontrollsiffra (inte heller SE1 10 tecken eller 1=CCYYMMDD)','BEKRÄFTAD','MEDEL',
 'lib/ediel/prodat/prodatPartyFields.ts:112; lib/ediel/rulebook/prodatEndUserPolicy.ts:13-14',
 'P 26.A r4 Bilaga 4 s. 125 (fält 227): "om personnummer (eller samordningsnummer), kontrolleras 12 tecken och korrekt checksiffra"',
 'Kodläsning: för UD prövas bara 1131 i {,1,SE1,SE2} och 3055 i {89,260}, längd max 35. Ingen Luhn eller längdkontroll i lib/ediel (git grep luhn/checkDigit). Alla 4 rader lästa.',
 'Ett felaktigt personnummer i mottaget Z02 kvitteras positivt i stället för 42/227. Gridex korrelerar sitt eget utgående Z01 (receivedZ02EndUserAddressContext.ts:114) men inte det mottagna värdets format.')
k('C2-217-254-KOD','Fält 217/254 saknar kodlista och produktkontrollen gäller bara Z06: Z04/Z04A/Z04H/Z04D/Z10M godtar ogiltig 217/242/254; i Z06 läggs felet alltid på 242','BEKRÄFTAD','HÖG',
 'lib/ediel/prodat/prodat26AFieldMatrix.ts:68,77 (inga allowedValues); lib/ediel/rulebook/prodatProductScope.ts:57-58,79',
 'P 26.A r4 Bilaga 4 s. 123–124: 217 "Giltiga koder: Z01, Z02, Z03, Z04"; 254 "Giltiga koder: Z31, Z32"; 242 "Giltiga koder se tabell"',
 'Eget prov '+P+'__tests__/q1.test.ts -> q1.out: Z04 217=Z99, 254=Z99, 242=L999Q ger positiv CONTRL+APERAK; Z06F 254=Z99 och 217=Z99 ger bara 42/242. Stickprov: P26-R4-E2SE6A-Z06F-c0a4a8b8e54a, -244affa3b193, P26-E2SE6A-Z04A-el-254-SG8-1, V17-Z10M-32.',
 'Z04 är bytesbekräftelsen: ogiltiga mätmetod/avräkning/produkt lagras och kvitteras positivt; i Z06 får motparten fel fältreferens. Felkod och kvittens mot motpart.')
k('C2-7111-CONTRL','Produktkod placerad i 7111 (an..3) ger negativ CONTRL i stället för matrisens APERAK 41/242','FALSKT POSITIV','',
 'lib/ediel/core/unsmGrammar.ts; lib/ediel/core/runtimeDecision.ts',
 'T 24.A r7 §2.1.2 s. 12–13: CONTRL ska kontrollera att "dataelementens format stämmer"; "Om ... minst ett fel hittas ska ett negativt CONTRL skapas"',
 'Eget prov q1.out: CAV+L639Q (5 tecken i 7111) ger UNSM_ELEMENT_LENGTH_INVALID och negativ CONTRL; med 3 tecken (L91) går meddelandet till APERAK och ger 41/242 och 42/242. Alla produktkoder är 4–5 tecken. Stickprov: -25e1e0b9aa83, -b7ac2c446bae, Z06G-13c50d24a426.',
 'Koden följer T 24.A: formatfel i 7111 är syntaxfel och avvisas med CONTRL innan applikationskontroll. Matrisens kombinationsrader (Fältavsteg 242_SAKNAS_I_FÖRSTA_7110, ERC 41) är fel mot källan för alla 70 rader och ska rapporteras separat som matrisfel.')
k('C2-Z02-MOTTAG','Mottagen 217=Z02 i Z06 avvisas med 42/242','BEKRÄFTAD','HÖG',
 'lib/ediel/rulebook/prodatProductScope.ts:57',
 'P 26.A r4 Bilaga 4 s. 123: 217 "Giltiga koder: Z01, Z02, Z03, Z04"; §1.7 s. 10 (16.B.4): "Kombinationen tidsserieprodukten L917 och mätmetod tim (Z02) ska inte leda till negativt APERAK"',
 'Eget prov q1.out: Z06F 217=Z02, 242=L639Q, 254=Z32 ger negativ APERAK 42/242. compatibleContext tillåter bara Z04 (Z01/Z04 för L917). Stickprov: -b192b31d50a1, Z06G-93b52f0371ef, V16-Z06F-TUPPEL-L917-Z02-Z31.',
 'Giltigt Z06 från nätet avvisas; Gridex missar ändrade anläggningsuppgifter. Z02 sänds inte längre i el, så sannolikheten är låg, men källan säger uttryckligen att L917+Z02 inte får ge negativt APERAK.')
k('C2-GEMEN','Produktkod med gemener (l641q) godtas efter toUpperCase','BEKRÄFTAD','MEDEL',
 'lib/ediel/rulebook/prodatProductScope.ts:106',
 'P 26.A r4 s. 70–71 produkttabell (versala koder) och Bilaga 4 s. 124 (242 giltiga koder enligt tabell)',
 'Eget prov q1.out: CAV+:::l639q ger positiv APERAK. Båda raderna lästa.',
 'Godtar ett värde som inte står i kodlistan. Betydelsen är entydig, så påverkan är liten (robusthet).')
k('C2-X1131','Extra värde i oanvänd 1131 (CAV+:X::L641Q) ger 42/242','BEKRÄFTAD','HÖG',
 'lib/ediel/rulebook/prodatProductScope.ts:104-108 (produktkontrollen avvisar kompositen)',
 'T 24.A r7 §7.5 s. 37: extra information i element som "används ej (X eller -)" ska accepteras och "får inte resultera i negativt APERAK"',
 'Eget prov q1.out: CAV+:X::L641Q ger negativ APERAK 42/242. Båda raderna lästa.',
 'Giltigt Z06 avvisas på grund av ett oanvänt element; motpart får negativ kvittens för ett godkänt meddelande.')
k('C2-L654Q','L654Q saknar startdatum 2026-10-01 i produktlistan','BEKRÄFTAD','LÅG',
 'lib/ediel/prodat/prodatMeterChangeFacts.ts:3',
 'P 26.A r4 §1.7 s. 8: L654Q första användningsdag 1 oktober 2026',
 'Kodläsning: odaterad lista; prov V16-*-DATUM-L654Q-DAGEN-FORE (reviewer p-sond). Alla 3 rader lästa.',
 'Datumet har passerat; påverkar bara meddelanden med giltighetsdatum före 2026-10-01.')
k('C2-Z10M','Mottaget Z10M: 216 kl 06:00 godtas och 224 = 225 godtas','BEKRÄFTAD','MEDEL',
 'lib/ediel/prodat/prodatDateValidation.ts; lib/ediel/prodat/prodat26AFieldMatrix.ts (224/225 utan jämförelse)',
 'P 26.A r4 Bilaga 4 s. 125: "Z10: fält 224 får ej ha samma värde som fält 225" (renderad sida '+'fp/v3/img/p26-125.png); Bilaga 1 s. 112: tid kl 00:00 för el',
 'Eget prov q1.out: Z10 DTM+157 06:00 och RFF+MG=RFF+Z02 ger båda positiv APERAK. Alla 5 rader lästa.',
 'Felaktigt mätarbyte kvitteras positivt (robusthet). Kontrollerat samtidigt: saknat 225 ger 41/225.')
k('C2-Z09B','SQL-spärren för en månads varsel håller Z09B utan undantag för sen Z04/Z04D och tillkommande punkter','BEKRÄFTAD','HÖG',
 'supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:226-228 (notice default true, ingen anropare sätter false; omslag 20260930211156:10, 20260930230653:6)',
 'Elmarknadshandboken 26B s. 100–101: "ska en Z09B skickas snarast efter mottagandet av Z04 men med samma startdatum"; "efter mottagen Z04 (L/LK/A/D), skicka Z09B på samma datum som övriga anläggningar"',
 'git grep gridex_brp_changes.context_v1( : alla anrop utan notice-argument. Alla 6 rader lästa.',
 'Gridex kan inte sända Z09B i de fall handboken kräver, så fel balansansvarig ligger kvar på nya anläggningar. Z09B-NORMAL-STATUTORY-TIME (första dagen i månad prövas inte) har samma kodställe men är en saknad kontroll.')
k('C2-SANDFRIST','Sändfrister för Gridex Z08H, Z09D och Z09F/G finns bara som katalogdata, ingen spärr','TROLIG','MEDEL',
 'lib/ediel/rulebook/deadlinePolicy.ts:121,124,126-127,339 (evaluateCanonicalEdielActionDeadline hanterar inte dessa)',
 'Elmarknadshandboken 26B: Z08H "senast det datum som den avser" (s. 46); Z09F/G får inte ha retroaktiv tidpunkt (s. 104–105)',
 'Kodläsning av deadlinePolicy.ts:339ff; git grep efter datumspärr i rescission/BRP-migrationer: ingen träff. SQL-kedjorna är långa och spårades inte fullt. Stickprov: R-Z08H-X-001, V22-TID-25, Z08-H-SEND-DATE.',
 'För sent Z08H/Z09D/Z09F/G riskerar negativ APERAK från nätet; bara robusthet, eftersom handläggaren väljer datum.')
k('C2-Z04AD-FRIST','Katalogens frister för nätets Z04A och Z04D avviker från EIFS och handboken','FALSKT POSITIV','',
 'lib/ediel/rulebook/deadlinePolicy.ts:93-98 (direction inbound, används inte vid körning)',
 'EIFS 2025:1 11 kap. 12 § och 13 §; Elmarknadshandboken 26B s. 93–96 (nätets sändtid)',
 'Alla 5 rader lästa: avsändare är nätföretaget (Z04A, Z04D) och TF-07 beskriver nätets fönster. Katalogens inbound-rader har ingen konsument.',
 'Nätets sändfrist, utanför Gridex roll. Katalogtexten är oprecis men saknar effekt (LÅG om den någon gång används för bevakning).')
k('C2-SISTAHAND','Sistahandsleverantör och ny Z04A-roll från 2027-07-01 saknas','TROLIG','MEDEL',
 'lib/ediel (ingen träff på sistahand/last resort)',
 'Elmarknadslag 2026:1281 11 kap. 26–33 §§ (i kraft 2027-07-01); P 27.A r1 §2.1 s. 14–15',
 'git grep -i sistahand/last.resort i lib och migrationer: inga träffar. Alla 9 rader lästa.',
 'Krav från 2027-07-01 (mer än 4 månader bort). Om Gridex blir sistahandsleverantör påverkas mottagningen. GRIDEX-raderna Z04AZ25-K-* ska rapporteras som AVVIKELSE MOT GRIDEX-KRAV.')
k('C2-DATUM-2027-01','Rader med giltighet 2027-01-01 som bara fått SAKNAS på grund av datumet','FALSKT POSITIV (felklassad)','',
 '-','MSG-P-Z04D, MSG-P-Z09D: processbeskrivning; RT-13: ellag 11 kap. 2–3 §§ frånkoppling',
 'Alla 3 rader lästa: innehållet är oförändrat från 26.A-processen eller avser konsumentskydd vid frånkoppling, inte 24 h.',
 'Ett datum i raden är ingen avvikelse. Innehållet prövades inte av granskaren, så utfallet ska vara EJ PRÖVAD.')
k('F-OANVANT-X','Fält som inte används i typen (X/–) ger negativ APERAK 42 när det skickas med','BEKRÄFTAD','HÖG',
 'lib/ediel/utilts/fieldMatrixProjection.ts:52-58 (forbiddenTransactionReaders), 140-141,163 (X + förekomst = forbidden)',
 'T 24.A r7 §7.5 s. 37: meddelanden "skall accepteras som har med extra information" i element som är "används ej (X eller -)" och det "får inte resultera i negativt APERAK"; U 25.A-5 §3.9: "X och N = not used (används ej, skickas inte)"',
 'Eget prov '+P+'u1.probe.ts -> u1.out: E66 + NAD+DDK ger 42/262, E66 + DTM+368 ger 42/532 (baseline positiv). Granskarens p5 (S03 LOC+172 -> 42/209, E31 DTM+597 -> 42/512) stämmer. __tests__/ediel-utilts-field-projection.test.ts:55-62 kräver avvisningen. Ingen beslutspost i .agent-memory/decisions.md undantar UTILTS; där står i stället "residual unused data inbound tolerance" (PRODAT, rad 214). Stickprov: R-E30-525-006, R-S02-254-003, U-F-055-1-07/E66.',
 'Påståendet håller. Giltiga mätvärden (E66, E31, S02, S03, S05) avvisas när motparten skickar med ett oanvänt fält, och Gridex kan förlora mätvärden till fakturering. Testet låser in ett källstridigt beteende.')
k('F-311','Saknad eller otillåten BPI (311) kastar undantag; ingen APERAK 41/42/311','BEKRÄFTAD','HÖG',
 'lib/ediel/rulebook/utiltsApplicationReference.ts:152-159; lib/ediel/flows/inboundProcessing.ts:536-541 (bara PRODAT fångas)',
 'U 25.A-5 Bilaga 1 s. 121: UNB/0026 fält 311 "Giltiga koder för Application Reference"; saknat R ger 41, fel kod ger 42',
 'Eget prov u1.out: E66 utan BPI ger THROW canonical_ediel_application_reference_required:UTILTS:E66. Kodläsning: catch-grenen kastar om felet för UTILTS. Stickprov: FK-U-F-050-1-04/S02, V44-W12, RU-06-LUCKA.',
 'Motparten får ingen kvittens inom 30 minuter, och meddelandet fastnar i jobbet.')
k('F-311-BPI','BPI-suffix (-T/-S) och rollen i 311 prövas inte mot upplösning och NAD/3035 (509)','TROLIG','MEDEL',
 'lib/ediel/rulebook/utiltsApplicationReference.ts:20-45; lib/ediel/utilts/parseUtilts.ts:12-20; lib/ediel/utilts/headerGuide.ts:23-37',
 'L-Svk30 (tillfälligt val 42/311); U-06-S2/RU-02: rollen i 311 ska vara samma som 509',
 'Granskarens p1 "E66 T-ref but S suffix" ger positiv APERAK. Rader lästa: U-06-S2-LUCKA, RU-02-LUCKA, AVR-S05-M346Q, V35-AD-BPI-S-T. UTILTS-V36-D-S07-HOUR gäller sändning av S07 (bilateral, ej införd).',
 'Felaktig BPI godtas (robusthet).')
k('F-312','Otillåten version (312) kastar ediel_guide_resolution_missing utom för S02; den äldre kontrollen anger A904 201','BEKRÄFTAD','HÖG',
 'lib/ediel/utiltsEngine.ts:1096-1100; lib/ediel/utiltsEngine.part-1.ts:1076-1085',
 'U 25.A-5 Bilaga 1 s. 121: UNH/S009/0057 fält 312 "E5SE5A ... Aktuell samt föregående version"',
 'Granskarens p1 "E66 version E5SE1B/E5SE4A" ger undantag. Kodläsning bekräftar kastet. Stickprov: V33-AK-HEAD-312-VERSION, R-E31-312-004, R-S01-312-002.',
 'Ingen kvittens för fel version (samma följd som F-311).')
k('F-202','Okänd dokumentkod (202) kastar utilts_profile_not_found i stället för 42/202','BEKRÄFTAD','HÖG',
 'lib/ediel/rulebook/utiltsRulebook.ts:291; lib/ediel/utilts/headerGuide.ts:116-142',
 'U 25.A-5 Bilaga 1 s. 121: BGM/1001 fält 202 med giltiga typkoder; fel kod ger 42',
 'Granskarens p4 "E66 unknown BGM" ger THROW utilts_profile_not_found:E99. Stickprov: FK-U-F-050-1-06/S03, U-DE-072-11, AVR-S05-ROLE (AVR-S05-ROLE gäller rollfrågan och hör bara löst hit).',
 'Ingen kvittens för okänd typ.')
k('F-313','Saknad BGM/4343 (313) ger negativ APERAK 41/313','BEKRÄFTAD','HÖG',
 'lib/ediel/utilts/headerGuide.ts:168-179; lib/ediel/rulebook/fieldMatrix.ts:323',
 'T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel."; matrisens tillämpning R-01/K-01; U-F-raderna: "Om begäran saknas ska mottagaren göra den ordinarie kontrollen"',
 'Eget prov u1.out: E66 utan 4343 ger 41/313; NA godtas (granskarens p1). Källkonflikt U Bilaga 1 (R ger 41) mot T §2.2; matrisen har valt T (R-01). Stickprov: V33-AK-HEAD-313-ABSENT, U-F-054-1-04/E66, UTILTS-V34-CHK-AB.',
 'Giltiga mätvärden avvisas bara för att kvittensbegäran saknas. Matrisfel: de sex FK-…-313-raderna har förväntan "Saknas: 41" och strider mot radernas egen regeltext och R-01. Rena format- och sändrader är OK, eftersom Gridex sänder AB (ack.ts:708, utilts.ts:448).')
k('F-502','Skede (502) prövas bara mot E02/E03/E04, inte mot typen','BEKRÄFTAD','MEDEL',
 'lib/ediel/rulebook/fieldMatrix.ts:326; lib/ediel/utilts/headerGuide.ts:88-113',
 'U 25.A-5 §3.7 typtabeller (E66/E31 E02 eller E03, S02/S03 E04)',
 'Granskarens p1 "E66 MKS E04" ger positiv APERAK. Stickprov: U-F-054-1-08/S07, AGG-F502, R-S01-502-002.',
 'Fel skede godtas (robusthet).')
k('F-509','Saknad underordnad roll-NAD (509) godtas','BEKRÄFTAD','MEDEL',
 'lib/ediel/utilts/headerGuide.ts:26-37',
 'U 25.A-5 §3.7: 509 R i E66/E31/S02/S03/S05; Bilaga 1: saknat R ger 41',
 'Kodläsning: bara en befintlig NAD kontrolleras. Stickprov: U-F-051-1-07/S02, R-E31-509-004, V36-AC-BPI-S07.',
 'Robusthet.')
k('F-223','Otillåten 223 (även Z03 som togs bort 2026-10-01) godtas','BEKRÄFTAD','MEDEL',
 'lib/ediel/rulebook/utilts25A4.ts:196-205 (assertUtiltsTransactionReasonAllowed anropas inte vid mottagning)',
 'U 25.A-5 Bilaga 1: STS+7 fält 223 giltiga koder E03, E20, E23 … E88, Z01',
 'Eget prov u1.out: E66 STS+7++XX9 ger positiv APERAK. Stickprov: R-E31-223-005, R-S02-223-003, OBJ-S02-UPDATE.',
 'Robusthet.')
k('F-254-513','R-fälten 254 och 513 prövas inte (saknat eller otillåtet värde godtas)','BEKRÄFTAD','MEDEL',
 'lib/ediel/utilts/fieldMatrixProjection.ts:48-51 (settlement_method och metering_point_type finns inte i requiredTransactionReaders)',
 'U 25.A-5 §3.7 (254 R i S03/E31, 513 R i E66/E31); Bilaga 1',
 'Kodläsning: bara X-läsare för dessa nycklar. Granskarens p1/p5 bekräftar. Stickprov: U-F-057-1-06/E31, R-E31-513-005, U-F-052-1-06/S03.',
 'Robusthet.')
k('F-506','Otillåten produktkod (506) godtas','BEKRÄFTAD','MEDEL',
 'lib/ediel/utilts/fieldMatrixProjection.ts:52-58; lib/ediel/utilts/profiles.ts',
 'U 25.A-5 Bilaga 1 LIN-koduppräkning (8716867000030 m.fl.)',
 'Granskarens p1 "E66 LIN bad" (1234567890123) ger positiv APERAK. Stickprov: R-E30-506-006, UTILTS-LIN-8716867000146, FK-U-F-051-1-15/S03.',
 'Robusthet. UTILTS-LIN-7331507000105 gäller en kod som saknas i Bilaga 1 (gas) och hör bara löst hit.')
k('F-511','Femdelad produktkombination (511a–e, PIA) prövas inte utanför S01','BEKRÄFTAD','MEDEL',
 'lib/ediel/utilts/fieldMatrixConditions.ts; lib/ediel/utilts/fieldMatrixProjection.ts:52-58',
 'U 25.A-5 §3.9 PIA och Tidsserieprodukter (Svk) per kortkod',
 'Granskarens p5 "S03 bad PIA" ger positiv APERAK. Stickprov: UTILTS-r5-S05-F511c-DEL, R-E31-511-005, V34-TS-041.',
 'Robusthet.')
k('F-PRODKATALOG','Tidsserieproduktkatalogen används bara för S01; E31/S03 prövas inte mot produktens fält','BEKRÄFTAD','MEDEL',
 'lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts',
 'Tidsserieprodukter (Svk 2026-09-28) och U 25.A-5 §3.9',
 'Kodläsning (samma grund som F-511). Rader V34-TS-007..-045 lästa i urval (L915, L917, U915).',
 'Robusthet. Samma rotorsak som F-511.')
k('F-264','Ogiltig enhetskod ger UTILTS-ERR E73 i stället för APERAK 42/264','BEKRÄFTAD','HÖG',
 'lib/ediel/utilts/quantityUnitScope.ts:81; lib/ediel/utilts/profiles.ts:168',
 'U 25.A-5 Bilaga 1 s. 122: 264 "KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, HTZ" (APERAK 42); Bilaga 2 s. 131: E73 gäller "enhet stämmer mot masterdata"',
 'Granskarens p1 "E66 MEA XYZ" ger E73 (funktionell). XYZ finns inte i Bilaga 1-listan. Stickprov: R-E31-264-004, U-F-052-1-04/S03, U-F-057-1-04/E66.',
 'Fel kvittenstyp och felkod mot motparten.')
k('F-516-AGG','Saknad 516 får A904 511a/QTY/6060, och negativt aggregat ger APERAK 41/511a i stället för UTILTS-ERR E98','TROLIG','MEDEL',
 'lib/ediel/utiltsEngine.part-1.ts:1205-1246; lib/ediel/utilts/profiles.ts:169',
 'U 25.A-5 Bilaga 2 (E98/E90); rättelsepost K-07',
 'Granskarens p5 "E31 neg" ger 41/511a. Källhänvisningen K-07 kontrollerades inte mot originalsidan. Stickprov: UTILTS-V35-CHK-E98, R-E31-516-002, U-K-132-1-15.',
 'Fel felkod eller kvittenstyp. Om K-07 håller är allvarlighetsgraden HÖG.')
k('F-E87','Antal observationer (E87) prövas bara för E66/S02; S02 prövas inte mot tolv framtida månader','TROLIG','MEDEL',
 'lib/ediel/utiltsEngine.part-1.ts:1112-1130,1177-1200',
 'U 25.A-5 §3.3 S02 (tolv kalendermånader); Bilaga 2 E87',
 'Granskarens p5 "E31 count" ger positiv APERAK. S02-raderna är HÄRLEDD. Stickprov: V36-S02-KOMB-041, V36-AF-245508, KRAV-2649CB3.',
 'Robusthet.')
k('F-SG5-999','Mottaget UTILTS med fler än 999 SG5 godtas; utvärderingsprojektionen ger tyst null','BEKRÄFTAD','MEDEL',
 'lib/ediel/core/receivedUtiltsTransactionValidation.ts:17,26; lib/ediel/core/messageBuilder/payloadPreflight.ts:458-465',
 'U 25.A-5 §3.9 s. 77: "Svensk tryckt max 999" (SG5)',
 'Granskarens p3 "1000 IDE" ger positiv APERAK. Stickprov: U-S-077-06, U-S-079-06, U-S-097-06.',
 'Robusthet. Utgående stoppas korrekt.')
k('F-E73-BYGG','Gridex E73 (begäran) byggs med fel 223 (E73), hårdkodat 502=E02, saknad 509/513 och extra RFF+TN/DTM+597','BEKRÄFTAD','HÖG',
 'lib/ediel/utilts.ts:448-455,473-476,497-499',
 'U 25.A-5 §3.3.1 och §3.7: "Koderna i E73 (begäran om E66) ska vara samma som den förväntade koden i svaret"; "E73: Koden Z01 om UTILTS-S02 begärs"',
 'Kodläsning: STS+7++E73::260, MKS+23+E02::260, NAD+DGI bara för periodisk DGI, inget CCI+++E12. Stickprov: R-E30-513-008, R-E30-509-008, V33-AK-E73-NO-512.',
 'Ett utgående E73 riskerar negativ APERAK från nätet (bilateralt meddelande). FK-U-F-063-1-05/E73 (LOC+175) är en saknad gren.')
k('F-ERR-MOTTAG','Mottagen UTILTS-ERR får alltid positiv APERAK utan anvisningskontroll','BEKRÄFTAD','MEDEL',
 'lib/ediel/utiltsEngine.part-1.ts:1473-1485',
 'U 25.A-5 Bilaga 1 (ERR-fälten 528/529/531/504 kontrolleras som övriga UTILTS)',
 'Granskarens p3 "ERR no 4343" och "ERR no STS E01" ger positiv APERAK. Sändningsdelen (ack.ts:675-755) är OK. Stickprov: FK-U-F-066-1-19/ERR, FK-U-F-066-1-10/ERR, V36-AF-ERR529.',
 'Felaktiga ERR kvitteras positivt (robusthet). Sändningsdelen i raderna stämmer.')
k('F-ERR-531','Avvisningsorsakerna E29, E16, E18, E47 och E55 genereras aldrig; E87 skrivs om till E10','BEKRÄFTAD','MEDEL',
 'lib/ediel/ack.ts:608-628; lib/ediel/utiltsEngine.part-1.ts',
 'U 25.A-5 Bilaga 2 s. 129–131 (E29, E16, E18, E47, E55)',
 'git grep i lib/ediel/utilts*: inga producenter för dessa koder. Stickprov: UTILTS-REQUEST-ERROR, V36-AK-S02-ORIGIN, V33-AK-T-PHYSICAL-UNKNOWN.',
 'Behörighets- och masterdatafel ges inte som UTILTS-ERR. Om behörighetskontroll saknas helt är det ett tenant- eller ägarskapsproblem som bör prövas separat.')
k('F-E10','E10 (okänd anläggning) prövas bara för E30/E66, inte för S02/S07','TROLIG','MEDEL',
 'lib/ediel/utiltsEngine.part-1.ts:377-394',
 'TGT U1.2.2 (E10 för okänd anläggning i S02); U 25.A-5 Bilaga 2',
 'Kodläsning enligt granskaren. Alla 5 rader lästa.',
 'Robusthet.')
k('F-A503','APERAK DOC skrivs alltid med 1131=SVK','TROLIG','LÅG',
 'lib/ediel/aperakEngine.ts:309',
 'U 25.A-5 §3.9 DOC: 1131 "SVK" status D; exempel "DOC+E66::260+12345", "DOC+S01:SVK:260+…"',
 'Kodläsning av aperakEngine.ts:309. Villkoret för D står inte uttryckligen i källan; exemplen följer originalets BGM. Alla 5 rader lästa.',
 'Ett D-element med för mycket information får inte ge avvisning (T §7.5), så det är kosmetiskt.')
k('F-VILLKOR','Villkorade D-fält och observationsfält (530a, 520, 309, 259, 262, 507a/b, 516 m.fl.) utvärderas inte','TROLIG','MEDEL',
 'lib/ediel/utilts/fieldMatrixProjection.ts:129-130 (dependent_condition, branch_condition); lib/ediel/utilts/fieldMatrixConditions.ts',
 'U 25.A-5 §3.7 villkor per fält; Bilaga 1',
 'Kodläsning: unresolvedReason ger dependent_condition eller branch_condition, och ingen issue byggs. Andra ägare kan pröva enstaka fält, vilket inte spårades fullt. Stickprov: R-E30-224-004, U35-K022, V45-PAK-REGISTER.',
 'Robusthet. V43-KALLRANG och V43-REQUEST-SOURCE (GRIDEX) är metaregler om källrangordning och kan inte prövas mot kod.')
k('F-E74','Ingen E74-byggare (begäran om aggregerade serier)','FALSKT POSITIV','',
 'lib/ediel/rulebook/utiltsMarketSemantics.ts:52 (bilateralRequired true, supplierSupport manual_review)',
 'U 25.A-5 s. 26–27: "Meddelandet används efter bilateral överenskommelse"; "UTILTS-Request kan användas av samtliga aktörer ... om meddelandet är implementerat"',
 'Kodläsning: E74 är medvetet bilateral och manuell. Stickprov: U-F-062-1-19/E74, V34-KOMB-100, V34-KOMB-453.',
 'Valfritt bilateralt meddelande som medvetet inte är infört. Gridex sänder inget felaktigt E74. Det är en funktionslucka, inte ett fel mot källan.')
k('F-S07','Ingen S07-byggare','FALSKT POSITIV','',
 'lib/ediel/rulebook/utiltsMarketSemantics.ts:46 (bilateralRequired true, manual_review)',
 'U 25.A-5 §3.3: S07 används efter bilateral överenskommelse',
 'Kodläsning. Stickprov: FK-U-F-054-1-03/S07, FK-U-F-058-1-05/S07, V36-AK-S07-F530A.',
 'Valfritt bilateralt meddelande som medvetet inte är infört (samma bedömning som F-E74).')
k('F-REGKOD','Ingen kodlista eller helgtabell för räkneverkstyper (RFF+AES/527)','FALSKT POSITIV','',
 'lib/ediel/utilts/meteringObservationParser.ts:101; lib/ediel/utilts/structuralComparison.ts:115-117 (E62-kontroll finns)',
 'Räkneverkskoder 1.7: "Använd koden i berört PRODAT-fält och som UTILTS 527"; U 25.A-5 Bilaga 2 s. 131: E62 "Kontrollera att RegisterId stämmer mot erhållen strukturinformation"',
 'Stickprov: REG17-01-025, REG17-01-086, REG17-03-028. Reglerna styr avsändarens (nätets) kodval. Mottagarens kontroll (E62 mot strukturinformation) finns i structuralComparison.ts.',
 'Kodvalet är nätets skyldighet. Tolkning av tariffperioder för fakturering är ett verksamhetsbehov, inte en Ediel-avvikelse.')

ov={}  # id -> (nytt,skal)
def setov(ids,nytt,skal):
    for i in ids: ov[i]=(nytt,skal)
DSO_PROV=['V23-Z03L-VAG-206-FEL-OFFSET','V23-Z03L-VAG-207-SAKNAS','V23-Z03L-VAG-207-FEL-KVAL','V23-Z03L-REF-209-SAKNAS','V21-Z08-VAG-312-SAKNAS','V24-Z09D-HUVUD-DO-SAKNAS','V24-Z09D-HUVUD-DO-AGENCY-FEL','V26-Z09B-PROFIL-UNK-ACK','V26-Z09B-PROFIL-FR-SAKNAS']
setov(DSO_PROV,'UTANFÖR-ANM','Provet prövar mottagarens APERAK för ett meddelande som Gridex sänder (Z03L/Z08/Z09B/Z09D); mottagningen är nätets roll.')
setov(['V18-Z04LK-38','P27-E2SE7A-Z03L-250-SG8-N-GRIDEX','P27-E2SE7A-Z03LK-250-SG8-N-GRIDEX','Z04AZ25-K-A-JULY-MISSING-ROLE','Z04AZ25-K-F260-A-ROLE'],'AVVIKELSE MOT GRIDEX-KRAV','Säkerhet GRIDEX: enligt instruktionen avsnitt 3 rapporteras avvikelsen som AVVIKELSE MOT GRIDEX-KRAV, inte som SAKNAS/FEL.')
setov(['V43-KALLRANG','V43-REQUEST-SOURCE'],'EJ PRÖVAD','GRIDEX-metaregel om rangordning av källor och dokumentbindning, inte en kodkontroll. Hör inte till 530a-klustret.')
setov(['UTILTS-V36-D-S07-HOUR'],'UTANFÖR-ANM','Gäller sändning av S07, som är bilateral och medvetet inte införd (utiltsMarketSemantics.ts:46).')
F313_OK=['U-DE-072-43','U35-K002','UTILTS-SEG-r5-BGM-4343','UTILTS-V34-SEG-r5-BGM-4343','UTILTS-V35-SEG-r5-BGM-4343','UTILTS-V36-SEG-r5-BGM-4343','U35-0171','AGG-F313','UTILTS-F313-16']
setov(F313_OK,'OK','Format- eller sändkrav för 4343: Gridex sänder AB i ERR och E73 (ack.ts:708, utilts.ts:448), och NA godtas. Raden gäller inte utelämnad begäran vid mottagning.')
setov(['MSG-P-Z04D','MSG-P-Z09D','RT-13'],'EJ PRÖVAD','Datumet 2027-01-01 är ingen avvikelse i sig. Innehållet (26.A-processen eller frånkoppling enligt ellagen) prövades inte.')
for i,a,cl,u,s in out:
    if cl=='C1-24H-NAT': ov.setdefault(i,('UTANFÖR-ANM','Sändfristen på 24 h för Z04L/Z05L/Z04D är nätföretagets skyldighet. Gridex bevakning finns och bedöms i C1-Z04-BEVAKNING.'))
    if cl=='C2-7111-CONTRL': ov.setdefault(i,('OK','Negativ CONTRL är rätt enligt T 24.A r7 §2.1.2 (format i 7111 an..3). Matrisens ERC 41/242 är fel mot källan (matrisfel).'))
    if cl=='C2-Z04AD-FRIST': ov.setdefault(i,('UTANFÖR-ANM','Nätets sändfrist för Z04A/Z04D. Katalograden (inbound) används inte vid körning.'))
    if cl in ('F-E74','F-S07'): ov.setdefault(i,('UTANFÖR-ANM','Bilateralt meddelande (efter överenskommelse) som medvetet inte är infört (manual_review). Ingen felaktig sändning sker.'))
    if cl=='F-REGKOD': ov.setdefault(i,('UTANFÖR-ANM','Kodvalet för räkneverk görs av avsändaren (nätet). Mottagarens E62-kontroll finns (structuralComparison.ts:115-117).'))

with open(J+'fp_v3_rader.tsv','w') as f:
    f.write('id\tomrade\tkluster\tnytt_utfall\tskal\n')
    for i,a,cl,u,s in out:
        n,sk=ov.get(i,('',''))
        f.write(f'{i}\t{a}\t{cl}\t{n}\t{sk}\n')
cnt=collections.Counter(x[2] for x in out); om=collections.defaultdict(set)
for i,a,cl,u,s in out: om[cl].add(a)
with open(J+'fp_v3.tsv','w') as f:
    f.write('kluster\tomraden\tsakfraga\tantal_rader\tverdikt\tallvarlighet\tkodstalle\tkalla\tbevis\tmotivering\n')
    for cl in K:
        d=K[cl]
        f.write('\t'.join([cl,','.join(sorted(om[cl])),d['sakfraga'],str(cnt[cl]),d['verdikt'],d['allvarlighet'],d['kodstalle'],d['kalla'],d['bevis'],d['motivering']]).replace('\n',' ')+'\n')
    f.write('\t'.join(['C2-MATRIS-225','C2','P26-R4-10-NO-OLD-METER: matrisen är inbördes motstridig (regel: 41/225; kolumnen Förväntat källutfall: positiv APERAK eftersom 225 är grått)','0','MATRISFRÅGA (utfall OK står kvar)','','lib/ediel/prodat/prodat26AFieldMatrix.ts (225 R i Z10)','P 26.A r4 s. 22 (225 R i Z10); Bilaga 4 s. 125: 225 gråmarkerat, "Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte)"','Eget prov q1.out: Z10 utan RFF+Z02 ger 41/225. Den renderade sidan fp/v3/img/p26-125.png visar att 225 är grått.','"Behöver inte" gör kontrollen frivillig, inte förbjuden. Koden följer regeltexten och §2.2 (R). Matrisens kolumn läser in ett förbud som källan inte har. Raden är inte FEL och ingår inte i radfilen.'])+'\n')
miss=[c for c in cnt if c not in K]; print('cluster utan metadata',miss)
print(collections.Counter((K[c]['verdikt'],K[c]['allvarlighet']) for c in K))
