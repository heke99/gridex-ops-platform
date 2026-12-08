# Oberoende granskning av regelmatris v54, omgång 2

Datum: 2026-12-05. Granskaren har inte gjort ändringarna. Underlag: `Ediel_regelmatris_Gridex_OPS_v54.xlsx` (479 flikar), `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx` (545 flikar), `flyttlista_v54.tsv`, `KONTROLL_v54.md`, `kontroll/GRANSKNING_v54.md`, `bygghandbok/`, `Cheat_sheet_Ediel_Gridex_OPS_v54.md` och `../regelmatris-v53/Ediel_regelmatris_Gridex_OPS_v53.xlsx`.

Roller: Gridex är DDQ och DGI. Leverantören tar emot E66, E31, S02, S03 och S05, skickar och tar emot S07, och har E73/E74. S01, S04, S06, S08, stödtjänster, nätägarens egna utskick och gas ligger utanför.

Radnummer är Excel-rader i den flik som anges. "Krav" avser byggfliken **Krav från kodflikar** i v54.

## Omfång och metod

| Del | Stickprov |
|---|---|
| 1. De 26 fynden | Alla 26 kontrollerades mot cellerna i v54, arkivet, handboken och lathunden. Hyperlänkarna på Start här (rad 29–59) lästes med openpyxl. |
| 2. Arkiverade rader | Alla 733 rader i Arkiv: Borttagna rader grupperades per flik och skäl. 220 rader som nämner E30/E31/E66/E73/E74/S02/S03/S05/S07/DDQ/DGI sakgranskades. Utöver dem lästes 48 slumpvis valda rader i sin helhet och 16 av de 192 E74-raderna. Sammanlagt lästes mer än 100 rader. |
| 2. Nya arkivflikar | Alla 100 flikar från ARK-1 skannades kolumn för kolumn efter regeltext ("ska", "får inte", "måste", "krävs", "avvisas") som inte finns i v54. Träffarna lästes i 42 flikar, bland andra PRODAT 217 fältfacit, AI BI filprov, CONTRL sändgränser, UTILTS kvittensprov, PRODAT beslutsprov, DGI 21 dagar i katalogen, E lokal kontextbedömning, Z09D/Z09FG/Z09B lokala byggprov, alla "kod och byggbeslut", alla "intern kvalificering" och Bygg- och acceptansvillkor v15. Varje regel som hittades söktes sedan i v54. |
| 3. Krav från kodflikar | Alla 1 501 rader analyserades maskinellt med avseende på källflik, etiketter, dubbletter och kodmarkörer. 57 rader lästes i sin helhet. 12 slumpvis valda rader jämfördes cell för cell med v53, och samtliga stämde. |
| 4. Kolumner | Alla 85 återställda kolumner granskades. Bland de 270 kolumner som fortfarande är borttagna lästes alla 71 "Bevisgräns"- och "Bedömning"-kolumner. Dessutom lästes 29 andra borttagna kolumner, bland dem Lokalt utfall, Bevisnivå, Byggutfall, Tidigare ID och Gridex OPS. Alla 506 "v52:"-noter i borttagna Bedömning-kolumner söktes mot v54. |
| 5. Byggflikar | Alla 474 dataflikar skannades efter kodmarkörer, versionshistorik och stödtjänster. Rubrikraden skannades i alla flikar. 58 flikar lästes manuellt i början och mitten. |

## Sammanfattning

| Klass | Antal |
|---|---|
| FEL | 3 |
| SAKNAS I V54 | 0 |
| BÖR ARKIVERAS | 6 |
| NOT | 9 |

22 av de 26 fynden från omgång 1 är åtgärdade. Fyra är delvis åtgärdade: ARK-1, ARK-2, ARK-4 och ARK-6.

Det viktigaste fyndet gäller den nya fliken Krav från kodflikar. Den har fått tillbaka en hel del kodobservationer: 254 "Följd:"-texter, minst 186 kodlänkar och omkring 240 rader med masterplanens kontrakt. I 613 rader saknas samtidigt utfallet, eftersom bara regelns rubrik kopierades. Ingen byggregel saknas i v54, varken bland de arkiverade raderna eller bland de 100 nya arkivflikarna. ARK-4 är inte konsekvent genomförd. Omkring 420 rader för S01, S04, S06 och S08 ligger kvar i fältflikarna.

---

## Status för fynden i GRANSKNING_v54

| Fynd | Status | Kontroll |
|---|---|---|
| FEL-1 | Åtgärdat | Start här B2: "version 54". |
| FEL-2 | Åtgärdat | Start här rad 30–55: 26 ingångar med länk i B och D. Alla 52 länkar pekar på flikar som finns i v54. Se NOT-8 om S05. |
| FEL-3 | Åtgärdat | `bygghandbok/README.md` rad 62: "Följ byggordningen i v54 (flik Byggordning)". |
| FEL-4 | Åtgärdat | Arkivregister, till exempel Källor till UTILTS avräkning och Avräkning i provkällor, anger nu S01/S06 och att S05-innehållet finns i v54. |
| FEL-5 | Åtgärdat | Frister Z01 och Z02 rad 12–13, kolumn E, anger H 26B §10.2.1 s. 192 och Beslut Ei2. |
| FEL-6 | Åtgärdat | Kolumn G "Bedömning" finns i alla fem Kvittensregler-flikar, till exempel Kvittensregler UTILTS objekt rad 28 "KÄLLBELAGT VILLKOR". |
| SAKNAS-1 | Åtgärdat | UTILTS U3 U5 fältceller kolumn E–F är återställda. 152 rader för S01/S04/S06/S08 är arkiverade. 7 rader för S01/S04/S06/S08 ligger kvar (se ARK-3). |
| SAKNAS-2 | Åtgärdat | E74 typ- och produktvillkor kolumn H "Resultat" är återställd. Fliken har 390 datarader, alla med S03 eller E31. |
| SAKNAS-3 | Åtgärdat | Kolumn C och E i Kvittensskillnader för prognos och Kvittensskillnader aggregat är återställda. |
| SAKNAS-4 | Åtgärdat | Frister Z01 och Z02 rad 8–13, kolumn E, anger fristerna i klartext. |
| SAKNAS-5 | Åtgärdat | "Bevisgräns" är återställd, till exempel i Kvittensfält avslut rad 18 och Kvittensregler UTILTS objekt rad 28. |
| ARK-1 | Delvis | 100 flikar är arkiverade. Lokala fält- och byggprov ligger dock kvar med kodutfall (ARK-4 nedan), och Krav från kodflikar bär kodtext (ARK-1 och ARK-2 nedan). |
| ARK-2 | Delvis | Start här är rensad. Masterplanstatus finns kvar i Krav (ARK-2 nedan). |
| ARK-3 | Åtgärdat | Kanaler och ECP: 27 rader för stödtjänster och en rad för mFRR är arkiverade. |
| ARK-4 | Delvis | 651 rader är arkiverade, men omkring 420 rader för S01/S04/S06/S08 ligger kvar (ARK-3 nedan). |
| ARK-5 | Åtgärdat | Svenska processer för aggregat (v53 rad 7 och 35) och Byggregler för UTILTS objekt (v53 rad 7) är arkiverade. |
| ARK-6 | Delvis | Körd katalog är borttagen. Kolumn D i Frister Z01 och Z02 innehåller fortfarande katalogens JSON (ARK-6 nedan). |
| NOT-1–9 | Åtgärdade eller utan åtgärd enligt KONTROLL | NOT-5: Svensk mätvärdesåtkomst DGI rad 11 har Bevisgräns. NOT-7: lathunden rad 24 hänvisar till v54. NOT-8: handboken 99 rad 238. NOT-9: Flöden och byggregler rad 1237 (se NOT-7 nedan). |

---

## FEL

**FEL-1. Krav från kodflikar: utfallet saknas i 613 rader.**
I provflikarna kopierades bara kolumnen "Regel", "Villkor" eller "Fält". Kolumnen med utfallet ("Förväntat utfall", "Väntat utfall", "Källfacit" eller "Facit") kopierades inte. Raden blir då en rubrik utan beslut. Det gäller 20 källflikar, bland andra Z04LK lokala fältprov (40), Z09B lokala förloppsprov (40), Z10M fältprov och beslut (38), Z05LK lokala fältprov (38) och E lokala förloppsprov (38). Exempel:
- rad 385 (V18-Z04LK-17): bara "Regel: Kontrollera den egna läsbara fältbristen". Utfallet "Teknikacceptans och prospektivt ERC42 med rätt eget fält 210" finns bara i arkivet.
- rad 444 (V19-Z05LK-17): "ERC41 med egen fältkod 226" saknas.
- rad 1279 (V29-S19-16): "Fel i andra objektet ger bara 41/A904 325 på andra Z07" saknas.
- rad 285 (AIBI15-BI04), rad 305 (V15-ACK-U04), rad 345 (V17-Z10M-15) och rad 194 (SV-UT-BPI-01) har samma brist.

I alla åtta exemplen finns regeln i sak på andra ställen i v54, i Fältuppslag, Flöden och byggregler eller Kvittens och fel. Därför finns inget SAKNAS-fynd här. Raderna i Krav är däremot ofullständiga.
Åtgärd: komplettera raderna med utfallskolumnen, eller ta bort raderna om regeln redan finns i en regelflik.

**FEL-2. KONTROLL_v54 (ARK-1): påståendet att masterplanens kopior inte kopierades stämmer inte.**
Gridex regler, acceptans och källpreciseringar kopierades inte. Masterplanens kontrakt kom ändå med från andra kodflikar:
- Interna krav Z01 och Z02 (rad 1228–1263)
- Interna krav energidelning (rad 1317–1370)
- DGI interna krav v30 (rad 1430–1507)
- alla "intern kvalificering" och "kvalificerade kriterier" (rad 616–623, 704–715, 801–808, 887–896, 980–995, 1079–1082 och 1158–1171)

97 rader innehåller PASSED, VERIFIED, coverage.json eller masterplan. Till exempel anger rad 1235 (V28-LED-08) AT-Z01L-SUPPLIER, och raderna 582 och 586 anger "Main schema 47069–47074" och "Skyddad produktägare i fryst main".

**FEL-3. Krav från kodflikar: "Krav:" anger bara en källhänvisning i 103 rader.**
I flikarna "kod och byggbeslut" och "kodgranskning" innehåller kolumnen Krav ofta bara en paragraf, ibland med masterplanens kontrakt-ID, och inget krav. Exempel:
- rad 421: "Krav: P26 r4 §2.1 s. 14–15 … Fryst AT-Z04LK-SUPPLIER"
- rad 585: "Krav: P26 §3.2.1 s.89–90 och §3.5"
- rad 851: "Krav: P26 §2.2 och §2.6 NEMHB 26B §4.1.13"
- rad 1219 och rad 1423

Det egentliga kravet står i "Vad som prövas" och "Byggvillkor".
Åtgärd: flytta källhänvisningen till kolumnen Källa och använd "Vad som prövas" och "Byggvillkor" som kravtext.

## SAKNAS I V54

Inga fynd.

Kontrollen gav följande utfall:
- De arkiverade raderna gäller bara S01, S04, S06, S08, stödtjänster, ECP eller nätägarens E31 TIM och E30/E72. Rader som nämner E66, E74 eller DDQ, till exempel Fält per meddelande rad 1805 (F209 "Används i E66 …"), är S01- eller S06-kolumner. Motsvarande rad för E66 finns kvar.
- E74 typ- och produktvillkor: alla 192 arkiverade rader har F503=S04 och utfallet "E74 har inget stöd för S04". Den negativa regeln täcks av Fält E31 S03 S04 och E74 rad 147 och 289: "Sätt RFF+E31 eller RFF+S03 i varje SG5/SG6".
- De 100 nya arkivflikarna innehåller regeltext utan ordagrann motsvarighet i v54, men i sak finns den i v54. Exempel:
  - PRODAT 217 fältfacit rad 7–20 (F217 Z03/Z04, 42/A904=217, mottagen Z02 avvisas inte) motsvarar Fältuppslag, 123 träffar på A904 217, och Flöden och byggregler rad 160.
  - UTILTS kvittensprov rad 44–45 (F313 saknas vid mottagning) motsvarar Fält per meddelande rad 1631, Fältkontroller prognos och bud rad 11 och Flöden och byggregler rad 612 (RU-07).
  - DGI 21 dagar i katalogen rad 7–9 motsvarar Flöden och byggregler rad 142, 440 och 448.
  - AI BI filprov rad 13–17 motsvarar AI och BI rad 7–14 och AI och BI per filriktning.
  - CONTRL sändgränser innehåller bara lokala formkontroller och SQL.

## BÖR ARKIVERAS

**ARK-1. Krav från kodflikar: "Följd" och kodlänkar.**
- 254 rader (rad 409–1429) har etiketten "Följd:". Den beskriver kodens risk, inte ett krav, till exempel:
  - rad 1214: "Koden har skilda gränser för datumformat …"
  - rad 529: "Faktisk lokal App blev positiv … Kodläst verkställighet …"
  - rad 1226: "Ren Z01 App ger samma endast-CONTRL-plan …"
- 186 rader har länkar till github.com och ytterligare rader har kodställen (`.ts`) i kolumn F (Källa). Det gäller till exempel rad 171–180 (ACK korrelation och status, "dsnClassifier.ts r. 1–9") och rad 770–800 (Z03L LK lokala tidsprov).

Ta bort "Följd:"-delen och kodlänkarna. Kodlänkarna finns kvar i arkivets flikar.

**ARK-2. Krav från kodflikar: masterplanens kontrakt och aktiveringsspärrar.**
Raderna som räknas upp i FEL-2 är Gridex kodkontrakt med status i repot, på samma sätt som Gridex acceptans. Hit hör också rad 1264 och 1267 (V29-S19-01/-04): "S19: Z13S möter den lokala aktiveringsgränsen", vilket är en spärr i koden. Raderna bör arkiveras. Ett kriterium som är generellt, till exempel "Fel roll, fel riktning, saknade R/D-fält … ska inte verkställas" (20 kopior, bland annat rad 896 och 1235), kan behållas en gång i en regelflik.

**ARK-3. ARK-4 är inte konsekvent genomförd: omkring 420 rader för S01/S04/S06/S08 ligger kvar.**
Variantkolumnerna anger bara en typ utanför scope:
- Fält i S01 S05 och S06: 152 rader för S01/S06 (rad 7–251). Bara 3 S01-rader arkiverades.
- Fält E31 S03 S04 och E74: 64 S04-rader (rad 8–214, till exempel rad 12 och 155). Bara 2 S04-rader arkiverades, bland dem S04-F226.
- Fält i S02 S07 och S08: 48 S08-rader (rad 41–141).
- Fält per meddelande: 44 rader för S01/S04/S06 (rad 1621–2066, till exempel rad 1621, 1663, 1700 och 2026). Raderna stannade sannolikt kvar för att källnoten nämner E66 eller DDQ, men varianten är S01, S04 eller S06.
- Fältuppslag: 110 UTILTS-rader för S01/S04/S06 (rad 1283–1800, till exempel rad 1310, 1337, 1437 och 1680). Fliken var en SLÅ IHOP-flik och omfattades inte av ARK-4.
- UTILTS U3 U5 fältceller rad 105, 249, 255, 341, 344, 393 och 465 (S06, S01, S08 och S04).

**ARK-4. Kodutfall i provflikar som ligger kvar.**
ARK-1 arkiverade "lokala förloppsprov" och Z09D/Z09FG/Z09B lokala byggprov. Följande flikar och kolumner av samma slag ligger kvar i v54:
- Z06 fältprover, kolumn K–R ("Syntax OK", "Applikationsbeslut", "Kvittensplan", "Utgående fält OK", "Ren nyttolast OK", "Ren rad OK", "Ren affärspolicy OK") på rad 7–251. Rad 2 lyder "Syntetiska fältprov på angiven main".
- Z06 byggprov: kolumnen "Lokala diagnoser" (koden PRODAT_DATE_EVENT_UNDETERMINED med flera).
- PRODAT datumprov v17: kolumnen "Exekverat lokalt datumresultat". Rad 2 lyder "jämförs med kodens datumkatalog".
- Z04D utkast och byggstopp rad 7–9: kolumnen "Lokala byggutfall per läge" ({'lage': 'test', 'byggd': True …}).
- Lokala byggprov Z13 och Z14: kolumnen "Sammanfattat utfall" ("production stannade vid prodat_dependent_condition_undetermined").
- Kolumnen "Fysisk fältprojektion" (parserns JSON) i de lokala fältprovflikarna, till exempel Z04L lokala fältprov rad 7–133, Z08 lokala fältprov och Lokala fältprov Z01 och Z02.
- Syntetiska avräkningssegment: kolumnen "Tråd SHA-256 ISO-8859-1". Samma slags kolumn är borttagen i 11 andra flikar.
- Utgående verifiering, kolumnen "Observerat", rad 7: "35 felvarianter passerade tidig lokal sändningskontroll …".

Lokala byggprov finns kvar i v54 för Z04L, Z05L, Z05C, Z08, C, Z03L LK, E, Z01/Z02, energidelning och Z13/Z14, medan motsvarande flikar för Z09D, Z09FG och Z09B ligger i arkivet. Antingen bör alla arkiveras, eller så bör alla stanna kvar med enbart "Indata" och "Förväntat utkast".

**ARK-5. De återställda "Gridex OPS – avvikelse eller åtgärd"-kolumnerna är i huvudsak kodobservationer.**
- EDIFACT-kuvert, 9 värden, till exempel rad 15 ("CONTRL-renderern spärrade … I v13 passerade …"), 23, 31 och 32.
- APERAK fält, rad 14, 15, 30 och 31.

Regelsatsen på APERAK fält rad 30–31, "P26/P27 trycker LI före Z07 vid ERC 100 och omvänt vid ERC 41", finns ingen annanstans i v54. Den bör flyttas till regelkolumnen. Resten av kolumnen ("Gridex godtar …", "passerade lokal syntax") bör tas bort.

**ARK-6. Frister Z01 och Z02: kodkatalogen ligger kvar.**
Kolumn D "Regel eller beräkning" på rad 7–13 innehåller kodkatalogens JSON, till exempel {"anchor": "received_PRODAT_Z01_L", … "offset": 30}, och på rad 12 sidangivelsen 26A s. 197. Kolumn F "Bevisgräns" lyder "Ren kalendervillkorsfunktion". Eftersom kolumn E nu bär fristen i klartext bör kolumn D ersättas med en sammanfattning av fristen eller tas bort.

## NOT

**NOT-1. Dubbletter i Krav från kodflikar.**
103 texter förekommer 455 gånger. Exempel:
- "Ordagrant kriterium: Fel roll, fel riktning, saknade R/D-fält …": 20 gånger (rad 896–1370)
- "Fristvärde: Z03L senast 14 dagar före leveransstart …": 17 gånger (rad 770–796)
- "Regel: Välj fält 242 och 254 enligt oberoende historik …": 17 gånger (rad 331–349)
- "Fristvärde: … 40 kalenderdagar …": 12 gånger

Inga regel-ID förekommer två gånger. Flera texter upprepar dessutom innehåll som redan finns i v54:
- Z03C:s fyra dagar på rad 679–703 finns i Z03C Z04C marknadsflöden rad 8 och Flöden och byggregler rad 1086 (TF-05).
- Z03L:s 14 dagar finns i Frister Z01 och Z02 rad 12.

KONTROLL jämförde texterna ordagrant och kunde därför inte upptäcka dessa dubbletter.

**NOT-2. Kraven ligger på fel plats.**
Alla 1 501 rader ligger i en enda flik, sorterade efter källflik i v53, och den enda ingången är Start här rad 27. Byggaren hittar dem inte från meddelandets regelflik. Tidskraven bör flyttas till Frister och marknadsflöden, kvittenskraven till Kvittens och fel och kvittensreglerna, och fältkraven till respektive fältmatris. Behåll fliken bara som register.

**NOT-3. Krav från kodflikar är i övrigt korrekt avskriven.**
12 slumpvis valda rader stämmer med v53. Den enda skillnaden är radbrytningar, till exempel på rad 1132. Etiketterna följer v53:s rubriker.

**NOT-4. Fördelningen av kolumner är riktig.**
De 85 återställda kolumnerna bär status, källregel eller "Bevisgräns" med regeltext, utom de två Gridex OPS-kolumnerna som tas upp i ARK-5. Av de 71 borttagna "Bevisgräns"- och "Bedömning"-kolumnerna i provflikar har 66 inga regelord. De övriga fem har lokala kodutfall med en "v52:"-not. Alla 506 "v52:"-noter hänvisar till regler som finns i v54, till exempel att mottagen Z02 inte avvisas (295 träffar, bland annat Flöden och byggregler rad 160), F311 (63 träffar) och F251 grått (113 träffar). Övriga borttagna kolumner i stickprovet är kodutfall, SHA-256, bevisnivå eller tidigare ID och har ingen kravtext. Påståendet i KONTROLL om "0 av 270" kolumner med krav håller.

**NOT-5. Kolumner märkta med v52 bär gällande förväntan.**
Kolumnerna "Förväntad kvittens v52" och "Regel-ID v52" finns i Lokala fältprov energidelning, Lokala fältprov Z13 och Z14 och S02 prognoskombinationer (kolumn L, till exempel rad 7: "Sändkontroll: stoppa … APERAK 312 och UTILTS-ERR E87"). Innehållet är krav. Kolumnerna bör döpas om till "Förväntad kvittens".

**NOT-6. Negativa AI/BI-fall är bara underförstådda i v54.**
Arkiv: AI BI filprov rad 12–14 visar att dokumentkoden LI, gemener "ai" och Ver20071001 ska avvisas. v54 anger bara "Fast AI." och "Fast BI." i AI och BI rad 7–8, och Ver20140401. Det räcker, men ett negativt exempel kan läggas till.

**NOT-7. Flöden och byggregler rad 1237 (Z18-F324-MODEL).**
Kolumnen Område lyder "Avslut källskillnader i prov (v53)" och Kravtyp lyder "… Flyttad från … v53 rad 15". Märkningen är riktig enligt NOT-9 i omgång 1, men namnet på historikfliken bör inte stå i Område.

**NOT-8. Start här rad 54: ingången för S05 pekar på en produktflik.**
B54 länkar till Tryckta S05-korsprodukter. Fälten för S05 finns i Fält i S01 S05 och S06, och den fliken bör anges i stället.

**NOT-9. Handboken och lathunden.**
Inga hänvisningar till flikar som bara finns i arkivet saknar prefixet "Arkiv:". De träffar som hittades, "PRODAT Z09D/Z09B" i BESLUT.md och 95_frister, är meddelandenamn och inte fliknamn. Rad 1 i varje handboksfil anger "Källa: regelmatris v52 (SHA-256 …)". Det är proveniens och inget fel.
