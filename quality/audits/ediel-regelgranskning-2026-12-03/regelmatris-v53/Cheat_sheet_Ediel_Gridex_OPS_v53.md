# Ediel · lathund för att bygga rätt meddelande

1. Öppna **Start här → Välj meddelande och byggflöde**. Filtrera på ärende, meddelande eller profil. Kontrollera avsändare, mottagare, marknad och sändningsdatum. Öppna radens regler, fält och felutfall. [Öppna Excelmatrisen](./Ediel_regelmatris_Gridex_OPS_v53.xlsx)
2. Använd **Fältuppslag** för att söka på exempelvis `Z13S`, `F217` eller `UNB/0026`. Läs placering, format, krav och villkor. Öppna detaljraden för fullständig regel och källa. `R` är obligatoriskt enligt profilen. `D` beror på det angivna villkoret. `O` är valfritt. I PRODAT och UTILTS gäller O om D-noten saknar ett tillämpligt villkor eller om villkoret inte uppfylls (T §7.5). `X` eller `–` anger ett fält som inte används enligt den aktuella tabellen. Läs `M` i teknik- och schematabeller som obligatoriskt där den strukturen gäller. [Fältregler i teknisk Ediel](https://www.ediel.se/Portal/Document/3314#page=37) · [PRODAT R/D/O](https://www.ediel.se/Portal/Document/3338#page=16) · [PRODAT M/R/D/X i segmenttabellerna](https://www.ediel.se/Portal/Document/3338#page=42)
3. Bygg **EDIFACT** med `UNA → UNB → UNH … UNT → UNZ`. Börja alltid med `UNA:+.? '`. `?` frigör `'`, `+`, `:` och `?` och räknas inte i fältets längd. Använd `UNOC:3` (ISO 8859-1) för PRODAT, UTILTS och deras APERAK. CONTRL får använda `UNOB:2` eller `UNOC:3`. Inga styrtecken, inga radbrytningar och inga inledande nollor i numeriska fält, annars negativt CONTRL. Matcha meddelandets referens i `UNH` och `UNT` och utbytets i `UNB` och `UNZ`. Räkna segment respektive meddelanden. I **AI/BI** är filen semikolonavgränsad med fast fältordning och filversion `Ver20140401`. Avslutande semikolon på detaljraderna skickas alltid, även när fälten är tomma. I **XML** styr valt XSD elementordning, typer och kardinalitet. [Ediel-kuvert](https://www.ediel.se/Portal/Document/3314#page=23) · [Teckenuppsättning](https://www.ediel.se/Portal/Document/3314#page=34) · [AI/BI-format](https://www.ediel.se/Portal/Document/3344#page=8) · Matrisens flik **EDIFACT-kuvert**

## Meddelande, kod och kvittens

| Fall | Byggbesked |
| --- | --- |
| Svensk PRODAT | `BGM/1001` anger huvudtypen. `F223` anger den tillämpliga undertypen. Svensk 26.A använder `E2SE6A`. Från 1 april 2027 använder utgående svensk 27.A `E2SE7A`. |
| Mätåtkomst Z13 | Använd `UNB/0026=23-DGI-PRODAT`, `RFF+LI` för ärendet och `RFF+ANJ` för avtals- eller fullmaktsreferensen. Följ roll och fältvillkor för den valda undertypen. |
| Energidelning Z13S | Från 1 april 2027 används `F223=S19`. Vid sändning anges kvartsmätning, `CCI++Z04` följt av `CAV+Z04` (P27 §2.3: bara 15 minuter vid energidelning). Gridex kräver `CAV+Z04` och `DTM+354:15:806` i positivt Z14S. Z03 i Z13S avvisas inte av nätet (modell s. 33); Gridex tar aldrig emot Z13. Ett mottaget Z14S med `Z03` avvisas inte, men ger ingen tillståndseffekt förrän det har handlagts (Svk20, beslutat genom härledning). Från 1 april 2027 används `S19` i alla energidelningsmeddelanden Z13, Z14, Z15 och Z18, också för tillstånd som skapades med `S17`, och tillståndet avslutas med Z18 och samma `F325`. `Z24` annullerar bara Z15 och avslutar aldrig ett tillstånd (Svk19). Ordinarie `Z18V` för ESCO utan energidelning använder `S17`. Se Versionsval V12. |
| UTILTS | `BGM/1001` anger exempelvis `E66`. Samma `E5SE5A` förekommer i r3, r4 och r5. Välj utgåva efter giltighetsdatum. Ny sändning från 1 oktober 2026 följer r5. Vid mottagning godtas även närmast föregående version under två veckor, alltså till och med 14 oktober 2026. E72 begär E30, E73 begär E66 eller S02 och E74 begär E31 eller S03. Request används bara efter bilateral överenskommelse. Begär bara en meddelandetyp per Request. S06 har inte tagits i bruk. |
| CONTRL | Tekniskt syntaxutfall. Skicka CONTRL på varje mottaget EDIFACT-utbyte, även på APERAK och även när `UNB/0031` saknas. Ett positivt CONTRL skickas alltså även utan begäran. Skicka aldrig CONTRL på CONTRL. Skicka normalt inom 3 minuter och senast inom 30 minuter. `UNH+…+CONTRL:2:2:UN:EDIEL2'`. Kopiera originalets `UNB/0020` (högst 14 tecken), `S002` och `S003` till `UCI`. Använd `UCI/0083=1` vid tekniskt godkänt utbyte och `4` vid avvisning. Avsändaren larmar automatiskt vid negativt CONTRL. |
| APERAK och UTILTS-ERR | PRODAT använder `27` bara när inte en enda anläggning kan läsas in, till exempel vid fel i huvudet eller bruten F314-sekvens, och `34` så snart minst en anläggning kan läsas in (Svk2). Det först sända korrekta APERAK för ett objekt gäller (E24). I UTILTS ger anvisningsfel `313`, godkänd transaktion `312` och ett fel i efterföljande funktionskontroll UTILTS-ERR. |

[PRODAT-varianter](https://www.ediel.se/Portal/Document/3338#page=67) · [27.A och energidelning](https://www.ediel.se/Portal/Document/3378#page=36) · [UTILTS typkoder](https://www.ediel.se/Portal/Document/3364#page=72) · [UTILTS Request](https://www.ediel.se/Portal/Document/3364#page=27) · [UTILTS versionsövergång](https://www.ediel.se/Portal/Document/3364#page=121) · [CONTRL sändregel](https://www.ediel.se/Portal/Document/3314#page=12) · [CONTRL fält](https://www.ediel.se/Portal/Document/3314#page=16) · [PRODAT F314](https://www.ediel.se/Portal/Document/3338#page=122) · [UTILTS kvittenskoder](https://www.ediel.se/Portal/Document/3364#page=113) · [UTILTS kvittensflöde](https://www.ediel.se/Portal/Document/3364#page=103)

## När en uppgift har ett eget villkor

- **Källans regel gäller rätt profil.** Läs flikens kodlista och villkor för samma utgåva och scenario. Källavvikelser visar var ett tryckt exempel skiljer sig från uttryckligt fältkrav. Markera en cell och läs hela texten i formelfältet om texten är längre än radhöjden.
- **Koppla rätt identitet.** I PRODAT är kuvertets `0020`, meddelandets `0062`, dokument-ID, `RFF+LI` och `RFF+Z09` egna referenser. I UTILTS har APERAK eget `A203`. `DOC` kopplar till originaldokumentet och `ACW` till den aktuella originaltransaktionen när den ska återges. [PRODAT referenser](https://www.ediel.se/Portal/Document/3338#page=80) · [UTILTS APERAK](https://www.ediel.se/Portal/Document/3364#page=119)
- **Hantera källfrågor per fall.** Använd dokumenterad felkod, fältreferens och regel för fortsatt behandling. Exakt svarsformat eller kanalprofil prövas för det enskilda fall där källan lämnar en uppgift öppen. **Underlag för intyg v43** och **Bevis per driftfall** anger underlaget för prov och verifierad drift.

## Beslut 2026-12-05 som ändrar byggandet

Hela tabellen finns i fliken **Beslut 2026-12-05**. I cellerna står "Beslut 2026-12-05 (ID)", "Beslut 2026-12-05 (ID, härlett)", "Enligt källa (ID)" eller "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …". De öppna frågorna är exakt de 30 i `../beslut/BREV_slutliga_fragor.md`.

| ID | Regel |
| --- | --- |
| E19 | `DTM+164` (F327) i egen Z18 och mottagen Z15 anges i normaltid. En tidpunkt vid dygnsgräns skrivs med klockdelen `0000` och räknas inte om från civil tid, inte heller under sommartid. |
| E29/Svk17 | Z14 sänds bara av nätet. Positivt Z14V/Z14VH ska ha både `NAD+UD` och `NAD+IT`; Gridex bygger dem bara som testmotpart. Saknas någon av dem i ett mottaget meddelande sänds negativt APERAK med ERC 41, och tillståndet får ingen effekt. Z14N har ingen UD. |
| E30/Svk6 | Z18 sänds med B77–B80 och aldrig med E37. E37 är nätets kod i Z15 vid utflytt, och en sådan Z15 tillämpas som upphörande vid F327. En mottagen Z18 hanteras som fel mottagare. |
| E50 | Födelsedatum (`YYYYMMDD`, 1/260) får vara kund-id i Z18 men aldrig i Z13. |
| D11/E12/Svk18 | Tre veckor (21 dagar) räknas från att Z13 inkom till nätet och löper ut samma veckodag tre veckor senare (lag 1930:173 1 §). Ett godkännande efter fristen ger inget giltigt tillstånd. En ny Z13 inom perioden besvaras med Z14N A13, och ny Z13 får sändas först när fristen gått ut, även efter ett aktivt Z14N A13. |
| Svk5 | Z04A tas alltid emot till och med 2027-06-30. Från 2027-07-01 kontrolleras fält 260: giltigt nätområde där mottagaren är sistahandsleverantör (P27 Bilaga 4 s. 125). Källan säger att Z04A "bör avvisas" när förutsättningarna (förlorat balansansvar som inte har återställts) saknas. Öppen fråga: tills vidare ERC 42 med A904 223 när förutsättningarna uppenbart saknas, annars handläggning. |
| Svk7/E28 | Kund-id som inte är knutet till anläggningen ger 42/227 "Felaktigt kund-id <värde>" (härlett, form enligt TGT 4.3.5). Vid mottagning godtas även "Felaktigt Kund-id". Vid Z03LK vid inflytt bevakar nätet i stället för att avvisa. Skillnaden mellan 10 och 12 siffror i kund-id ger aldrig avvisning. |
| Svk3/D10 | Lucka, fel ordning eller annat startvärde än 1 i LIN-löpnumret (314) ger BGM 27 med ERC 42/314 "Felaktigt Sekvensnummer <värde>". Saknat värde ger 41/314. Ingen A903 (härlett). |
| Svk8/E27 | Giltiga men oförenliga 217/242/254 ger 42/242 (härlett). |
| Svk13 | Utgången version ger BGM 27 med 42/312. `E2SE6A` godtas 2027-04-01–14 (härlett). |
| Svk35 | Ett certifikat räcker för ombudets gemensamma adress. PRODAT-certifikat utfärdade från 2027-01-07 gäller två år och förnyas vartannat år (härlett). |
| Ei2 | Lag 1930:173 gäller EIFS-frister. En sista dag på lördag, söndag eller helgdag flyttas till nästa vardag; Gridex planerar egna sändningar till den oflyttade dagen (härlett). |
| E17 | S03 med skede E02/E03: `BGM+313+<id>+9`, `ERC+42::260`, `FTX+AAO++502::260+INCORRECT DATA E02`, `DOC+S03:SVK:260+<orig BGM/1004>`, A509 från originalet och `RFF+DM`; ingen 4343 och ingen ACW. |
| Svk4 | PRODAT Z01 utan 313 avvisas inte. Z02–Z18 utan 313 avvisas inte och kvittens sänds (öppen fråga). UTILTS: utelämnad BGM/4343 avvisas inte och kvittens sänds; det är beslutat enligt U §3.9 s. 72. Ogiltigt värde ger 42/313. |
| Svk33/E43 | UNOC:3 utan UNA men med Ediels tecken ger negativt CONTRL 0083=4. Avvikande UNA och saknad UNA med standardavgränsare är öppna. |
| Svk26/E42 | UTILTS: högst 999 SG5 per meddelande och högst 99 999 SG8 per SG5. |
| Svk28 | `530a` anges med varje mätarställning i E30, E66 och S07. |
| Svk29 | Ogiltig period ger E50. Fel antal observationer i en giltig period ger E87. I mottagna ERR godtas både E50 och E87. Felet i TGT-testdatan är en egen öppen fråga, Svk-TD24, som inte påverkar bygget. |
| Svk39 | AI-listan kvitteras inte och kasseras efter avstämning. |
| E36 | E73/E74 till Gridex har fel mottagare. ERR E14 används inte. |
| E16 | E31-T (dygnsavräkning) skickas inte till leverantör och ger ingen affärseffekt. Okänd processtyp ger 42/311. |
| D12 | PRODAT omsänds bara när meddelandet inte kom fram och UTILTS bara efter överenskommelse. Ett UNB-id återanvänds aldrig. |
| E9 | 226 i annulleringar är originalets. Ett återtag före sitt original hålls i en kort korrelationskö, och därefter sänds 42/226. |
| E52 | 235/236 sänds om det är möjligt. Om de saknas avvisas meddelandet aldrig. |
| E53/Svk34 | TLS krävs alltid. Om ny CRL inte kan hämtas används föregående CRL med larm. Har inget certifikat erhållits för mottagaren sänds PRODAT i klartext över TLS med larm; T ställer här inget villkor om tillfälligt fel. Kan PRODAT inte krypteras på grund av tillfälligt fel sänds det okrypterat med TLS, bara undantagsvis. |

| ED-ANM-01–04 | Energidelning från 2027-01-01. Elen ska vara förnybar (även via energilager) och delas inom samma elområde (elmarknadslagen 14 kap. 3 §). Anmälan anger elområdet för inmatningsanläggningen och för uttagsanläggningen (elsystemförordningen 13 kap. 5 § första st. 1 a–b). Överlåtaren får inte ha delning som huvudsaklig verksamhet, storföretag får inte delta över 6 MW, och delad el tas bara ut i en egen uttagspunkt med elavtal. En organisatör kan anmäla för deltagarna (14 kap. 9–10 §§). Avdrag per kvart = min(andel × inmatning, uttag); andelen avtalas, och taket kommer från Energiföretagens vägledning s. 5–6. Avdraget behöver inte göras vid de fyra undantagen i 14 kap. 6 §. |
| 1a1/1a2 | Gridex EL AB har Ediel-id 21660 i både DDQ och DGI (T §5.1); rollen anges i Application Reference och NAD. Samma SMTP-adress gäller alla roller (T §5.4.1). 92825 är bara systemets testid. |
| 1a4/1a5 | Balansansvarig är en inställning per bolag; för Gridex EL AB är det Bixia. Gas ingår i en senare etapp. Begäran om mätvärden finns med alla nätägare. |

Excelversion 53 (omgång 8) · SHA-256 e248eaa1a157f1fd9a035b220c5e30b4751bfdfcc6165711f414ed2f50578ce3
