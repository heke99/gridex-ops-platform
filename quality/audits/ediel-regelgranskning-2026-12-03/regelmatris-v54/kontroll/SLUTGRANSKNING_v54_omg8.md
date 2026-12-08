# Slutgranskning – regelmatris v54, omgång 8

Granskare: oberoende slutgranskare. Jag har inte gjort någon av ändringarna. Granskad commit: `2e050a2f` ("Ediel build matrix v54 round 8"). Datum: 2026-12-05. Den här filen är det enda som ändrats.

## 1. Utlåtande

**GODKÄND MED RÄTTELSER.** Rättelserna står i avsnitt 7.

- **Sakfel.** KÄLLA: 0 av 300 (0 %, 95 % KI 0–1,3 %). HÄRLEDD: 0 av 150 (0 %, 95 % KI 0–2,5 %). Båda klarar gränserna (2 % och 3 %), också vid konfidensintervallets övre gräns.
- **Citaten är det svaga ledet.** I 20 av 170 KÄLLA-rader med automatiskt utdrag handlar utdraget om ett annat fält eller ämne, eller så är det bara en sidfot. Det ger 11,8 % (KI 7,7–17,5 %). I ytterligare 25 rader (14,7 %) styrker utdraget fältets väg och namn men inte den status regeln anger. Regeltexten stämmer i alla dessa rader. Påståendet i JAMFORELSE_INSTRUKTION att citatet är "ordagrant citat" som belägger regeln håller alltså inte för utdragen.
- **Övriga nivåer.**
  - BESLUT: 5 av 30 är kopplade till fel beslut (16,7 %).
  - Rättade regler: 1 FEL och 6 MOTSÄGELSE av 30.
  - LUCKA: 13 av 50 har svaret i källan (26 %).
  - PROV: 4 av 34 kopplade prov pekar på fel regel, och 6 av 34 pekar på en INFO-rad.
- **JSON-filen är giltig.** Kodexemplet i JAMFORELSE_INSTRUKTION fungerar.

## 2. Metod

- **Underlag.**
  - Exporten `regler_v54.jsonl.gz` (53 264 poster) och `regler_v54_meta.json`.
  - `kontroll/RATTADE_REGLER_omg8.tsv` och `../beslut/BESLUTSTABELL_v54.tsv`.
  - Källtexterna: textextrakt av de uppladdade originalen med ett sidbrytningstecken per PDF-sida. Det gäller P 26.A r4, P 27.A r1, U 25.A-5, T 24.A r7, NEMHB 26B, EIFS 2025:1, AGG- och OBJ-exempelsamlingarna, AI 14.A.3, TGT/AGT, Uppgifter i PRODAT 26-A (xlsx), Tidsserieprodukter 2026-09-28 och Räkneverkskoder 1.7.
  - SFS-texterna (2026:1281, 2026:1522).
  - Allt lästes med `python3 -I`, utan skrivning i källorna.
- **Urval.** Seed 20261205. Proportionell stratifiering per flik med slumpad rest.
  - KÄLLA: 300 rader. Av dem är 170 byggrader med automatiskt utdrag (säkerhetsgrund "Maskinellt kontrollerad"), från 45 flikar och 34 meddelanden. 80 är fältkatalograder, också de med automatiskt utdrag ur xlsx-raden eller elementtabellen. Det ger 250 automatiska utdrag. 50 rader har citat ur läs- eller kontrollbesluten (34 flikar, 16 meddelanden).
  - HÄRLEDD: 150 rader (52 flikar, 38 meddelanden).
  - BESLUT, GRIDEX och INFO: 30 rader var. PROV: 50. LUCKA: 50. Okopplade PROV: 30 extra.
  - Rättade regler: 30 av 87 (seed 88).
- **Prövning per rad.**
  1. Regel och förväntat beteende lästes mot den citerade sidan.
  2. Jag avgjorde om regeln stämmer i sak (FEL eller OK).
  3. Jag avgjorde om citatet stöder regelns kärnpåstående: stöd, bara väg och namn, eller inget stöd.
  4. Där citatet inte räckte slogs regeln upp på sidan eller cellen. Det gällde till exempel status i §2.2, elementstatus i U §3.9, tabellen över produktkombinationer i P §2.6 s. 70–71, AGG s. 23–27 och SFS 2026:1522 13 kap. 11 §.
  5. HÄRLEDD: varje delpåstående prövades.
- **Kontroller av hela populationen.**
  - Status för PRODAT-fält i 26.A jämfördes maskinellt mot Uppgifter i PRODAT 26-A. Det gav 4 239 jämförbara rader, varav 57 avvek. Alla 57 förklaras av undertypsnoter i källan, till exempel "frivillig i Z06E" och "skickas ej i Z14N". Jag kontrollerade 12 av dem.
  - Alla 1 610 HÄRLEDD-rader i "Z06 el fältkombinationer" prövades mot tabellen över produktkombinationer (L917 med Z32 och L6xxQ med Z31 ska flaggas). Inga avvikelser hittades.
  - Länkningen av PROV, beslutens ID och mappningen av testfall prövades över alla rader.
- **Konfidensintervall.** Wilson, 95 %. Vid 0 fel anges också Clopper–Pearsons övre gräns.
- **Begränsning.** Status för 27.A har inte kontrollerats maskinellt mot P 27.A §2.2. Den lästes rad för rad mot elementtabellen och utdraget ur §2.2 där det fanns. Källor utanför underlaget har inte kunnat prövas: eSett, EU 2023/1162 och Sveriges rapportmall.

## 3. Stickprov och felandel per nivå

| Nivå | n | FEL (sakfel) | Felandel (95 % KI) | Övriga anmärkningar | Bedömning |
|---|---|---|---|---|---|
| KÄLLA totalt | 300 | 0 | 0 % (0–1,3; CP 1,2) | Citatet stöder inte: 23 av 300 (7,7 %, KI 5,2–11,2) | Under 2 %, godkänd |
| – automatiska utdrag i byggflikar | 170 | 0 | 0 % (0–2,2) | Inget stöd: 20 (11,8 %, KI 7,7–17,5). Bara väg och namn: 25 (14,7 %, KI 10,2–20,8) | |
| – fältkatalogen | 80 | 0 | 0 % | 1 NOT (FK-PF-Z13VH-321 skärper D till R) | |
| – citat ur besluten | 50 | 0 | 0 % | 3 citat avser fel fält eller rad | |
| HÄRLEDD | 150 | 0 | 0 % (0–2,5; CP 2,4) | Citaten har samma svaghet som KÄLLA | Under 3 %, godkänd |
| BESLUT | 30 | 5 kopplade till fel beslut | 16,7 % (7,3–33,6) | Regeltexten är källtext ur EIFS, inte beslutets innehåll | Rättelse |
| GRIDEX | 30 | 0 | 0 % (0–11,4) | Alla rader är Gridex design-, test- eller systemkrav | OK |
| INFO | 30 | 3 felklassade | 10 % (3,5–25,6) | Raderna är byggbara regler, men regeln finns på annan rad med KÄLLA eller HÄRLEDD | NOT |
| PROV | 50 (34 kopplade, 16 okopplade) | 4 kopplade till fel regel | 11,8 % av kopplade (4,7–26,6) | 6 av 34 pekar på en INFO-rad (17,6 %). 1 OSÄKER förväntat utfall | Rättelse |
| LUCKA | 50 | – | 13 har svaret i källan: 26 % (15,9–39,6) | De flesta gäller r3-element som finns oförändrade i r5 | Rättelse |
| Rättade regler | 30 av 87 | 1 FEL | 3,3 % (0,6–16,7) | 6 MOTSÄGELSE: 23,3 % (11,8–40,9) | Rättelse |
| Okopplade PROV | 30 | – | – | 2 saknar orakel (förväntat är detsamma som indata), 1 har trasigt förväntat utfall | NOT |

## 4. Fynd

| ID | Klass | Post(er) | Fynd och belägg |
|---|---|---|---|
| S8-01 | FEL | MC-05 (rättad, HÄRLEDD, roll "DDQ och DGI") | Ny lydelse: "Fält 311 … för PRODAT i elmarknaden 23-DGI-PRODAT." Källan (P 26.A §2.2 s. 17, Uppgifter i PRODAT R2) säger "23-DDQ-PRODAT eller 23-DGI-PRODAT för PRODAT i elmarknaden". Citatet är avkortat så att DDQ-alternativet försvinner. Om regeln följs blir alla DDQ-flöden fel. |
| S8-02 | OSÄKER | BD-04 (rättad, roll DGI) | "Sätt 23-DGI-PRODAT … för PRODAT" har förlorat sin avgränsning till DGI i regeltexten. Bara fältet `roll` bär den nu. Avgränsningen bör skrivas in i regeltexten. |
| S8-03 | MOTSÄGELSE | AB-D03-AI, AB-D09-AI, P-21, ES-26, TF-23, R-ALLM-X-011, R-ALLM-X-018 | Rättelsen lägger till "Designval (ej i källan)", men raden står kvar som HÄRLEDD, vars definition är "entydig sammanläsning av källor". Designdelen bör delas av till GRIDEX. |
| S8-04 | MOTSÄGELSE | Z04L-SWEDISH-24H-2027-01-01, Z03-SWITCH-2027-24H | Ny lydelse: innehållet "finns inte i underlaget och prövas separat". Raderna står ändå kvar som HÄRLEDD. De bör vara LUCKA. |
| S8-05 | SAKNAS (citatstöd) | 20 av 170 i stickprovet, till exempel Z06E-F-219, P26-E2SE6A-Z05LK-316-SG8-N, P26-E2SE6A-Z03-Z25-el-227-SG8-N, Z09G-F-312, P26-E2SE6A-Z13VH-213 (P27), P27-E2SE7A-Z15S-258-SG8-N, P27-E2SE7A-Z15S-321-SG8-N, R-UTILTS-X-082, PF-Z18V-326, PF-Z04LK-210 | Det automatiska utdraget handlar om ett annat fält eller ämne, eller är bara en sidfot ("111 260827_TGT-…") eller en rubrikrad. Exempel: Z06E-F-219 citerar s. 60 om fält 223, men fält 219 står på s. 61. Ett annat exempel citerar för kund-id (227) ett exempel på NAD+IT. Regeltexten stämmer i alla 20 rader. |
| S8-06 | NOT | Populationen | Utdraget belägger fältets väg och namn ("CCI++Z17' SG14/CAV – Kundstatus …", "SG17/NAD – Elanvändare (D) …") men inte den status som regeln anger, till exempel UTELÄMNA eller R. Statusen kommer från §2.2-sidan, som står i `kalla_sida` men inte citeras. Av 19 167 automatiska citat för fältregler saknar 9 016 (47 %) regelns fältnummer. |
| S8-07 | FEL (nivå och koppling) | EIFS-D-11-12-003, EIFS-D-09-03-002, EIFS-D-09-05-003, H-7.5.1-05 (Ei2), EIFS-D-12-08-008 (D14) | BESLUT är kopplat till Ei2 (kalenderdagar och helgflytt) eller D14 (uppföljning av utebliven kvittens). Raderna är ordagrann EIFS-text utan frist, till exempel "Anvisad elleverantörs identitet (Ediel-id)." och andelstal. I populationen har cirka 107 av 215 Ei2-rader ingen tidsuppgift. Dessutom finns 16 EIFS-rader med D14. De bör vara KÄLLA (EIFS) eller kopplas till rätt beslut. |
| S8-08 | NOT | 73 BESLUT-rader | Säkerhetsgrunden har sammansatta ID, till exempel "Svk13, E2", "Ei2, Q-D-03" och "Svk18, Ei2, D14". De går att slå upp per del, men "Q-D-03" finns bara som gammalt ID i tabellen. Instruktionen säger att det står "ID" i grunden. |
| S8-09 | FEL (koppling) | V24-Z09D-SLUT-FORMAT-204 → Z09D-R-XOR (INFO, F210); V18-Z04L-LIN2-217-EGET-SAKNAS → R-Z04D-X-009 (Z04D TGT 1.4.3); V28-Z01LK-103 → Z02L-F-313 (provet gäller UNT); V27-Z09E-BYGG-ORD-003 → V25-Z09FG-K10 | Provet pekar på en regel för ett annat fält, en annan variant eller ett annat ämne. |
| S8-10 | MOTSÄGELSE | 568 PROV kopplade till INFO, till exempel V30-Z14VH-038 → INFO och V29-Z13S-064 → SENERGI-K-27-ENERGI-S19 (INFO) | Instruktionen säger dels att ett fel rapporteras med säkerheten hos den regel provet pekar på, dels att INFO aldrig jämförs. Ett prov som pekar på en INFO-rad kan alltså aldrig ge utfall. Ytterligare 190 prov pekar på LUCKA och 47 på GRIDEX. |
| S8-11 | OSÄKER | V30-Z13V-062 | Förväntat utfall är att födelsedatum inte kan användas som kund-id i Z13. P 26.A s. 81–82 tillåter 1131=1 (födelsedatum) med prioritetsordning, och EIFS s. 30 skriver "exempelvis personnummer …". Ingen kopplad regel säger att födelsedatum är förbjudet. |
| S8-12 | FEL (export) | IND-2, R-E66-X-002, V48-SE-T-LARGE (okopplade). Populationen: 27 PROV där förväntat är detsamma som indata, och 145 PROV där värdet i radens kolumn Förväntat saknas i `testfall` | `testfall` har mappats från fel kolumn. IND-2 bör ha "Källstyrt förväntat utfall", och R-E66-X-002 bör ha "Sänd negativ APERAK i rätt antal". V48-SE-T-LARGE saknar summan 6,000/6,001 MW i indata, så "6,000 överstiger inte gränsen" går inte att förstå. |
| S8-13 | SAKNAS (svaret finns) | LUCKA: UTILTS-V35-SEG-r3-SG5/LIN-C212, UTILTS-V36-SEG-r3-SG5/PIA-C212[4], UTILTS-SEG-r3-SG5/SG8/SG11/QTY-C186, UTILTS-V34-SEG-r3-SG5/SG7/CCI-C502, UTILTS-V34-SEG-r3-MKS-C332/3055, U-DE-074-19, R-E30-523-001, PF-Z04D-311, P27-PF-Z05L-311, Z04C-F-324, Z15C-F-261, P26-R4-E2SE6A-Z04D-F254-REG2PLUS, ES-33 | Svaret står i källan, till exempel i U 25.A-5 s. 74, 80, 81, 88 och 95, i Uppgifter i PRODAT R2, R85 och R100 och i P s. 36. L-V54-01 ("ingen prövbar hänvisning i gällande revision") och L-V54-12 sätts på r3-element som finns oförändrade i r5. |
| S8-14 | NOT | V36-S02-KOMB-009, V33-AC-F531-E61, Z13S-F-506 | INFO-rader som är byggbara regler. Regeln finns också som KÄLLA eller HÄRLEDD på andra rader: 10 KÄLLA-rader om tolv månader, 3 KÄLLA-rader om 8716867000030 och 9 HÄRLEDD-rader om E61. Ingen täckning går därför förlorad. |
| S8-15 | NOT | FK-PF-Z13VH-321 | "R/D/O i undertypen" är R, men källan anger D. Skärpningen för historikbegäran är rimlig men härledd. Raden bör vara HÄRLEDD, eller så bör grunden säga det. |
| S8-16 | OSÄKER | V48-SE-R-QUARTER (KÄLLA) | "Beräkna avdraget från den uppmätta inmatningen" kan läsas som att man drar av från inmatningen. SFS 2026:1522 13 kap. 11 § säger att inmatningen dras av från uttaget under samma kvart. |
| S8-17 | NOT | P26-R4-E2SE6A-Z10M-F224-FÖRSTA (utanför stickprovet) | ID:t anger F224, men citatet gäller fält 225 (Gammalt mätarnummer). |

Kontrollerat och utan anmärkning:

- Alla 1 610 HÄRLEDD-rader för Z06-kombinationer är konsekventa mot tabellen i P s. 70–71, och L403 är ogiltig enligt s. 10.
- De rättade U915-, L916- och U916-profilerna stämmer mot AGG s. 23–27 och TSP rad 48–51 och 115–118.
- E16, E24, E29, Svk3, Svk4 och Svk8 stämmer ordagrant mot beslutstabellen.
- S07 hör till skede E03 (U s. 74). CONTRL ska sändas inom 3 och senast 30 minuter (T s. 12). 0031 utelämnas i CONTRL (T s. 25).

## 5. JSON och JAMFORELSE_INSTRUKTION

| Kontroll | Utfall |
|---|---|
| Antal poster och fördelning per nivå mot metadata | 53 264. KÄLLA 31 946, HÄRLEDD 6 942, BESLUT 1 274, GRIDEX 420, PROV 5 043, INFO 5 429, LUCKA 2 210. Allt stämmer. |
| Unika ID och fält enligt `meta['falt']` | 53 264 unika ID. Fälten stämmer. |
| KÄLLA och HÄRLEDD utan citat eller sida | 0 |
| PROV utan `provar_regel`, och `provar_regel` som inte finns | 0 och 0 (1 655 okopplade) |
| L-Svk9 | 251 rader, som instruktionen anger |
| Kodexemplet i avsnitt 4.1, kört i katalogen `regelmatris-v54` | Körs utan fel. `assert` går igenom. `sel` = 154 och `kalla` = 139. |
| Kodsökvägar i avsnitt 5 | 56 av 56 finns i repot. De två AUD-relativa filerna (`LUCKLISTA.md` och `bygghandbok/BESLUT.md`) finns i AUD. `git grep E2SE7A -- lib/ediel` ger 0 träffar, som instruktionen anger. |
| Avsnitt 2 och 3: citatet sägs vara ett "ordagrant citat" som belägger regeln | Påståendet håller inte för de automatiska utdragen (S8-05, S8-06). |
| Avsnitt 3: ett PROV-fel rapporteras med säkerheten hos regeln i `provar_regel` | Det motsäger regeln att INFO aldrig jämförs, eftersom 568 prov pekar på en INFO-rad (S8-10). |

## 6. Felmönster

1. **Automatiska utdrag belägger fältets väg, inte regeln.** Utdraget väljs efter nyckeltermer och träffar därför elementtabellen eller segmentrubriken, men inte §2.2-raden som bär statusen. När termen förekommer på flera ställen träffar det ibland ett grannfält. Det gäller till exempel 219 och 223, 225 och 224, och 327 och 321 ("Uppgifter om olika register …").
2. **Säkerhetsnivån följer inte rättelsens innehåll.** Rättelser som skriver "Designval" eller "finns inte i underlaget" behåller ändå HÄRLEDD.
3. **BESLUT som etikett på källtext.** EIFS-paragrafer har kopplats i klump till Ei2 eller D14.
4. **Kopplingen av PROV går på meddelande och ordöverlapp, inte på fält och variant.** Prov pekar därför på INFO-rader och på generella rader för Z13 och Z14, och ibland på fel variant.
5. **LUCKA sätts av revisionsetiketten och inte av innehållet.** Element för r3 och 26.A finns ordagrant i r5 och xlsx men räknas som obelagda.
6. **Mappningen av testfall.** Kolumnen Förväntat väljs fel i en del flikar, till exempel "TGT Z03L LK provgränser", "Marknadens fristprov" och "Ombud provurval".

Inget av mönstren gav sakfel i regeltexten för KÄLLA eller HÄRLEDD i stickprovet.

## 7. Rättelser som krävs för godkännande

1. **MC-05:** återställ "23-DDQ-PRODAT eller 23-DGI-PRODAT" med fullständigt citat. **BD-04:** skriv in avgränsningen till DGI i regeltexten (S8-01, S8-02).
2. Sätt GRIDEX eller dela raden för de 7 raderna med "Designval". Sätt LUCKA för de 2 raderna vars innehåll "inte finns i underlaget" (S8-03, S8-04).
3. Märk automatiska utdrag i exporten, till exempel `citat_typ` = `utdrag` eller `beslut`. Lägg till §2.2-raden som citat för status, eller skriv i JAMFORELSE_INSTRUKTION att utdraget bara belägger fältets väg. Rätta de citat som avser fel fält, till exempel Z06E-F-219 (s. 61) och P26-R4-E2SE6A-Z10M-F224-FÖRSTA (S8-05, S8-06, S8-17).
4. Ändra de cirka 120 EIFS-raderna med Ei2 eller D14 utan frist till KÄLLA (EIFS), eller koppla dem till rätt beslut. Skriv ut sammansatta beslut-ID så att varje del finns i tabellen (S8-07, S8-08).
5. Gör om PROV som pekar på INFO-rader (568) till `okopplad`, eller koppla dem till en byggbar regel. Rätta de 4 felkopplade proven. Pröva det förväntade utfallet i V30-Z13V-062 (S8-09 till S8-11).
6. Mappa om `testfall` från rätt förväntat-kolumn för de cirka 145 till 172 PROV-raderna (S8-12).
7. Pröva LUCKA-rader för r3-element och 26.A-fält mot r5 och xlsx, och höj dem till KÄLLA där elementet finns (S8-13).

## 8. Okopplade PROV (1 655): är de ett problem för bygget?

**De hindrar inte bygget.** Av raderna är 1 438 lokala prov av fält och bygge samt gränsfall. De största grupperna är Z01/Z02 (224), ALLM (219), Z03L (151) och Z09FG (131). Proven saknar regelankare, men instruktionen säger redan att ett okopplat prov aldrig ensamt är grund för FEL.

Två förbehåll gäller:

- I stickprovet har 16 av 30 okopplade prov inget utfall angivet (`a204`, `erc` och `fel` är null) utöver en kravmening. De kan inte köras som påståenden utan tolkning.
- Några har trasigt eller felmappat förväntat utfall (S8-12).

Behandla dem som Gridex regressionsprov, i nivå med GRIDEX, inte som provning av Ediel-regler.
