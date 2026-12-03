# R11 – oberoende kontrolläsning del 2b (U, H, T/TEST, N ur UX/UA/TSP/RVK)

Arbetsanteckningar, fylls på grupp för grupp. Slutlig rapport (A–F) står sist i filen när alla grupper är klara.

## Grupp 1 – suffix U (UTILTS-anvisningen 25-A-5), 16 rader – KLAR

Kontrollerade: GOV-U9, ID-U4, ID-U5, ID-U6, ENV-U8, ACK-U34, ACK-U35, UTL-U14, UTL-U21, UTL-U46, MV-U39, MV-U40, MV-U41, MV-U42, MV-U44 (15 rader; UTL-U-raderna i övrigt och MV-U37/38/43/45 står redan i B8 F).

Avvikelser (förs in i B–D nedan):
- ID-U4: "NAD ska förekomma exakt tre gånger" gäller UTILTS (U §3.9 s. 76); i APERAK är rollsegmentet villkorat (U §5.5 s. 116: "Underordnad roll anges om fältet finns i mottaget UTILTS-meddelande").
- MV-U44: "RFF+TN per transaktion" saknar källans villkor "för icke dygnsavräknade anläggningar" (U §3.6.13 s. 42–43) och undantaget s. 42.
- MV-U42: första ledet är i källan "Grundrekommendationen" (typ T/R, inte T).
- Sidfel: ID-U5 (311 står s. 50 och 53, inte 52), ID-U6 (509 står s. 51 och 54), MV-U39 (s. 44), MV-U40 (s. 43, 45, 46), ACK-U34 (Figur 28 står s. 106), UTL-U21 (STS-regeln står s. 97).

## Grupp 2 – suffix H (Elmarknadshandboken 26B), 47 rader – KLAR

Kontrollerade: GOV-H01; EL-H01–H09, H12–H18, H20, H23–H26, H28, H31, H33–H35, H37–H39, H41, H42, H44, H45 (33); ES-H01, ES-H10; MV-H02, H04, H05, H08, H09, H10, H12, H13, H14, H15 (10); AI-H01. ACK-H01–H03 står redan i B8 F.
Handbokens tryckta sidnummer = pdf-sida minus 1; alla sidor nedan är tryckta sidnummer.

Avvikelser:
- EL-H33: "EL sänder dessutom Z09D-slut" står som tvingande; H §1.4.4 s. 45 säger "är det upp till elhandelsföretaget att själva avsluta även denna leverans om de inte vill/kan ha den kvar".
- EL-H23: "Första mätvärdesrapporten bär ärendereferens P" gäller i källan bara när både från- och tillkoppling skett före leveransstart (H §2.2.2 s. 53; §4.3.5 s. 106).
- Sidfel: EL-H03 (§4.1.7-texten står s. 86), EL-H20 (§4.1.9 står s. 91), EL-H28 (undantaget s. 100, exemplet s. 102), EL-H33 (Z09D-exemplet s. 72), MV-H02 (normaltid s. 135).

## Grupp 3 – suffix T och TEST-01–44 (TGT 6.0.6, AGT-P 5.0.2, AGT-U 5.0.0), 27 rader – KLAR

Kontrollerade: ACK-T24, T28, T29, T31, T32; EL-T20; TEST-01–05, 08, 09, 11, 14, 15, 22, 24, 28, 30, 31, 32, 40–44 (21). Övriga TEST-/T-rader står i B8 F. TEST-48 och TEST-49 (källa TD) ligger utanför uppdraget.
ACK-T28, T29, T31: lästa mot varje U-testfall i TGT kap. 6 (U1.2.1/b, U1.2.2/b, U1.3.1/b, U2.1.4/b, U2.1.8/b, U2.2.1/b–U2.2.4/b, U3.2.x) och mot §6.6 s. 112. Stämmer: ordinarie fall = ett APERAK respektive ett UTILTS-ERR, b-fall = ett per transaktion; BGM/1001 312/313; fast text MANDATORY FIELD MISSING / INCORRECT DATA <värde>.

Avvikelser:
- TEST-22: "Parterna ska komma överens" – källan: "är det viktigt att komma överens om testflagga ska användas eller inte" (AGT-P §2.7 s. 7; AGT-U §2.7 s. 7).
- TEST-31: "maximal fältlängd" och "Z04 med flera räkneverk" saknar källans "om möjligt" (AGT-P Bil. 1 s. 22).
- TEST-41: citatet är omkastat; källan: "negativa APERAK och negativa UTILTS inte testas fullt ut" (TGT §2.10 s. 18).
- ACK-T32: "Samma i TGT §2.14 s. 20" – TGT säger "ska testaktören kontakta Ediel kundtjänst och meddela att APERAK uteblivit" (ingen "skyldig", ingen e-post). I AGT-P står OBS-texten bara i L1, L7, E3, E4, E8 (3.2.1, 3.2.6, 3.3.1, 3.3.2, 3.3.6).

## Grupp 4 – suffix N ur UX, UA, TSP, RVK, 23 rader – KLAR

Kontrollerade: GOV-N69; ACK-N64; UTL-N40, N41, N42, N43, N45, N46, N47, N49, N54, N56, N57, N58, N59, N60, N61, N67, N68; MV-N50, N51, N52, N53.
UX-exemplen 1b–2h och 4a är lästa segment för segment (energiobservationerna räknade maskinellt), UA E31-2, E31-4, S03-1, ändringsloggen och Bilaga 6 ex. 1–4, UX Bilaga 4 ex. 2–4. TSP och RVK lästa ur Excel-filerna.

Avvikelser:
- MV-N51: påståendet "Rättelsen har inte samma transaktions-id" stämmer för 1g (och 1k) men inte för 1l, som raden anger som källa, och inte för 1j: där bär original och rättelse samma `IDE+24+MD200205832134`.
- MV-N50: 1k börjar inte med NULL utan med interpolerad ställning (E28) och energi kod 56.
- Citat: UTL-N41 ("ordningen spelar ingen roll" – källan: "ordningen inte spelar någon roll"), UTL-N56 ("när E66 kan knytas" – källan: "när E66-meddelandet kan knytas").
- UTL-N68: radhänvisningen "rad 3–7" täcker bara normaltidsregeln; fiktivt räkneverk står rad 12–13, kod 901 rad 143.
- B5 §5.5: "PT-koderna (963 rader)" – bladet har 959 PT-rader.

---

# SLUTRAPPORT R11

## A. Omfattning

Kontrollerat: varje rad i avsnitt 1.3 med bokstav i löpnumret som inte står i B8 avsnitt F, utom N-rader med källa EIFS. Varje rad är läst mot källtexten på den sida och i det avsnitt raden anger, och när saken inte stod där mot hela avsnittet.

| Grupp | Prefix (antal rader) | Summa |
|---|---|---|
| U – UTILTS-anvisningen 25-A-5 | GOV-U 1, ID-U 3, ENV-U 1, ACK-U 2, UTL-U 3, MV-U 5 | 15 |
| H – Elmarknadshandboken 26B | GOV-H 1, EL-H 33, ES-H 2, MV-H 10, AI-H 1 | 47 |
| T/TEST – TGT 6.0.6, AGT-P 5.0.2, AGT-U 5.0.0 | ACK-T 5, EL-T 1, TEST 21 | 27 |
| N – UX, UA, TSP, RVK | GOV-N 1, ACK-N 1, UTL-N 17, MV-N 4 | 23 |
| **Summa** | | **112** |

Dessutom: UX-exemplen 1b–2h och 4a mot UTL-N40–N49 och MV-N50–N53; kodlistorna TSP (alla 91 koder i bladet Tidsserieprodukter, var tionde rad fullt ut, alla koder som nämns i huvuddokumentet) och RVK (alla 118 kodrader, helgtabellen och textrutan på bladet 800-serien) mot B5 §5.5–5.6.

Inte kontrollerat, med skäl:
- TEST-48 och TEST-49 (källa TD, testdata) – ligger utanför uppdraget (TEST-01–44).
- FOT (Föreskrifterna och tidsserieprodukter 2013), som UTL-N61 anger som andra källa – inte läst; fältnumren i UTL-N61 är i stället kontrollerade mot TSP-bladen Tidsserieprodukter och OT och mot U §3.7.3 s. 63–64.
- UX-exemplen 3a, 3b, 3d, 6a–6c och UA-exemplen utöver E31-2, E31-4, S03-1 och Bilaga 6 – ingen rad i urvalet hänvisar dit.
- TEST-44 är ett negativt påstående ("inte testat alls"). Det är prövat genom sökning i TGT kap. 5–6 på varje uppräknad term, inte genom löpande läsning av alla testfall.
- Handboken: bara de avsnitt raderna hänvisar till (kap. 1, 2, 4, 7, 8, 9, 10, 11 i berörda delar), inte hela boken.

Inget fel hittades i frist, kod eller fältnummer i de 112 raderna. Felen nedan gäller tvingande ordalag där källan är valfri eller villkorad, ett påstående som den angivna källan motsäger, och citat som inte är ordagranna.

## B. FEL – viktigast först

### B1. MV-N51: källan motsäger påståendet om transaktions-id
- **Specifikationen:** "Rättelsen har inte samma transaktions-id som den transaktion den ersätter (1g: rättelsen bär `MD…134`, den ersatta `MD…135`)", källa "UX 1g, 1l (s. 17–19, 27–29)".
- **Källan:** UX 1g s. 17–19 stämmer (NULL-transaktionen `IDE+24+MD200205832135'`, rättelsen `IDE+24+MD200205832134'`). UX 1l s. 27–29: NULL-transaktionen för november, båda rättelsemeddelandena och första meddelandet bär alla `IDE+24+MD200205832134'`. UX 1j s. 23–24: original och rättelse bär båda `IDE+24+MD200205832134'`. UX 1k s. 25–26: `…136` respektive `…138`. Regeln står i U §3.6.14 s. 46: "Transaktionsnr i omsändningsmeddelandet ska vara nytt, detta eftersom kvittenserna unikt måste kunna knytas till rätt avsänd transaktion."
- **Rättad text:** "Exemplen är inte konsekventa: 1g och 1k har nytt transaktions-id i rättelsen, 1j och 1l samma id som originalet. Enligt U §3.6.14 s. 46 ska transaktionsnumret vara nytt. Ersättning ska avgöras på serie + period + registreringstid, aldrig på transaktions-id; ett återanvänt transaktions-id i en rättelse med senare registreringstid får inte avvisas som dubblett." Källa: UX 1g, 1j, 1k, 1l (s. 17–19, 23–29); U §3.6.14 s. 46.

### B2. EL-H33: valfri åtgärd skriven som tvingande
- **Specifikationen:** "Hävning där aktivt sökt produktionsanläggning finns | EL sänder dessutom Z09D-slut med egen referens."
- **Källan (H §1.4.4 s. 45):** "Om leveransen till produktionsanläggningen däremot är aktivt sökt är det upp till elhandelsföretaget att själva avsluta även denna leverans om de inte vill/kan ha den kvar, t ex beroende på skrivningar i avtalsvillkor. Ett sådant avslut görs dock inte via hävning, utan genom att elhandelsföretaget skickar ett avslut av sitt produktionsavtal till elnätsföretaget."
- **Rättad text:** "Hävningen (Z08H) omfattar bara konsumtionsanläggningen. Vill elhandelsföretaget även avsluta en aktivt sökt produktionsleverans sänds Z09D med slutdatum och egen ärendereferens; annars ligger produktionsleveransen kvar. Mottagningspliktig produktion avslutas av nätföretaget." Exemplet med Z09D står H §4.1 s. 72, inte s. 71.

### B3. MV-U44: villkoret för referens till PRODAT saknas
- **Specifikationen:** "Kärnkrav på mottagaren: … `RFF+TN` per transaktion mot rätt PRODAT-ärende".
- **Källan (U §3.6.13 s. 42):** "I samtliga transaktioner där föregående eller senaste mätarställningen är avläst till följd av PRODAT Z06F skickas – för icke dygnsavräknade anläggningar – en referens till PRODAT-transaktionen." och "Om högupplösta mätvärden skickas både före och efter ändringen skickas ingen referens till PRODAT-transaktionen." U §3.6.12 s. 41: "ska ingen anvisningskontroll eller funktionskontroll göras av fältet".
- **Rättad text:** "`RFF+TN` mot PRODAT-ärendet väntas bara för icke dygnsavräknade anläggningar och bara i transaktioner där en mätarställning är avläst till följd av Z06F; ingen referens när högupplösta värden sänds både före och efter ändringen. Saknad eller avvikande referens får inte ge avvisning."

### B4. ID-U4: "exakt tre gånger" gäller inte APERAK
- **Specifikationen:** villkor "NAD i UTILTS/APERAK", utfall "NAD ska förekomma exakt tre gånger i huvudet (MS, MR, roll)".
- **Källan:** U §3.9 NAD s. 76 (UTILTS): "Segmentet skall förekomma tre gånger, en gång vardera för avsändare, mottagare och underordnad roll." U §5.5 NAD s. 116 (APERAK): "Underordnad roll anges om fältet finns i mottaget UTILTS-meddelande." UA Bil. 6 ex. 4 s. 37 visar ett APERAK med bara `NAD+MS` och `NAD+MR`.
- **Rättad text:** "I UTILTS ska NAD förekomma tre gånger i huvudet (MS, MR, roll). I APERAK förekommer MS och MR alltid; rollsegmentet bara om rollen fanns i det mottagna UTILTS-meddelandet."

### B5. TEST-22: "ska" där källan säger "viktigt"
- **Specifikationen:** "Parterna ska komma överens om testflagga används eller inte".
- **Källan (AGT-P §2.7 s. 7; AGT-U §2.7 s. 7, samma lydelse):** "När aktörer sänder testmeddelanden mellan sig (Bilaterala tester), är det viktigt att komma överens om testflagga ska användas eller inte."
- **Rättad text:** "Vid bilateralt test är det enligt källan viktigt att parterna kommer överens om testflagga ska användas eller inte" och typ R i stället för TEST.

### B6. TEST-31: "om möjligt" har fallit bort
- **Specifikationen:** "med **samtliga dataelement ifyllda och maximal fältlängd** där längden är variabel … Dessutom Z04 med flera räkneverk".
- **Källan (AGT-P Bilaga 1 s. 22):** "För de dataelement som kan ha variabel fältlängd ska om möjligt maximal längd användas." och "Nätägaren ska, om möjligt, sända ett meddelande med flera räkneverk."
- **Rättad text:** lägg till "om möjligt" på båda ställena.

### B7. EL-H23: ärendereferens "P" gäller ett särfall
- **Specifikationen:** "Z06F om från-/tillkoppling har giltighetsdatum = leveransstart. Första mätvärdesrapporten bär ärendereferens "P"."
- **Källan (H §2.2.2 s. 53; samma i §4.3.5 s. 106):** "Om även tillkoppling sker före det framtida leverantörsbytet ska inga mätvärden avseende frånkoppling/tillkoppling skickas till det tillträdande elhandelsföretaget, utan det första som skickas är ordinarie mätvärdesrapportering, dock med ärendereferens P, då det finns flera PRODAT-ärenden knutna till leveransstartsdatumet."
- **Rättad text:** "Har både från- och tillkoppling skett före leveransstart bär den första ordinarie mätvärdesrapporten ärendereferens P (flera PRODAT-ärenden på startdatumet)."

### B8. MV-U42: typ T där källan ger en rekommendation
- **Specifikationen:** typ T; "Interpolering: använda mätarställningar inom perioden rapporteras".
- **Källan (U §3.6.15 s. 46):** "Grundrekommendationen är att rapportera de mätarställningar som används vid en interpolering, och som tidsmässigt ligger innanför den leveransperiod som skickas. När leveransperioden skickas får inte någon mätarställning ligga utanför denna leveransperiod."
- **Rättad text:** typ T/R; "Rekommendation: mätarställningar som använts vid interpolering och ligger inom leveransperioden rapporteras. Regel: ingen mätarställning får ligga utanför leveransperioden."

### B9. Citat som inte är ordagranna
| ID | Specifikationens citat | Källans lydelse |
|---|---|---|
| TEST-41 | "negativa APERAK och negativa UTILTS testas inte fullt ut" | TGT §2.10 s. 18: "Detta innebär att negativa APERAK och negativa UTILTS inte testas fullt ut." |
| UTL-N41 | "ordningen spelar ingen roll" (UA rev 14) | UA ändringslogg 2009-12-01, Revision 14, s. 3: "Bytt plats på NAD+MR och NAD+MS i ett av exemplen för att visa att ordningen inte spelar någon roll." |
| UTL-N56 | "Ska fyllas i när E66 kan knytas till ett PRODAT-ärende" (1b) | UX 1b s. 8: "Ska fyllas i när E66-meddelandet kan knytas till ett PRODAT-ärende" |

### B10. ACK-T32: "Samma i TGT" och källspannet
- **Specifikationen:** "Aktören är skyldig att anmäla det till Ediel kundtjänst via e-post (ediel@svk.se). Samma i TGT §2.14 s. 20", källa "AGT-P 3.2.1–3.2.6 s. 15–17; 3.3 s. 18–20".
- **Källan:** AGT-P 3.2.1 s. 15 (L1), 3.2.6 s. 17 (L7), 3.3.1 och 3.3.2 s. 18 (E3, E4), 3.3.6 s. 20 (E8): "OBS! Om APERAK-meddelandet inte kommer fram till testaktören är testaktören skyldig att anmäla det till Ediel kundtjänst via e-post." Texten står inte i 3.2.2–3.2.5 eller 3.3.3–3.3.5 (där aktören tar emot). E-postadressen står i AGT-P §1.4 s. 5. TGT §2.14 s. 20: "Om testaktören inte erhållit aktuellt APERAK-meddelande enligt testbeskrivningen ska testaktören kontakta Ediel kundtjänst och meddela att APERAK uteblivit."
- **Rättad text:** källa "AGT-P 3.2.1 s. 15, 3.2.6 s. 17, 3.3.1–3.3.2 s. 18, 3.3.6 s. 20; adress §1.4 s. 5"; "TGT §2.14 s. 20: testaktören ska kontakta Ediel kundtjänst (ingen form angiven)".

### B11. MV-N50: 1k passar inte beskrivningen
- **Specifikationen:** "Först `QTY+220:NULL` / `QTY+136:NULL` + `STS+8+46`; senare ny transaktion …", källa "UX 1g, 1j, 1k, 1l".
- **Källan (UX 1k s. 25–26):** första meddelandet har interpolerad mätarställning `QTY+220:2433` med `CAV+E28::260'` och energi `QTY+136:1199` med `STS+8+56'`; andra meddelandet avläst värde utan kvalitetskod. Inget NULL förekommer i 1k.
- **Rättad text:** lägg till "1k: första rapporten är interpolerad (E28, kod 56) och ersätts senare av avläst värde utan kvalitetskod, med nyare registreringstid".

### B12. B5 §5.5: antal PT-rader
- **B5:** "PT-koderna (963 rader)". **Källan (TSP bladet "PC o PT"):** 959 rader med både PC och PT (rad 35–993). Påverkar inget krav.

## C. OSÄKERT / källan otydlig

| Nr | ID | Iakttagelse | Källa |
|---|---|---|---|
| C1 | UTL-U17, UTL-N60 mot MV-H02 | Handboken och anvisningen säger olika om tecken på summerade förbrukningsvärden. Specifikationen följer anvisningen (högre rang) men noterar inte skillnaden. | H kap. 7 s. 137: "för summerade värden så ska både förbrukningsvärden, produktionsvärden och värden för kraft till eller från angränsande nät rapporteras med positivt tecken … Det enda som ska rapporteras med negativt tecken är förbrukningsprofilen." U §3.6.3 s. 36: "Aggregerade förbrukningsvärden, inklusive andelstal och förluster rapporteras alltid med - (minustecken)." TSP ValueNo-SignConv: L639Q, L640Q, L915–L918 "-". UA E31-4, S03-1: negativa värden. |
| C2 | MV-N51, UTL-01 m.fl. | UX-exemplen återanvänder `BGM`-id `205436160319` i nästan alla meddelanden och samma `IDE`-id i skilda meddelanden. Exemplen kan därför inte köras ordagrant mot en dubblettkontroll; se B1. | UX 1b–2h |
| C3 | UTL-N49 | Raden säger "avrundas till kvartsgräns". Båda exemplen avrundar nedåt: 14.35 → 14.30 (1m s. 30) och avläsningarna 8.20 och 8.35 → brytpunkt 08.15 (2c s. 37). Riktningen står inte i raden och inte som regel i källan. | UX 1m, 2c |
| C4 | UTL-N49 | UX 1m andra meddelandet har `DTM+597:202511101430:203'` på nya mätarens startställning, fast bytet enligt texten skedde 14 november. Troligen skrivfel i källan. | UX 1m s. 31 |
| C5 | UTL-N68 | "Värdet ska vara en kod ur Svenska kraftnäts räkneverkskodlista" – U §3.6.8 s. 37 har förbehållet "Om inget annat överenskommits används räkneverkskod enligt Svenska kraftnäts kodlista (kod 901)" för kvartsmätta anläggningar. RVK rad 6 inskränker normaltidsregeln till schablonberäkningen: "I schablonberäkningen gäller koderna normaltid året om." Kodlistan har dessutom koderna 632 och 633 två gånger (rad 111–115; B5 §5.6 noterar det). | U §3.6.8 s. 37; RVK rad 6, 111–115 |
| C6 | ID-U4 | "ombud får INTE stå i NAD" – källan har ett undantag för utländska mottagare: "I andra hand rekommenderas att mottagaren anlitar ett ombud vilket erhåller ett Ediel-id som anges både i NAD och UNB-segmenten." | U §3.9 NAD s. 75–76 |
| C7 | ACK-N64, UTL-N67 | TGT U1.2.1 s. 83 anger fält `264` för saknad enhet; exemplen UX Bil. 4 ex. 4 s. 57 och UA Bil. 6 ex. 3 s. 35 anger `264a`. Samma fråga som B8 C1; ingen ny uppgift. | TGT s. 83; UX s. 57; UA s. 35 |
| C8 | EL-H02 | Handbokens uppräkning av original nämner "Z03L, Z03LK, Z04A, Z04D eller Z05LK" (inte Z05L). Att även Z05L cancelleras med samma referens följer av §4.1.11 s. 92 och exemplen s. 70. | H §4.1 s. 69 |
| C9 | EL-H16 | "Samordningsnummer: SE2, 12 siffror" – källan säger "kan formatkoden för personnummer (SE2) användas". | H §4.1.4 s. 77 |
| C10 | TEST-05 | Villkoret "utan separat registrering" är specifikationens tolkning; källan säger att aktören "utöver att ha en branschroll, kan bli systemleverantör". | TGT §2.18 s. 21 |

## D. Fel sid- eller avsnittshänvisning (saken stämmer)

| ID | Anges | Rätt |
|---|---|---|
| ID-U5 | U fält 311 s. 50, 52 | s. 50 (§3.7.1) och s. 53 (§3.7.2) |
| ID-U6 | U fält 509 s. 50, 53 | s. 51 (§3.7.1) och s. 54 (§3.7.2) |
| MV-U39 | U §3.6.14 s. 43 | s. 44 |
| MV-U40 | U §3.6.14 s. 45 | s. 43 (bara det rättade värdet), s. 45 (daglig rapportering), s. 46 (ändrad mätarställning vid månadsskifte) |
| ACK-U34 | U §5.2 s. 107 (Figur 28) | Figur 28 står s. 106 |
| UTL-U21 | U §3.9 QTY s. 95; CAV s. 99 | STS-regeln för mätarställning står §3.9 STS s. 97 |
| EL-H03 | H §4.1.7 s. 85 | s. 86 |
| EL-H20 | H §4.1.9 s. 90–91 | s. 91 |
| EL-H28 | H §4.2.3 s. 101 | undantaget §4.2.2 s. 100; exemplet med Z04D s. 102 |
| EL-H33 | H §4.1 s. 71 | exemplet med aktivt sökt produktion s. 72 |
| MV-H02 | H kap. 7 s. 137–138 | "normaltid" står s. 135 |
| UTL-N43 | UX 1c, 1d s. 9–10 | 1d står s. 10–11 |
| UTL-N68 | RVK rad 3–7 | normaltid rad 6–7; fiktivt räkneverk rad 12–13 och 78, 80; kod 901 rad 143 |
| ACK-T32 | AGT-P 3.2.1–3.2.6; 3.3 | se B10 |

## E. Exempel och kodlistor

**UX 1b–2h mot UTL-N40–N49 och MV-N50–N53.** Alla exempel lästa; antalet energiobservationer räknat ur löpnumren.

| Exempel (sida) | Kontrollerat | Resultat |
|---|---|---|
| 1b (8) | `23-DDQ-E66-S`, `DTM+354:1:802`, `RFF+TN:890123`, `RFF+MG` en gång | stämmer (UTL-N40, N42, N56) |
| 1c (9), 1d (10–11) | två resp. tre register, en energiobservation; `RFF+MG`/`RFF+AES` i växlande ordning | stämmer (UTL-N41, N42, N43) |
| 1e (12–13), 1f (14–16) | `RFF+TN` = Z05-ärendet till tidigare, Z03-ärendet till ny leverantör; `RFF+TN:P` i 1f; DTM-ordning 324/597/354, 324/354/597, 354/324/597 | stämmer (UTL-N41, N56) |
| 1g (17–19) | två transaktioner (godkänd del + NULL-del), rättelse bara av NULL-delen, `DTM+597:202511130300`, E28 + kod 56 | stämmer (MV-N50); transaktions-id se B1 |
| 1h (20) | `E66-T`, `DTM+354:15:806`, 2880 värden (30 dygn) | stämmer (UTL-N40, N45) |
| 1i (21–22) | energi före mätarställningar; "ordningen har ingen betydelse så länge de inte blandas om vartannat"; `RFF+TN` = Z10-ärendet | stämmer (UTL-N41, N56) |
| 1j (23–24) | NULL + `STS+8+46`, sedan avläst värde utan kvalitetskod, registreringstid 14 nov | stämmer (MV-N50); samma IDE-id i båda, se B1 |
| 1k (25–26) | interpolerat (E28, 56), sedan avläst | se B11 |
| 1l (27–29) | NULL-ställning vid båda månadsskiftena; två rättelsemeddelanden | stämmer (MV-N50); se B1 |
| 1m (30–31) | `E66-T`; 14.35 → 14.30; 1306 + 1574 värden | stämmer (UTL-N40, N45, N49); se C4 |
| 1n (32–33) | "E66-SCH" och "E66-TIM"; 1632 värden, noll för de 58 första kvartarna | stämmer (UTL-N40, N45) |
| 2a (34), 2g (45) | `23-DDQ-E66-T` resp. `23-DGI-E66-T`, 96 värden | stämmer (UTL-N40) |
| 2c (37–38) | två transaktioner 00.00–08.15 och 08.15–00.00, 33 + 63 värden, `STS+8+21` på en observation | stämmer (UTL-N46, N49, MV-N52) |
| 2d (39–40) | samma anläggnings-id, `CAV+E18` resp. `CAV+E17`; "Detta är inte normalfallet" | stämmer (MV-N53) |
| 2e (41–42) | `STS+8+21` på första kvarten efter bytet | stämmer (MV-N52) |
| 2f (43–44) | `LIN+++8716867000047:::9`, `MEA+AAZ++K3` | stämmer (UTL-N54) |
| 2h (46–47) | 672 värden 1–7 dec; bytesdygnet en transaktion med bara nya mätarens id | stämmer (UTL-N45, N47) |
| 4a (51) | `23-DDQ-S02-S`, `BGM+S02:SVK:260`, `MKS+23+E04`, `DTM+368`, `STS+7++Z01:SVK:260`, `QTY+135`, 12 observationer, `STS+8+56`, ombud 66666 i UNB | stämmer (UTL-N57, N56) |

UA: E31-2 (s. 7–8), E31-4 (s. 9–10), S03-1 (s. 23–24), Bilaga 6 ex. 1–4 (s. 32–37) och ändringsloggen (s. 2–3) stämmer med UTL-N58, N59, N67, ACK-N64 och GOV-N69. UX Bilaga 4 ex. 3–4 (s. 56–57) stämmer med ACK-N64.

**TSP (Tidsserieprodukter 2026-09-28) mot B5 §5.5.**
- Bladet Tidsserieprodukter: 133 datarader, 91 koder. Varje kod finns i B5 §5.5 med rätt meddelandetyp (S01 42, E31 24, E66 11, S08 6, S03 5, S04 3).
- De 23 koder som rör elleverantör (UT304Q, UT305Q, L915, L916, M350, L917, L918, L919Q, L920Q, L633Q–L642Q, L651Q–L654Q): PC/PT/OT/LOD/BAP, meddelandetyp, upplösning, typ av anläggning, anledning, avräkningsmetod, skede, fältnummer, tecken, Till/Från SvK och anmärkning stämmer.
- Var tionde rad (10, 20, … 130; L120Q, L355, L518, L640Q, L915, M904Q, S342_2, S419, S428, S444, U1010Q, U917, UT308Q): stämmer med B5:s gruppering.
- Koder i huvuddokumentet (L633Q, L638Q, L639Q, L640Q, L641Q, L642Q, L651Q, L653Q, L654Q, L915, L916, L917, L918, L919Q, M350, UT304Q, UT305Q): alla finns i listan.
- Stödbladen: processtyper (12), PC (28), OT (181 koder; X28, Z02, Z05, Z06, X55), LOD, BAP, Borttagna (rubrikerna och L126, L336Q) stämmer. Avvikelse: antal PT-rader, se B12. B5 skriver L336Q med sex led (processtyp Z12 först), övriga produkter med fem.
- UTL-N60 (tecken) och UTL-N61 (fem nycklar, fältnummer 209, 260a–c, 262, 510, 524, 525; ingen PIA i E66 eller S02 enligt U §3.7.1 s. 51 och §3.7.2 s. 56) stämmer.

**RVK (räkneverkskoder v1.7) mot B5 §5.6.** Alla 118 kodrader (rad 25–143) jämförda: tider, dagar, månader, helglista och tarifftyp stämmer, även "Sep–Mar" för 412 och dubbletterna 632/633. Helgtabellen (lista 0–5, nationaldagen från 2005-01-01) och textrutan på bladet 800-serien stämmer. Koder i huvuddokumentet (101, 201/202, 402, 412, 800–802, 901) finns i listan.

## F. Kontrollerade krav-ID som stämde

Utan anmärkning: GOV-U9, GOV-H01, GOV-N69, ENV-U8, ACK-U35, ACK-N64, ACK-T24, ACK-T28, ACK-T29, ACK-T31, UTL-U14, UTL-U46, UTL-N40, UTL-N42, UTL-N45, UTL-N46, UTL-N47, UTL-N54, UTL-N57, UTL-N58, UTL-N59, UTL-N60, UTL-N61, UTL-N67, MV-U41, MV-N52, MV-N53, MV-H04, MV-H05, MV-H08, MV-H09, MV-H10, MV-H12, MV-H13, MV-H14, MV-H15, EL-H01, EL-H04, EL-H05, EL-H06, EL-H07, EL-H08, EL-H09, EL-H12, EL-H13, EL-H14, EL-H15, EL-H17, EL-H18, EL-H24, EL-H25, EL-H26, EL-H31, EL-H34, EL-H35, EL-H37, EL-H38, EL-H39, EL-H41, EL-H42, EL-H44, EL-H45, EL-T20, ES-H01, ES-H10, AI-H01, TEST-01, TEST-02, TEST-03, TEST-04, TEST-08, TEST-09, TEST-11, TEST-14, TEST-15, TEST-24, TEST-28, TEST-30, TEST-32, TEST-40, TEST-42, TEST-43, TEST-44.

Stämmer i sak, bara sidhänvisning eller citat att rätta (avsnitt B9, D): ID-U5, ID-U6, ACK-U34, UTL-U21, MV-U39, MV-U40, MV-H02, EL-H03, EL-H20, EL-H28, UTL-N41, UTL-N43, UTL-N56, TEST-41.

Stämmer i sak, med förbehåll i avsnitt C: EL-H02, EL-H16, UTL-N49, UTL-N68, TEST-05.

Med fel i avsnitt B: MV-N51, EL-H33, MV-U44, ID-U4, TEST-22, TEST-31, EL-H23, MV-U42, ACK-T32, MV-N50.
