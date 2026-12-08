# Kvarvarande frågor efter genomgång av Ediel-källorna

Tre brev att kopiera. Varje fråga anger fält, scenario och vad källorna säger. Frågor som källorna redan besvarar är borttagna.

---

## a) Till Svenska kraftnät, Ediel kundtjänst

Ämne: Frågor om tillämpning av PRODAT, UTILTS och tekniska regler

Hej,

Vi bygger stöd för rollerna elhandelsföretag och energitjänsteföretag och har gått igenom Ediel-källorna nedan. Följande frågor kan vi inte besvara ur dem. Vi tar gärna emot svar per nummer.

Källversioner vi har läst (med förkortningen som används i frågorna):
- P: PRODAT/APERAK 26.A rev 4 (2026-11-04)
- P27: PRODAT/APERAK 27.A rev 1 (2026-11-04) (gäller från 2027-04-01)
- U: UTILTS/APERAK 25-A-5 (2026-10-01)
- T: Generella tekniska regler 24.A rev 7 (2026-12-03)
- H 26B: Svensk Elmarknadshandbok 26B (2026-10-01)
- TGT: TGT PRODAT/UTILTS 6.0.6 (2026-08-27)
- AGT PRODAT 5.0.2, APERAK 05.B.5, CP-SVK ver 5 och Tidsserieprodukter 2026-09-28

1. **Fält 208 (NAD+DO) i PRODAT och NAD+MR i UTILTS** – scenario: mottaget meddelande med giltigt Ediel-id för en annan aktör som mottagare. P §3.2 s. 90 kräver negativt APERAK (applikationsfel) och T §5.4.4 s. 30 anger avsändande adress och aktör, men ingen källa anger ERC, A903 eller A904, och TGT-testfall 1.4.1 har utgått. Är ERC 42 med A904 208 och A905 ”Felaktigt Mottagare (Ediel-ID) <värde>” rätt för PRODAT, och vilken kod gäller för UTILTS med fel NAD+MR?
2. **Fält 314 (löpnummer i LIN)** – scenario: löpnummer med lucka, i fel ordning eller som inte börjar på 1. P Bilaga 4 s. 122 anger BGM 27 och att hela meddelandet avvisas, men ingen ERC-kod och inget exempel. Ska ERC 42 med A904 314 och A905 ”Felaktigt Sekvensnummer <värde>” användas, och ERC 41 när fältet saknas?
3. **Fält 313 (kvittensbegäran, BGM/4343) i PRODAT** – scenario: mottaget PRODAT utan kvittensbegäran, eller med annat värde än AB/NA. T §2.2 s. 18 säger att en utelämnad begäran inte ska behandlas som fel, medan P Bilaga 4 s. 122 säger att meddelandet får avvisas; ingen källa anger företräde, men för UTILTS är frågan avgjord i U §3.9 s. 72. Bekräftar ni att mottagaren inte ska avvisa när 313 saknas, och att ett ogiltigt värde ger ERC 42 med A904 313?
4. **Fält 223 (Z26) i Z04A** – scenario: Z04A mottagen från 2027-07-01 när elhandlaren inte har förlorat sitt balansansvar. P27 §2.1 s. 15 säger att Z04A för sistahandsleverantör bör avvisas om förutsättningarna saknas, och elmarknadslagen 11 kap. 22–28 §§ knyter dem till förlorat balansansvar som inte återställts, men ingen källa anger felkod. Vilken ERC och A904 gäller, och hur ska mottagaren kunna pröva förutsättningarna?
5. **Fält 227 (kund-id)** – scenario: kund-id som är korrekt men inte knutet till den angivna anläggningen. P Bilaga 4 s. 126 säger att kopplingen kontrolleras och H 26B s. 78 att Z03LK vid inflytt bevakas i stället för att avvisas, men ingen källa anger felkoden. Är ERC 42 med A904 227 och A905 ”Felaktigt Kund-id <värde>” rätt utfall utanför bevakningsfallet?
6. **Fält 217, 242 och 254** – scenario: mätmetod, produktkod och avräkningsmetod som var för sig är giltiga men inte bildar en tillåten kombination enligt tabellen i P §2.6. Fältregeln för 242 i P Bilaga 4 s. 124 hänvisar till tabellen, men ingen källa säger vilket fält som ska pekas ut. Ska A904 vara 242 i det fallet?
7. **CCI++Z13 och RFF+LI** – scenario: segmentet förekommer två gånger, vilket UNSM PRODAT D.97A tillåter men Ediel-anvisningen inte. T §2.1.2 s. 12–13 säger att felet hanteras i APERAK, men ERC och A904 anges inte i P, P27 eller handboken. Vilken ERC och A904 ska användas?
8. **Fält 210 och 211 (DTM+92/DTM+93) i Z09D** – scenario: två DTM+92 eller två DTM+93 i samma Z09D. P s. 123 ger kod 109 bara när både 210 och 211 skickas, och ingen källa anger kod för en dubblerad kvalificerare. Vilken ERC, A903 eller A904 ska användas?
9. **Fält 312 (version)** – scenario: E2SE5A, eller E2SE6A efter 2027-04-14. T §1.4 s. 4 ger två veckors övergång men ingen felkod, och P Bilaga 4 s. 122 i både 26.A och 27.A anger fortfarande E2SE5A. Är BGM 27 med ERC 42 och A904 312 rätt, och kan Bilaga 4 rättas?
10. **UNB 0004 och 0010** – scenario: avsändare och mottagare ombytta i UNB medan NAD är rätt. T §2.1.2 s. 13 säger att CONTRL inte kontrollerar identiteter, och fallet beskrivs inte i P eller T. Ska mottagaren sända något negativt svar, och i så fall vilket och med vilken kod?
11. **UNB 0026 (311) och version (312) för Z13–Z18** – scenario: Z13, Z14, Z15 eller Z18 med gasprofil, t.ex. 27-DDQ-PRODAT eller E2SE6B. P §2.4.1 s. 37 säger att Z13–Z18 inte används på naturgasmarknaden, men anger ingen felkod. Ska svaret vara ERC 40 med A903 100 eller ERC 42 med A904 312?
12. **Produkt L654Q** – scenario: uppmätt industriförbrukning på exakt 50 MW. P och P27 s. 71 samt Tidsserieprodukter 2026-09-28 anger över 50 MW, medan H 26B §7.1.7 s. 146 anger minst 50 MW. Omfattar L654Q exakt 50 MW?
13. **Z13 och 21-dagarsfristen** – scenario: ny Z13 efter en Z13 som inte godkänts, aktivt eller passivt. H 26B §11.3 s. 202 och EIFS 12 kap. 10 § räknar från att Z13 inkommit till nätet, och ny Z13 inom perioden ger Z14N A13, men källorna anger inte om mottagningsdagen räknas eller om ett aktivt nekande avslutar perioden. Är mottagningsdagen dag 0 eller dag 1, och får ny Z13 sändas direkt efter Z14N?
14. **Transaktionstyp S17/S19 i Z18 och Z15** – scenario: energidelningstillstånd skapat med S17 under 2027-01-01–2027-03-31 som avslutas efter 2027-04-01. P27 §2.3 s. 36 säger att S19 används och S17/S18 inte används vid energidelning, utan undantag eller övergångsregel för befintliga tillstånd. Ska Z18 och Z15 för ett sådant tillstånd ha S19, E2SE7A och samma tillstånds-id (325)?
15. **Fält 217 (mätmetod) i Z13S** – scenario: energidelning med mätmetod Z03. P27 §2.3 s. 36 säger att bara 15-minuters mätmetod förekommer vid energidelning, men exemplet i Bilaga 5 s. 139 har Z03. Rättas exemplet, eller är Z03 tillåten i Z13S och Z14S?
16. **Z13 och Z18 (EIFS 7 kap. 12 §)** – scenario: ett företag som elproducenten utsett anmäler start och avslut av rapportering. H 26B §7 s. 141 knyter rapporteringen till rollen energitjänsteföretag och P anger E19 i Z13, men ingen källa säger att anmälan görs med Z13/Z18. Ska Z13 och Z18 användas, och gäller då elanvändarens godkännande och 21-dagarsfristen?
17. **UNH och NAD+MR i UTILTS-kuvert** – scenario: flera UNH–UNT, eller olika NAD+MR, i samma UNB–UNZ. U §3.6.19 s. 48 förbjuder båda, men anger inte kvittensnivå, kod eller referens. Ska mottagaren svara med CONTRL, APERAK eller ERR, och med vilken kod och originalreferens?
18. **Fält 311 (Application Reference) och 509 (rollkod)** – scenario: två var för sig giltiga men oförenliga koder, t.ex. 23-DDQ- i UNB med DGI-roll i NAD. T §5.2.3 s. 27 kräver att rollen i 311 stämmer med 509, och aggregatexempel 4 s. 37 visar 313/41/509 när 509 saknas, men ingen källa anger fältet när båda värdena är giltiga. Vilket fält ska anges i A904?
19. **Upplösning dygn i UTILTS** – scenario: dygnsavräknad anläggning utan mätarställningar med transaktion längre än ett dygn. U §3.6.18 s. 47 kräver ett dygn när anläggningen inte är månadsavräknad, men Bilaga 2 s. 131 tillåter upp till en kalendermånad utan att skilja på avräkningsmetod. Får transaktionen i det fallet omfatta mer än ett dygn?
20. **Fält 262 och 510 i E66** – scenario: mottagen U108Q, UT304Q eller UT305Q. Tidsserieprodukter 2026-09-28 kräver 262 respektive 262 + 510, medan U Bilaga 2 s. 130 har ”-” för E66, och inget korrigerat exempel finns. Gäller produktlistan, och kan ett korrigerat exempel publiceras?
21. **Paketering av UTILTS** – scenario: kvarts- och månadsupplösning i samma meddelande, BPI-suffix som inte stämmer med upplösningen, eller flera olika anledningar i ett meddelande. U §3.6.19 s. 48 anger paketeringsreglerna men inte kvittensnivå, felkod eller fält. Vilken kvittensnivå, kod och vilket fält gäller för vart och ett av felen?
22. **Fält 515 i S02 och bilateral överenskommelse** – scenario: S02 med negativt värde, och S02 för dygnsavräknad anläggning utan överenskommelse. H 26B §7 s. 134–141 säger att negativa värden inte ska förekomma och att S02 utan överenskommelse ”troligen” avvisas, men ingen källa anger felkod. Vilken kod gäller för negativt värde, och ska S02 utan överenskommelse avvisas och i så fall med vilken kod?
23. **UNB 0035 (testflagga) i CONTRL** – scenario: CONTRL på ett testmeddelande med 0035 = 1. T §4.2.1 s. 25 anger flaggan bara för testmeddelanden och APERAK 05.B.5 §7.3 rekommenderar spegling i APERAK, men för CONTRL finns ingen regel. Ska CONTRL bära 0035 = 1 när originalet gör det?
24. **UNA** – scenario: UNA saknas men standardtecken används, eller UNA anger avvikande tecken. T §4.1.1 s. 23 säger att UNA alltid ska skickas och §2.1.2 s. 13 att separatorer kontrolleras enligt UNA, men utfallet anges inte. Vilket CONTRL-utfall och vilken kod gäller i de två fallen?
25. **Spärrkontroll (CRL) och certifikat** – scenario: ny CRL kan inte hämtas, eller certifikat för mottagaren saknas. T Bilaga A.3.2.1 s. 44 föreskriver föregående CRL och klartext över TLS med larm, medan CP-SVK ver 5 §4.4.7 c säger att certifikatet då inte ska accepteras, på förlitande parts egen risk. Gäller T före CP-SVK?
26. **Certifikat för ombudets adress** – scenario: ett ombud med en gemensam registrerad SMTP-adress som betjänar flera bolag och rollerna DDQ och DGI. T Bilaga A.1.4 s. 41 tillåter att ombudet använder en registrerad SMTP-adress för all trafik, och T §5.2.2, §5.4.1 och Bilaga A.4.2 knyter certifikatet till adressen, men ingen källa anger antal certifikat eller hur de registreras. Räcker ett certifikat för adressen, och hur registreras det i Edielportalen?
27. **Identifierande fält** – scenario: mottagen identifierare som är syntaxgiltig men innehåller å, ä eller ö. T §6 s. 34 förbjuder tecknen, men ingen felkod finns i P Bilaga 4, U Bilaga 1 eller TGT. Vilken kontrollnivå och kod gäller?
28. **Anmälan av uppsägning till den systemansvariga** – scenario: elleverantören säger upp ett avtal från 2027-01-01 och ska enligt elmarknadslagen 12 kap. 12 § anmäla det samma dag. Inget meddelande, ingen undertyp och inga fält finns i H 26B, P 26.A, P 27.A eller processbeskrivningarna. Med vilket meddelande, vilken undertyp och vilka fält görs anmälan, och vad gäller tills det är publicerat?
29. **Z04L inom 24 timmar** – scenario: godkänt leverantörsbyte från 2027-01-01. Elmarknadsutvecklings besked 2026-09-04 anger 24 timmar från mottagen Z03L och EU 2026/855 har en referensmodell från 2026-12-31, medan H 26B s. 69 anger tre dagar och varken helger, Z03L mottagen före nyår eller Z05L nämns. Påverkar helger fristen, vilken frist gäller för Z03L mottagen före 2027-01-01, och gäller 24 timmar även Z05L?
30. **Nätföretagets underrättelser till Svenska kraftnät** – scenario: underrättelse om start och avslut av mätvärden, inmatningspunkter om minst 1 MW och andelstalsidentiteter (EIFS 11 kap. 14–17 §§). H 26B §7.2 s. 152 anger strukturanmälan i eSett Online Service, och ingen källa anger något Ediel-meddelande. Görs underrättelsen med ett Ediel-meddelande, och berör den elhandelsföretag eller energitjänsteföretag?
31. **Testdata för UTILTS, TGT UTILTS Bilaga 1 el 3-1-0-v2026** – scenario: testfall U2.2.4 och U3.2.2 har kvartsupplösning, 806/15 i cell C513 och C543 på leverantörsbladet och C114 på ESCO-bladet, men sista sekvensnummer är 24 och 26 i C534 och C567 respektive 24 i C135. TGT 6.0.6 s. 96 och 103 beskriver ett dygn med värden för 22 timmar och versionsbladet D73 bytet från timme till kvart, men cellerna har kvar timnumreringen. Kan testdatan rättas till kvartsnumrering, eller avser provet timupplösning?

Fråga 30 skickas även till Energimarknadsinspektionen för kännedom.

Tack på förhand.

Med vänliga hälsningar
Gridex EL AB

---

## b) Till Energimarknadsinspektionen

Ämne: Frågor om tillämpning av EIFS 2025:1

Hej,

Vi bygger stöd för rollerna elhandelsföretag och energitjänsteföretag och har följande frågor om EIFS 2025:1 som vi inte kan besvara ur föreskriften, Svensk Elmarknadshandbok 26B (2026-10-01, H 26B) eller PRODAT/APERAK 26.A rev 4 och 27.A rev 1 (2026-11-04).

1. **PRODAT fält 323 (syfte)** – scenario: syftet ”Giltigt tillstånd saknas” i EIFS 2025:1 12 kap. 8 §. Fält 323 har bara B71–B76 i PRODAT 26.A och 27.A, och varken handboken eller EU 2023/1162 förklarar det sjunde syftet. I vilket fall ska syftet användas, och hur ska det anges när PRODAT saknar kod?
2. **Frister i dagar** – scenario: en frist som ”tredje dagen” eller ”12:e dagen” slutar på lördag, söndag eller helgdag. Handboken räknar från dagen efter händelsen och flyttar bara fristen där det uttryckligen står, och lag (1930:173) 2 § nämns inte för EIFS-frister. Gäller lag (1930:173) 2 § för fristerna i EIFS 2025:1?
3. **Tre vardagar vid saknad kvittens** – scenario: avsändaren har inte fått kvittens 30 minuter efter att meddelandet kom mottagaren tillhanda. H 26B s. 66 och s. 190 säger att saknad kvittens efter 30 minuter ska påtalas inom tre vardagar, men att fristen startar vid 30-minutersgränsen är en sammanläsning. Räknas de tre vardagarna i EIFS 2025:1 1 kap. 4 § från tidpunkten 30 minuter efter att meddelandet kom tillhanda?
4. **Anmälan av uppsägning samma dag** – scenario: elleverantören säger upp ett avtal från 2027-01-01 och ska anmäla det samma dag enligt elmarknadslagen 12 kap. 12 §. Ei har föreskriftsrätt enligt SFS 2026:1522 12 kap. 24 §, men vi hittar ingen föreskrift och inget publicerat Ediel-meddelande. Kommer Ei att meddela föreskrift om hur anmälan görs, och finns en interimskanal från 2027-01-01?

Vi har också frågat Svenska kraftnät med vilket meddelande nätföretaget underrättar enligt EIFS 2025:1 11 kap. 14–17 §§; svaret får gärna kompletteras från er sida.

Med vänliga hälsningar
Gridex EL AB

---

## c) Till jurist eller dataskyddsombud

Ämne: Dataskyddsfrågor för mätvärden och kunduppgifter i Ediel

Hej,

Ediel-källorna (PRODAT/APERAK 26.A rev 4, Svensk Elmarknadshandbok 26B, Generella tekniska regler 24.A rev 7 och EIFS 2025:1) besvarar inte följande frågor. Vi behöver ett ställningstagande per fråga för rollerna elhandelsföretag och energitjänsteföretag.

1. **Mätvärden hos energitjänsteföretag** – scenario: tillståndet att hämta mätvärden har upphört eller samtycket återkallats. Ediel-källorna anger ingen lagrings- eller raderingstid, och EU 2023/1162 har en raderingstidsstämpel som PRODAT inte kan bära. Hur länge och för vilka ändamål får bolaget behålla och använda mätvärdena, och på vilken rättslig grund?
2. **Bevarandetider** – scenario: råfiler, kvittenser, mätvärden, ärenden och kunduppgifter för rollerna elhandel och energitjänsteföretag. Utväxlingsloggen sparas minst 30 dagar och räkenskapsinformation enligt bokföringslagen, och sexårskravet i EIFS 1 kap. 3 § gäller nätföretagets underlag, men ingen källa anger tider för dessa datamängder hos oss. Vilken bevarandetid gäller per datamängd och roll?
3. **Personnummer i Ediel** – scenario: personnummer som kund-id i PRODAT. PRODAT tillåter personnummer bara efter överenskommelse med elanvändaren och handboken nämner samtycke och rättslig skyldighet, men dataskyddslagen 3 kap. 10 § har inte prövats. Vilken rättslig grund gäller, och kräver ”överenskommelse med elanvändaren” samtycke enligt GDPR?

Med vänliga hälsningar
Gridex EL AB
