# R10 – oberoende kontrolläsning del 2a: PRODAT 26.A/27.A, generella tekniska regler, APERAK 05.B.5, AI-listan

Endast läsning; inget i repot är ändrat. Kontrollen är gjord mot källtexterna (textutdrag med sidfot), inte mot bilagorna.
Förkortningar som i specifikationen: P (PRODAT 26.A rev 4), P27 (27.A rev 1), T (generella tekniska regler 24.A rev 6), A5 (APERAK 05.B.5), AI (AI-listan 14-A-3), PX (Excel "Uppgifter i PRODAT 26-A").
Sidnummer: P, P27 och T enligt sidfoten "Sida N av M"; A5 och AI enligt sidhuvudet "N(26)" respektive "N(11)".

---

## A. Omfattning

### Rader i 1.3

Alla rader i 1.3 med källa P, T, A5 eller AI och ID utan bokstav är lästa mot källtexten, även de som B8 avsnitt F redan anger som kontrollerade. Skälet är att B8 själv anger att Bilaga A i T bara kontrollerades genom sökning på tal och termer, och att bara tolv av raderna saknades i B8 F (ENV-20, ACK-22, ACK-28, ACK-35, EL-22, EL-24, EL-25, AI-03–07). Ingen rad i 1.3 har P27 som källa.

| Prefix | ID | Antal rader | Läst mot |
|---|---|---|---|
| GOV | 08–15 | 8 | T §1.4, §5.2.1, §7.3, §7.4, §7.7; P §1.3, §1.5, §2.1 |
| TR | 09–23 | 15 | T §3.1, §5.4, §5.5.2, §7.6, Bil. A s. 39–56 (löpande läst) |
| ENV | 14–24 | 11 | T §1.6, §2.1.2–2.1.4, §4.1–4.2, §5.2.3, §5.5.3, §6, §7.5, §7.9; P §4.2, §4.4, Bil. 5; A5 §7.2 |
| ACK | 21–36 | 16 | T kap. 2, §2.1, §2.2, §7.5; P §3.1–3.6, Bil. 4; A5 §3.2 |
| EL | 19–34 | 16 | P kap. 1, §1.7, §2.2, §2.6, §3.2, §3.3, Bil. 1–4 |
| ES | 18–29 | 12 | P §1.3, §1.7, §2.2, §2.3, §2.6, §3.3, Bil. 4, Bil. 5; T §5.4.1, §5.5.3 |
| AI | 01–07 | 7 | AI hela (s. 3–11); T §3.1, Bil. A.1 |
| **Summa** | | **85** | |

Därutöver är T-halvan av TR-25 (Bil. A.3.2.1 s. 44) läst; den stämmer.

### Bilaga B4

| Del | Vad som gjordes |
|---|---|
| §5.11 | Egen diff rad för rad mellan textutdragen av 26.A och 27.A (sidhuvud, sidfot och tomrader borttagna): 105 skillnadsblock, alla genomgångna. Varje sidhänvisning till P27 uppslagen |
| §5.1 | Maskinell jämförelse cell för cell mot Excel-filen (77 rader × 13 typer = 1 001 celler, plus fältnummer och svenskt fältnamn) och mot P §2.2 och P27 §2.2 (76 rader maskinellt, fält 323 för hand eftersom raden bryts i textutdraget). Villkorstabellen under matrisen läst mot P §2.2 och §2.6 |
| §5.3 | Alla 18 CCI-rader och raden "Transaktionstyp per funktion" mot P §2.6 s. 57–77 och Bil. 4 s. 124 |
| §5.5 | Alla rader mot P Bil. 4 s. 121–127. Gråmarkeringen syns inte i textutdraget; s. 122–127 är därför renderade som bild ur PDF-filen och lästa |
| §5.6 | Alla 15 produktkoder mot P §2.6 s. 70–71 |

### Inte kontrollerat, med skäl

- Rader i 1.3 med annan källa (L, B, EU, CP, H, U, TGT) och alla ID med bokstav: ligger utanför denna del.
- Modellfigurerna i P §2.2.1 (s. 25–36) och meddelandediagrammet §2.5 är bilder; de finns inte i textutdragen och ingår inte i diffen 26.A → 27.A.
- B4 §5.2, §5.4, §5.7–5.10, §5.12, §5.13 och §5.15 ingick inte i uppdraget. §5.14 lästes bara eftersom den hör ihop med (b); se E.
- Påståenden i raderna som är systemkrav utan källtext (t.ex. "systemet ska ha en uttrycklig motpartsinställning", "systemet bör kräva registrerat nätägaravtal") är inte prövade; de är designbeslut.
- Länkar och "hash lika" i källregistret kan inte kontrolleras härifrån.

---

## B. FEL – viktigast först

### B1. ACK-24 säger emot sig själv om utelämnad kvittensbegäran (kvittens)

- **Citat ur specifikationen:** villkor "PRODAT med kvittensbegäran `NA` eller utan begäran", utfall "Får inte avvisas för det; positivt APERAK bör sändas ändå; negativt ska alltid sändas. Avvisning endast om fält 313 saknas eller är annat än `AB`/`NA`".
- **Felet:** "utan begäran" och "fält 313 saknas" är samma sak. Raden säger alltså både att det inte får avvisas och att det får avvisas.
- **Källan:**
  - T §2.2 s. 18: "avsändaren missat att begära APERAK så bör mottagaren skicka kvittensen i retur ändå" och "En utelämnad begäran om APERAK ska inte behandlas som ett fel."
  - P Bil. 4 s. 122, fält 313: "Giltiga koder: AB, NA. Om koden är NA i t.ex. PRODAT Z03 får inte meddelandet avvisas. Meddelandet får endast avvisas om fältet saknas eller inte är AB eller NA."
  - P §2.2 s. 17: fält 313 är O i Z01 och R i övriga; P §2.2 s. 16: "Villkoren angivna i detta kapitel gäller före eventuellt motstridiga villkor angivna i bilaga 4." P §2.6 s. 44: "Det är obligatoriskt att begära APERAK i alla PRODAT-meddelanden utom Z01."
- **Rättad text (förslag):** "`NA`: får aldrig avvisas; positivt APERAK bör sändas ändå, negativt sänds alltid. Fält 313 saknas: i Z01 är fältet frivilligt och får inte ge avvisning. I övriga typer säger källorna olika – T §2.2 s. 18 att utelämnad begäran inte är ett fel, P Bil. 4 s. 122 att meddelandet får avvisas. Systemet avvisar inte (T; 'får' i P är en rätt, ingen skyldighet) och sänder alltid APERAK. Annat värde än `AB`/`NA`: får avvisas." Motsägelsen bör stå som öppen fråga.

### B2. AI-04: "övriga ska alltid anges" stämmer inte

- **Citat:** "Fälten mätarnummer, avräkningsmetod, årsförbrukning, rapporteringsfrekvens, mätmetod och produktkod lämnas tomma; övriga 'ska alltid anges'."
- **Källan (AI §3.1 s. 8–9):** de sex tomma fälten stämmer. Men för övriga fält gäller inte genomgående "ska alltid anges":
  - Adress, Postnr, Ort (anläggningens): "Anges om känt" (s. 8).
  - Fyra "<Tomt fält>" på detaljraden och ett i huvudet: "Används ej i AI-lista – Lämna fältet tomt" (s. 8).
  - FrånDatum och TillDatum på detaljraden: "Anges om detta datum är inom perioden FrånDatum och TillDatum i huvudet, annars lämnas fältet tomt" (s. 9).
  - ID-nr och Namn: "Ska alltid anges (samma regler som i PRODAT används här för personer med skyddad identitet)" (s. 9).
- **Rättad text:** "Elhandelsföretaget lämnar mätarnummer, avräkningsmetod, årsförbrukning, rapporteringsfrekvens, mätmetod och produktkod tomma. Alltid: nätavräkningsområde, anläggnings-id, kodlista, balansansvarig, ID-nr och namn (PRODAT-reglerna för skyddad identitet gäller) samt huvudets fält. Adress, postnr och ort anges om de är kända. De fält som anvisningen märker '<Tomt fält>' lämnas tomma. Detaljradens FrånDatum/TillDatum enligt AI-03. Avslutande semikolon på varje detaljrad sänds alltid."

### B3. ACK-36: villkoret är ofullständigt

- **Citat:** villkor "Fält märkt D där noteringen inte säger vad som gäller för undertypen", utfall "Fältet är frivilligt (O)".
- **Källan (T §7.5 s. 37):** "Om det av noteringarna längst till höger inte framgår vad som gäller för ett visst fält markerat som 'Dependent', t.ex. att det inte står vad som gäller för PRODAT Z06E, eller om kravet enligt noteringen inte är uppfyllt så skall fältet anses vara 'Optional'."
- **Rättad text:** lägg till det andra fallet: "… eller där noteringens villkor inte är uppfyllt".

### B4. ENV-23: 2400 är inte tillåtet för alla tidpunkter i EDIEL2

- **Citat:** "Anges 0000, aldrig 2400 (2400 bara i versionen EDIEL2)".
- **Källan (T §7.9 s. 38):** "Tidsperioder med sluttidpunkten 2400 (midnatt) får endast användas i Edielmeddelanden enligt version EDIEL2 … En starttidpunkt, eller en enskild tidpunkt, vid midnatt ska oavsett version alltid anges med 0000."
- **Rättad text:** "Midnatt anges 0000. 2400 får bara förekomma som sluttidpunkt för en period i meddelanden med versionen EDIEL2; starttidpunkt och enskild tidpunkt är alltid 0000." Påverkar inte PRODAT eller UTILTS, men tolken för äldre meddelanden får inte godta 2400 som starttid.

### B5. GOV-12: "själv eller via ombud" gäller inte inloggningen

- **Citat:** "Per aktör (själv eller via ombud): minst en inloggning på Edielportalen; minst en kontaktperson …".
- **Källan (T §7.4 s. 37):** "På Ediel-portalen ska varje systemleverantör och aktör ha minst en inloggning. Minst en kontaktperson, synlig för andra aktörer, ska finnas för varje aktör – antingen hos aktören själv, eller hos dess ombud." Ombudsalternativet står bara för kontaktpersonen och för nyhetsbrevet ("aktören själv eller dess ombud").
- **Rättad text:** "Varje aktör: minst en egen inloggning. Hos aktören eller dess ombud: minst en synlig kontaktperson och minst en mottagare av nyhetsbrevet."

Inget fel hittades i frist, kod eller roll i de 85 raderna.

---

## C. OSÄKERT / källan är själv otydlig

| # | Krav | Citat ur specifikationen | Källans lydelse | Bör bli |
|---|---|---|---|---|
| C1 | TR-16 | "CRL: giltighet 24 h, ny varje timme" | T Bil. A.3.5 s. 49: "periodicitet 1 timma … marginaltid 23 timmar … giltighetstid 24 timmar". Men A.3.4 s. 47: spärrlistan "publiceras regelbundet, 1 gång per dygn", och A.4.8 s. 54: "CRL 1 dygn [giltighetstid] 3 minuter [marginaltid]". Samma bilaga anger alltså både en gång per timme och en gång per dygn | Skriv "giltighet 24 h; ny lista varje timme enligt A.3.5, en gång per dygn enligt A.3.4 och A.4.8" och låt hämtningsintervallet vara inställbart (A.4 s. 52: "angivna tider är konfigurerbara") |
| C2 | ACK-24 | se B1 | T §2.2 s. 18 mot P Bil. 4 s. 122 | öppen fråga |
| C3 | ACK-35 | "`RFF+Z07` obligatorisk om anläggnings-id fanns … (alltså inte för Z13, Z14N)" | P §3.5 s. 107: "Obligatorisk om anläggnings-id finns för kvitterad anläggning i PRODAT." P §3.3 s. 92, A209: "Obligatoriskt i positivt APERAK utom i APERAK som svar på Z13". Z14N nämns inte i s. 92, men saknar anläggnings-id (P §2.2 s. 17) | Specifikationens slutsats är riktig enligt s. 107; märk Z14N som härledd |
| C4 | ES-24 | "Z15C bär samma ärendereferens och samma DTM+164 som det Z15 som annulleras" | Ärendereferensen: P Bil. 4 s. 125 ("Z0xC, Z1xC – samma som i motsvarande …"). DTM+164: bara en kommentar i exemplet, P Bil. 5 s. 141: "(samma datum som i det PRODAT Z15 som detta är en kancellering av)". Bil. 5 s. 128: exemplen "är manuellt redigerade, vilket innebär att det kan förekomma fel" | Märk DTM+164-delen som hämtad ur exempel; mottagningen bör inte avvisa ett Z15C enbart på avvikande DTM+164 |
| C5 | EL-26 | "fakturaadress ska inte föras in automatiskt" | P Bil. 3 s. 120: "leverantören bör värdera om den nya fakturaadressen verkligen ska föras in i databasen". P Bil. 1 s. 111: "Rekommendation är att leverantören har en manuell kontroll" | Raden är typ R; skriv "bör inte" i stället för "ska inte" |
| C6 | EL-28 | "Produktkod bara på första registret" | P Bil. 2 s. 117: övriga uppgifter "behöver inte skickas för register 2 och högre … Mottagaren ska alltid använda de 'icke-obligatoriska' uppgifterna från register 1 och ignorera eventuella 'icke-obligatoriska' uppgifterna från register 2 och högre" | Produktkoden får alltså förekomma på register 2 men ska ignoreras; skriv "tas från första registret" |
| C7 | ACK-26 | "senare avvisas som applikationsfel (ERC 40)" | P §3.2 s. 89: "avvisas (applikationsfel)". Vilken A903-kod som ska bäras står inte; 104 ("Liknande meddelande mottaget tidigare", s. 94–95) ligger närmast | Ingen ändring; A903-koden bör stå som tolkning om den anges i designen |
| C8 | ACK-28 | "`, kundid=<227>`" | P §3.3 s. 96: "kundid = 12345" (med blanktecken); P §3.6 s. 108: "kundid=123". Specialregeln står bara under kod 41 (saknas) | Redan noterat i B8 C5; tolken får inte bero på blanktecknen |
| C9 | AI-07 | "Vanlig e-post, inte Ediel-kuvert" | AI säger inget om transport. T §3.1 s. 21 nämner AI-listor bland "andra mailservrar"; T Bil. A.1 s. 39: "För andra mailmeddelanden (t.ex. AI-listor …) gäller att krypterad TLS om möjligt ska användas" | Riktig slutsats; "inte Ediel-kuvert" är härlett |
| C10 | GOV-08 | "E2SE6A ska kunna tas emot t.o.m. 2027-04-14 (bekräftas, fråga Q17)" | T §1.4 s. 4: "två veckor från och med att en ny anvisning börjar gälla"; inleds med "Såvida inte föreskrifter eller andra regler hindrar" | Redan öppen fråga (B8 C4); förbehållet kan läggas till |

---

## D. Fel sid- eller avsnittshänvisning (saken stämmer)

| Krav | Anges | Rätt |
|---|---|---|
| ENV-17 | "T §1.6 (18.A.3) s. 8" | ändringsposten 18.A.3 står s. 7 |
| TR-23 | "T §7.6 s. 37" | avvisningsregeln ("Ett meddelande som är för stort …") står s. 38; 10 Mbyte s. 37 |
| TR-16 | "A.3.2.1 s. 44; A.3.4 s. 47" | 24 h och 1 timme står i A.3.5 s. 49; s. 47 säger "1 gång per dygn" (se C1) |
| TR-17 | "A.3.4 s. 47–48" | nyckellängder 2048/4096 står i A.3.7 s. 50; livslängd 5 år i A.3.3 s. 45–46 (och A.4.8 s. 54); "mer än ett CA-certifikat" i A.3.2.3 s. 45 |
| TR-18 | "A.4.2 s. 52; A.3.4 s. 47" | spärr av certifikat står i A.4.3 s. 52; "behöver ej kontrollera eget certifikat mot CRL" i A.3.2.3 s. 45 och A.4.6 s. 54 |
| ACK-28 | "P §3.3 s. 96" | suffixregeln (228-1 → 228) står s. 95; texterna s. 96; exempel med "kundid=" även §3.6 s. 108 |
| ES-18 | "P §2.2 s. 16, 23" | s. 16 har inga fältrader; Z13-fälten står s. 17–23. RFF+ANJ: §2.6 s. 80 |
| ES-25 | "P §2.2 s. 16, 18, 21, 22" | 209 s. 17; 326 och 327 s. 19; 223 s. 20; 324 och 260 s. 22; 226, 325 och elanvändare s. 23 |
| ES-23 | "P §2.6 s. 75–76" | regeln står s. 75; exemplen (Z15 `A75`, Z15C `A74`) i Bil. 5 s. 141 |
| ES-24 | "P Bil. 4 s. 125; §2.6 s. 80" | DTM+164 i Z15C: Bil. 5 s. 141 (se C4) |
| EL-23 | "P §2.2 s. 17" | noteringen om Z06/Z10 före leveransstart står s. 18 (raden för fält 210 börjar s. 17) |
| EL-27 | "P §2.2 s. 20" | 214 s. 19; 218 s. 20; 259 s. 20–21 |
| AI-05 | "AI §1.1 s. 3; §3.2 s. 9–10" | "en detaljrad per anläggning" står i §2 s. 6 |

De hänvisningar B8 avsnitt D anmärkte på för dessa ID (ACK-22, ACK-35, ENV-20, EL-22, EL-24, EL-25) är nu rätt i specifikationen.

---

## E. Resultat av (a), (b), (c)

### (a) B4 §5.11 – skillnader 26.A → 27.A

Diffen ger dessa sakliga skillnader, och alla finns i §5.11:

| Diff | I §5.11 |
|---|---|
| Version 27.A rev 1, giltig 2027-04-01; UNH `E2SE7A` i PRODAT (P27 s. 42) och APERAK (s. 99); "7A betyder år 2027" | punkt 1 |
| Ny undertyp S / `S19` i §2.1 (s. 15), SG14 (s. 66), Bil. 4 fält 223 (s. 124) | punkt 2 |
| §2.3 (s. 36): "ska ha rollen"; `S19` används, `S17` och `S18` inte; fotnoten struken | punkt 3 |
| §2.1 (s. 14–15): Z04 till sistahandsleverantör; undertyp A; ny text om att Z04A "bör avvisas om inte förutsättningarna … är uppfyllda" | punkt 4 (citatet är ordagrant) |
| `Z26` "Change to default supplier or to supplier of last resort" (s. 66) | punkt 5 |
| Bil. 4 fält 260 (s. 125): "anvisad leverantör / sistahandsleverantör" | punkt 6 |
| §1.7 (s. 8): 27.A.0 och 27.A.1 | punkt 7 |
| "Möjliga framtida ändringar" (s. 3): 27.B; punkt 6 struken | punkt 8 |
| §1.1 och §1.6: referens [4] ebIX, omnumrering | punkt 9 |
| Bil. 5: rubriker Z13V och Z14V, nya exempel Z13S (s. 139–140) och Z14S (s. 141), årtal | punkt 10 |
| Oförändrat: §2.2 (maskinellt bekräftat, se b), §3.2–3.6 utom referensnummer, Bil. 1–3, Bil. 4 i övrigt, raden 312 "E2SE5A" (s. 122) | punkt 11 |

Exemplen Z13S och Z14S i §5.11 är jämförda segment för segment med P27 och stämmer, liksom alla sidhänvisningar.

Anmärkningar:
1. **Saknas i §5.11 (liten):** 27.A har strukit orden "vilket kan används från 1 januari 2027" i §2.3 (P s. 36 mot P27 s. 36) och ändrat "kommer använda" till "använder". Punkt 3 nämner bara "ska ha". Datumet 2027-01-01 står alltså bara i 26.A.
2. **Inget påstås som inte står.** Punkt 7 nämner inte uttryckligen två av 27.A.0-postens rader (uppdaterad beskrivning av `Z26`, ny ebIX-referens), men de finns i punkt 5 och 9.
3. **Begränsning:** påståendet "alla segment och format" oförändrade vilar på text; modellfigurerna §2.2.1 och diagrammet §2.5 är bilder och ingår inte i diffen. Övriga skillnader i diffen är fotnotsnummer, radbrytningar och sidnummer i innehållsförteckningen.
4. Stycket "Att planera för övergången" (a)–(e) är slutsatser, inte källtext; (c) och (d) anger själva att svaret inte står i P27, vilket stämmer.

### (b) B4 §5.1 – fältmatrisen

- **Mot Excel (PX):** 77 rader (74 numrerade fält + 3 grupprader) × 13 typer = 1 001 celler. **Alla lika.** Fältnummer, radordning och svenska fältnamn är också lika. De två uppladdade Excel-filerna är identiska (samma kontrollsumma).
- **Mot P §2.2 (s. 17–24):** 76 rader × 13 = 988 celler lika i maskinell jämförelse. Fält 323 bryts över två rader i textutdraget (värdet för Z18 hamnar på raden ovanför); läst för hand: `- - - - - - - - - D D - -`, lika med B4. Träffen på fält 250 i första körningen var ett tolkningsfel i skriptet (bokstaven D i "ID"); raden är `- - D D D D D D - - - - -`, lika med B4.
- **Mot P27 §2.2:** samma resultat; matrisen är oförändrad i 27.A.
- **Rubrikens påstående** "74 numrerade fält + 3 grupprader" och "R/D/O-värdena är identiska i båda" stämmer.
- **Villkorstabellen under matrisen:** läst mot P §2.2 och §2.6; inga sakfel. Två småsaker: (1) fält 254 för Z10 återger P §2.6 s. 69 ("under gränsen för månadsavräkning"), medan P §2.2 s. 21 skriver "under gränsen för schablon" – samma sak med två ord i källan; (2) "Register 2 och högre (P Bil. 2 s. 117)" – tabellen står s. 118, inledningen s. 117.
- **§5.14 (Excel mot P, noteringskolumnen):** de fem angivna skillnaderna finns. Fyra sidhänvisningar är fel: noteringarna för 210 och 211 står P s. 18 (inte 17), för 259 s. 21 (inte 20), för 319 s. 22 (inte 21); 217 s. 19 stämmer. En skillnad saknas: fält 261 har tom notering i PX men "Avser referens till avtal/fullmakt med elanvändaren (slutkunden)" i P s. 23 (förtydligandet från 25.A.4).

### (c) B4 §5.3, §5.5, §5.6

- **§5.3 CCI/CAV-koder:** alla 18 CCI-kvalificerare (Z02–Z09, Z12–Z17, Z22–Z25) finns med och inga saknas. Fältnummer, CAV-form (kodposition eller fjärde elementet), kodvärden och "används i" stämmer med P §2.6 s. 57–77. Raden "Transaktionstyp per funktion" stämmer kod för kod med Bil. 4 s. 124. Två upplysningar, inga fel: exemplet för mätmetod i B4 är `CAV+Z04'` medan P s. 59 har `CAV+Z01'`; exemplet för syfte i P s. 76 är `CAV+A02'`, en kod som inte finns i kodlistan B71–B76 (skrivfel i källan; B4 använder `B72` som i Bil. 5).
- **§5.5 Bilaga 4 rad för rad:** varje rad stämmer med P s. 122–127. Gråmarkeringen är kontrollerad i bild: grå är 204, 301, 315, 258, 212, 249, 303, 215, 219, 225, 308, 240, 229, 230, 316, 237, 250–253, 317 och 318 – samma som i §5.5 och i ACK-34. 235 och 236 är vita utan villkor, som §5.5 anger. Villkoret "Z10: fält 224 får ej ha samma värde som fält 225" står i raden för 224, som §5.5 anger.
- **§5.6 Produktkoder:** alla 15 koder, mätmetod, avräkningsmetod och ENTSO-E-kod stämmer med P s. 70–71 (L638Q "ingår i B37", L642Q "ingår i B20", L652Q och L653Q båda B25, L917 med `Z01` och `Z04` och `Z31`). "Från 2026-10-01" för L654Q står i ändringsloggen P §1.7 s. 8 (26.A.2), inte i tabellen.

---

## F. Kontrollerade ID som stämde

Stämmer i sak och hänvisning:
GOV-08, GOV-09, GOV-10, GOV-11, GOV-13, GOV-14, GOV-15,
TR-09, TR-10, TR-11, TR-12, TR-13, TR-14, TR-15, TR-19, TR-20, TR-21, TR-22,
ENV-14, ENV-15, ENV-16, ENV-18, ENV-19, ENV-20, ENV-21, ENV-22, ENV-24,
ACK-21, ACK-22, ACK-23, ACK-25, ACK-26, ACK-27, ACK-29, ACK-30, ACK-31, ACK-32, ACK-33, ACK-34, ACK-35,
EL-19, EL-20, EL-21, EL-22, EL-24, EL-25, EL-29, EL-30, EL-31, EL-32, EL-33, EL-34,
ES-19, ES-20, ES-21, ES-22, ES-26, ES-27, ES-28, ES-29,
AI-01, AI-02, AI-03, AI-06, AI-07.
(ACK-26, ACK-35, AI-07 och GOV-08 har en upplysning i avsnitt C som inte kräver ändring.)

Stämmer i sak, men med anmärkning på hänvisning eller ordval (avsnitt C eller D):
TR-16, TR-17, TR-18, TR-23, ENV-17, ACK-28, EL-23, EL-26, EL-27, EL-28, ES-18, ES-23, ES-24, ES-25, AI-05.

Avviker (avsnitt B): ACK-24, ACK-36, ENV-23, GOV-12, AI-04.

Summa: 65 + 15 + 5 = 85.
