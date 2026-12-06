# Slutgranskning av byggmatris v54, omgång 16

Oberoende granskning 2026-12-06 av omklassningen i omgång 16: 802 rader BESLUT → KÄLLA, 212 rader BESLUT → HÄRLEDD, de 87 rader som fortfarande är BESLUT, de 10 LUCKA-raderna och `INTYG_v54.md`.

## Utlåtande: INTE GODKÄND

| Nivå | Granskat | Fel | Felandel | 95 % KI (Clopper–Pearson) | Gräns | Utfall |
|---|---|---:|---:|---|---:|---|
| KÄLLA (de 802 omklassade) | 100 slumpade | 0 | 0,0 % | 0,0–3,6 % | 2 % | Under gränsen |
| KÄLLA, om gränsfallet Svk40 räknas | 100 slumpade | 1 | 1,0 % | 0,03–5,5 % | 2 % | Under gränsen |
| HÄRLEDD (de 212 omklassade) | 50 slumpade | 5 | 10,0 % | 3,3–21,8 % | 3 % | **Över gränsen** |
| HÄRLEDD, om gränsfallen räknas | 50 slumpade | 9 | 18,0 % | 8,6–31,4 % | 3 % | **Över gränsen** |
| BESLUT (alla 87) | 87 av 87 | 9 säkra | 10,3 % | (hela populationen) | – | 9 rader är inte ägarens val |
| BESLUT, med inkonsekventa rader och rubrikrader | 87 av 87 | 21 | 24,1 % | (hela populationen) | – | – |
| LUCKA | 10 av 10 | 0 | 0,0 % | (hela populationen) | – | Stämmer |

Motivering i korthet:

1. **KÄLLA klarar gränsen.** Alla 100 citat finns ordagrant i källtexterna, och citaten stöder regeln. Felandelen är 0 % (1 % med ett gränsfall). Den övre KI-gränsen (3,6 %) ligger över 2 %, så stickprovet räcker inte för att statistiskt visa att felandelen i alla 802 rader är under 2 %.
2. **HÄRLEDD klarar inte gränsen.** 5 av 50 rader är fel, och den nedre KI-gränsen (3,3 %) ligger över 3 %. Fyra av felen hör till en felklass med exakt fem rader bland de 212 (se S16-02), så stickprovet överskattar troligen felklassen. Men redan en genomläsning av hela populationen visar minst 6 felaktiga rader av 212 (2,8 %, 95 % KI 1,0–6,1 %), och då är andra felklasser inte medräknade.
3. **Spärrlisteraderna (9 BESLUT-rader) tillskriver ägaren ett val som ägaren inte har gjort.** I ägarens egen text står det motsatta (S16-01). Det är samma felklass som slutgranskningen av omgång 15 fann (S15-04), och den gäller en säkerhetsrelaterad reservgren.
4. **Granskarna A och B har klassat likadana rader olika** (S16-04). De gick igenom var sin halva och ingen rad granskades av båda.
5. **`INTYG_v54.md` innehåller påståenden som inte stämmer** (avsnittet om INTYG nedan).

Matrisen kan bli godkänd efter rättelserna R1–R6 och en ny kontroll av HÄRLEDD (avsnittet Rättelser).

## Underlag och metod

- Matrisen: `regler_v54.jsonl.gz` (50 294 rader). Raderna i omgång 16 och deras nivåbyten kommer från `kontroll/RATTADE_RADER_omg16.tsv`. 802 rader har `niva_fore` BESLUT och `niva_efter` KÄLLA, och 212 rader har BESLUT → HÄRLEDD. Varje rad har den nivån i exporten.
- Granskarnas underlag: `beslut_kontroll_A.tsv` och `beslut_kontroll_B.tsv`. Filerna ligger utanför repot. De har 546 rader var, och ingen rad finns i båda.
- Ägarens texter: `../beslut/svar_2026-12-05.md` (punkterna med G, Ä och A), `../beslut/svar_2026-12-05_v4.md`, `../beslut/agarens_svar_69_v54.csv`, `../beslut/BESLUTSTABELL_v54.tsv`, `../beslut/avvikelser_i_svaren.md` och `kontroll/KONTROLL_AGARSVAR_omg15.tsv`.
- Källtexterna är 279 unika textfiler (dubbletter är borttagna efter innehållshash): Ediel-anvisningarna T, P 26.A/27.A, U, TGT och AGT, Elmarknadshandboken, EIFS, SFS, EU-förordningar, EDI-avtalet och Tidsserieprodukter. Varje citerat textstycke (minst 15 tecken) söktes ordagrant i den normaliserade texten, där versaler, avstavning och blanktecken är utjämnade. Därefter lästes varje rad i stickproven manuellt mot källan och, för BESLUT och HÄRLEDD, mot ägarens text.
- Stickproven drogs med `random.Random(20261217)` ur de sorterade ID-listorna: först 100 av de 802 och sedan 50 av de 212. ID-listorna står i bilagan.
- **Felbegrepp.** En rad räknas som fel om
  - regelns normativa innehåll inte stöds av citatet eller källan,
  - regeln säger emot sig själv eller ägarens text,
  - nivån eller märkningen är fel, till exempel om ägaren har gjort valet men raden säger "ägaren har inte gjort valet", eller tvärtom.

  Brister i citat eller formulering som inte ändrar vad som ska byggas redovisas som anmärkningar och räknas inte som fel.

## Resultat per kontrollpunkt

### 1. KÄLLA: 100 av de 802 rader som nu är KÄLLA

Fördelning i stickprovet: Fältkatalog DDQ DGI 53, PRODAT per undertyp 13, fältmatriser för 314 och 312 22, Beslut 2026-12-05 4, EIFS krav per paragraf 4, övriga 4.

- **Citaten finns i källan:** 99 av 100 citat hittades ordagrant. E24:s citat hittades efter manuell kontroll, eftersom avstavningen "kancellerings-funktion" i T §2.2 s. 18 bröt sökningen. Därmed finns alla 100.
- **Citatet stöder regeln:** ja i 100 av 100.
  - Fältkatalogens 311-rader för Z02L, Z04A och liknande anger "23-DDQ-PRODAT". Citatet från P §2.2 s. 17 tillåter både DDQ och DGI, och valet följer av T §5.2.3, som raden hänvisar till. Detta är godtagbart.
  - Att en utelämnad 313 inte är fel stöds av T §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel". Det går före P Bilaga 4:s "får endast avvisas", som är en möjlighet och inte ett krav. Detta är ingen källkonflikt.
- **Gränsfall (räknas inte som fel):** Svk40. Regeln läser anmärkningen "f.n. frivilligt" i Excel-bilagan som att den gäller testkund 20. Det stöds av ändringsloggen i TGT 6.0.6 s. 7 ("Nya testkunder har införts … För några av testerna är dessa f.n. frivilliga"), men den texten står inte i citatet. Raden bygger också på ägarens uppgift att Gridex är godkänt i TGT. En sammanläsning av två ställen är snarare HÄRLEDD.
- **Anmärkningar om hela populationen av 802 rader:**
  - 115 rader har förväntat beteende "Vid globalt sekvensfel i 314 avvisas hela meddelandet", men citatet innehåller bara P §2.6 s. 49. Helavvisningen står i Bilaga 4 s. 122 och borde citeras.
  - 38 rader (PF-…-312) har som förväntat beteende "Enligt källa (Svk13): versionsuppgiften E2SE5A … är inte underhållen". Det är en rättelsepost och inget beteende.
  - P-36 har regeltexten "När Oläsligt huvud eller en sekvens som inte går att följa", som är ett fragment. Sakinnehållet står i kolumnerna.
  - Ei4 har kvar satsen "Gridex loggar mätdygn …", som är ett Gridex-krav i en KÄLLA-rad.
  - 59 rader säger i grunden att Svk1 ("TILLFÄLLIGT DRIFTVAL – ÖPPEN") är "Gridex val, inte ägarbeslut". Svk34 har samma status men behandlas som "ägarens tillfälliga driftval". Bedömningen är inte enhetlig (se S16-01).
  - 3 rader saknar ett verifierbart källcitat: EIFS26-8-05, N27-04 och VF-05. VF-05 citerar bara "99999".

### 2. HÄRLEDD: 50 av de 212 rader som nu är HÄRLEDD

| ID | Bedömning | Skäl |
|---|---|---|
| R-Z04D-X-001 | **Fel** | Regeln säger emot sig själv. Ei2-meningen säger att åtgärden får vidtas nästa vardag och att motpartens åtgärd då godtas. Samma regel säger "Helgflytt: nej — branschregel i handboken, inte lag". Granskare A påpekade motsägelsen, men den rättades inte (S16-02). |
| R-Z05L-X-001 | **Fel** | Samma motsägelse (S16-02). |
| R-Z06F-X-010 | **Fel** | Samma motsägelse (S16-02). |
| R-Z08H-226-001 | **Fel** | Samma motsägelse (S16-02). |
| Svk20 | **Fel** | Grunden säger "Ägaren har inte gjort valet", men valet att inte avvisa Z13S med Z03 är ägarens: F-063, Tillämpning: "behandla CAV+Z03 som begärans instruktion för nätägarens val". Samma sak är BESLUT i SENERGI-K-Z13S-Z03 och V48-U02 (S16-03). |
| E40 | Gränsfall | Regeln är ordagrant ägarens punkt E40 i `svar_2026-12-05.md`, som är markerad G. Raden står ändå som "Gridex tolkning". Den motsvarande punkten E44 (också G, internt larm efter 25 minuter) står kvar som BESLUT (S16-04). |
| E49 | Gränsfall | Regeln är ägarens punkt E49 (Ä), men ägarens villkor "när specifikationen stödjer rättelse av just uppgiften" har fallit bort. Version 4 av svaret säger "behöver kontrolleras". |
| V30-TID-KÄLLA-02 | Gränsfall | Märkt "Gridex tolkning (D14)", men tidsregeln står ordagrant i H 26B s. 202 (citatet). Granskaren skrev själv "D14 … styr inte raden". Syskonraderna -01, -03 och -08, som har samma D14-sats, är BESLUT (S16-04). |
| V30-TID-KÄLLA-10 | Gränsfall | Samma inkonsekvens med D14-syskonen. |
| V31-KOM-108, V31-KOM-120 | Rätt nivå, märkningsfel | Regeltexten säger "Beslut 2026-12-05 (E30): Gridex tar inte emot Z18 … en mottagen Z15 med E37 tillämpas som upphörande", men grunden säger att ägaren inte har gjort valet. Ägarens E30 (Ä) sade "stoppa automatisk tillståndseffekt tills värdet är verifierat" (S16-05). |
| Övriga 39 | Rätt | Nivån HÄRLEDD och märkningen "Gridex tolkning" stämmer: E1 (avsteget från ägarens text är dokumenterat i BESLUTSTABELL), E26, E27, D10, Svk3, Svk13, Svk23, Svk37, TK-05-LUCKA, V18-Z04L-K02-LUCKA, V15-U-E66-MÄTMETODSSKIFTE, E34-K-BILAT-OTHER-PARTY-LUCKA, R-Z06F-X-012-LUCKA, de 15 raderna om 314-kvittens, Ei2-raderna utan motsägelse med flera. |

Anmärkningar om citaten:

- Fem rader i stickprovet saknar ett ordagrant källcitat: E1, E40, H-7.4.3-05, H-7.5.1-09 och H-7.5.4-01.
- Ytterligare fem har bara ägarens svar eller "härlett ur källan" från beslutstabellen som citat: R-UTILTS-X-007, R-Z03C-X-003, R-Z05L-X-001, R-Z13V-X-001 och V31-KOM-078-LUCKA.
- Sex Ei2-rader citerar exemplet i H §4.1 s. 68 om Z03L med 14 dagar, fast fristen i raden är en annan (S16-06).

### 3. De 87 BESLUT-raderna: är varje rad ägarens eget val?

Ägarens texter jämfördes rad för rad med `svar_2026-12-05.md` (G/Ä/A), `_v4.md`, `agarens_svar_69_v54.csv` och BESLUTSTABELL_v54.

| Utfall | Rader | ID |
|---|---:|---|
| Ägarens val, rätt nivå | 66 | 1a1, 1a2, 1a4, 1a5, D3, D7, D9, D15, E4, E5, E7 (R-UTILTS-531-001), E8 (R-ALLM-X-063), E10, E14, E15, E16, E18, E21, E33, E34, E35, E37, E41, E45, E46, E48, E51, E54, PF-Z18V-324 (sändning i Z18), VF-01, VF-02, VF-04, VF-06, VF-08, VF-10, VF-12, VF-14, de 29 raderna "Ägarens beslut 2026-12-06" (F-008, F-011 ×4, F-012 ×2, F-014, F-016 ×10, F-025 ×2, F-026, F-034 ×3, F-037, F-041, F-057, F-063 ×2) |
| **Inte ägarens val; går emot ägarens text** | **9** | Svk34, E53, CERT-CRL-FEL, T-24, T-21-LUCKA, WD-07, RW-04, RW-04-SVAR, VW-12-SVAR (S16-01) |
| Inkonsekvent mot likadana rader på annan nivå | 9 | E2, E9, E44, Svk12, Z1518-K-F324-E37-Z18, Z18-F324-MODEL, V30-TID-KÄLLA-01, V30-TID-KÄLLA-03, V30-TID-KÄLLA-08 (S16-04) |
| Rubrikrad, inte en regel | 3 | VB-1a2 ("Ombud och gemensam teknisk Ediel-adress"), VB-1a6 ("Kontakter, portalbehörighet …"), V31-TID-05 (regeltext "Z18V") (S16-07) |

Antalen stämmer med INTYG. Det finns 87 BESLUT-rader, 29 av dem är märkta "Ägarens beslut 2026-12-06 (F-nnn)" och resten "Beslut 2026-12-05 (…)". Alla har beslutsmärkning.

### 4. LUCKA (10 rader) och INTYG

**LUCKA:**

- Alla 10 rader stämmer: FT-07-LUCKA, SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, V48-SE-R-DELEGATION, V48-U01, V48-U07-LUCKA, V48-U08, Z04A-FUTURE-ACTOR och Z04A-P27-INJECTION.
- Varje rad hör till en parkerad post: P-06 (1), P-08 (1), P-11 (1), P-12 (6) och P-13 (1). Antalen per post stämmer med tabellen i `PARKERAT_2027_v54.md`, och `luckor_v54.csv` har samma 10 rader.
- Varje grund anger ägarens svar (F-019, F-030, F-044, F-045 eller F-046) och vad som fortfarande saknas.
- Anmärkning: V48-AV-F04-LUCKA har regeltexten "Taket „högst upp till faktiskt uttag“", som är en rubrik.

**INTYG_v54.md:**

| Påstående i INTYG | Utfall |
|---|---|
| Antal per nivå: KÄLLA 31 934, HÄRLEDD 7 661, BESLUT 87, GRIDEX 955, PROV 5 128, INFO 4 519, LUCKA 10; utanför 3 478 | Stämmer med exporten (summa 50 294) |
| 216 rader med "Gridex tolkning 2026-12-06", alla HÄRLEDD; 29 rader med "Ägarens beslut 2026-12-06", alla BESLUT | Stämmer |
| Nivåbyten 802, 212, 7, 2 och 1; 1 076 ändrade rader | Stämmer med `RATTADE_RADER_omg16.tsv` |
| LUCKA bara i P-06, P-08, P-11, P-12 och P-13 | Stämmer |
| "BESLUT används nu bara där ägaren själv har gjort valet" | **Stämmer inte.** Spärrlistans 9 rader (S16-01) och 9 inkonsekventa rader (S16-04) |
| "Raderna om spärrlistan följer ägarens tillfälliga driftval Svk34" | **Stämmer inte.** Ägarens text väljer paus, eller besked innan reservgrenen tas i drift (S16-01) |
| "Gridex tolkning (216 rader): valet står varken entydigt i källan eller i ägarens svar" | **Stämmer inte för alla.** Svk20 (F-063), E40 (G) och V30-TID-KÄLLA-02 (källan uttrycklig) |
| "för 4 rader (E1, EIFS26-8-05, N27-04, H-7.5.1-09) … bara källhänvisning" | **Underskattat.** Bland de 1 014 omklassade raderna saknar 41 ett ordagrant källcitat som finns i källtexterna: 3 KÄLLA och 38 HÄRLEDD (S16-06) |
| "ingen KÄLLA- eller HÄRLEDD-rad säger 'enligt ägarens beslut'" | Stämmer bokstavligt, men 24 av de 212 HÄRLEDD-raderna säger "Beslut 2026-12-05 (X):" i regeltexten om ett val som grunden säger att ägaren inte har gjort (S16-05) |
| Eget stickprov 0 fel av 40 | Kontrollerades inte rad för rad. Inga av raderna med fel i denna granskning ingår i `STICKPROV_omg16.tsv` |
| "Två granskare gick igenom alla 1 092 BESLUT-rader" | Stämmer, men de gick igenom var sin halva (546 + 546) utan överlapp, så ingen överensstämmelse mellan granskarna har mätts (S16-04) |

## Fynd

### S16-01 (allvarligt): Spärrlisteraderna är märkta som ägarens val men säger emot ägarens text

- **Berörda rader:** Svk34, E53, CERT-CRL-FEL, T-24, T-21-LUCKA, WD-07, RW-04, RW-04-SVAR och VW-12-SVAR. Det är exakt de 9 rader som omgång 16 flyttade KÄLLA → BESLUT (2) och HÄRLEDD → BESLUT (7).
- **Vad raderna säger:** "Gridex följer T enligt ägarens tillfälliga driftval Svk34 (Beslut 2026-12-05) tills rättelsen R-11 är besvarad". Enligt raderna används alltså en utgången CRL och klartext med larm.
- **Vad ägaren skrev:**
  - `svar_2026-12-05.md`, Svk 34: "Vid utgången CRL eller när verifierbar spärrinformation saknas, pausa certifikatberoende sändning och larma tills Svk förtydligat T Bilaga A.3.2.1 mot certifikatpolicyn v5 §4.4.7."
  - Samma fil, E53 (A): "Saknat nödvändigt certifikat eller otillräcklig spärrkontroll pausar sändningen och larmar. … Undantag med utgången CRL eller okrypterat meddelande kräver uttryckligt profilbesked och dokumenterat driftval."
  - `svar_2026-12-05_v4.md`, E53: "Inhämta tillämpligt besked för kombinationen innan drift av den berörda reservgrenen." Svk 34 där: "Källkonflikt i aktuellt original", utan något val.
  - F-065 (2026-12-06): dokumenten fastställer inte vilken regel som har företräde. Svaret innehåller inget val.
- **Vem som valde T:** Valet att följa T gjordes av kontrollen och inte av ägaren. `avvikelser_i_svaren.md` (E53: "STÄMMER INTE … För in: följ T A.3.2.1") och BESLUTSTABELL Svk34 ("Källan gäller: svarets byggbeslut att pausa är strängare än T") ersatte ägarens val med T. Statusen "TILLFÄLLIGT DRIFTVAL – ÖPPEN" är beslutstabellens status, inte ägarens ord.
- **Varför valet inte håller:** Ägarens metaregel "där svaret avviker från källan gäller källan" avgör inte saken. Pausen följer CP-SVK §4.4.7 c, så källorna går isär och ingen av dem gäller ensam.
- **Konsekvens:** Gridex skulle ta en reservgren i drift (utgången CRL och klartext) som ägarens senaste text säger att man ska vänta med tills ett besked finns. Märkningen BESLUT döljer att detta inte är ägarens val. Slutgranskningen av omgång 15 utgick från beslutstabellens status och prövade inte ägarens text.
- **Rättelse:** Se R1.

### S16-02 (fel i HÄRLEDD): Fem frister säger emot sig själva om helgflytt

- **Berörda rader:** R-Z04D-X-001, R-Z05L-X-001, R-Z06F-X-010, R-Z08H-226-001 och R-ALLM-X-044. Alla fem finns bland de 212, och fyra av dem kom med i stickprovet.
- **Motsägelsen:** Raderna säger både "Beslut 2026-12-05 (Ei2, härlett): … infaller sista dagen … på lördag, söndag … får åtgärden vidtas nästa vardag (2 §); motpartens åtgärd godtas då nästa vardag" och "Helgflytt: nej — branschregel i handboken, inte lag".
- **Varför Ei2-meningen inte gäller här:** Ei2 gäller frister i EIFS 2025:1 (lag 1930:173). Fristerna i dessa rader kommer ur handboken, så Ei2-meningen ska inte stå där.
- **Granskarna hade sett felet:** Granskare A skrev om R-Z04D-X-001: "anger samtidigt 'Helgflytt: nej', vilket säger emot Ei2-meningen". Omgång 16 bytte bara nivå och märkning.
- **Konsekvens:** En utvecklare får två motsatta regler för samma frist.
- **Rättelse:** Se R2.

### S16-03 (fel i HÄRLEDD): Svk20 säger "ägaren har inte gjort valet" fast F-063 är ägarens val

- **Vad raden säger:** Svk20 säger "Z03 i en mottagen begäran (Z13S) är tillåten och avvisas inte". Granskarens kommentar lyder "Stämmer med ägarens senare svar F-063".
- **Ägarens val:** F-063 innehåller valet ("behandla CAV+Z03 som begärans instruktion för nätägarens val"). Kontrollen av svaret kallar det ägarens tolkning, och SENERGI-K-Z13S-Z03 och V48-U02 är BESLUT med "Ägarens beslut 2026-12-06 (F-063)".
- **Följd:** Enligt omgång 16:s egen regel ska Z03-delen vara BESLUT (F-063).
- **Fler rader med samma brist:** Ytterligare sju HÄRLEDD-rader utanför omgång 16 har "ägarens beslut 2026-12-06 F-063" i grunden (FK-P27-PF-Z14S-217, FT-16, P27-E2SE7A-Z13S-217-SG8-1/-N, Z13S-F-217, V48-PRO-F217 och P27-PF-Z13S-217). Det strider mot principen att HÄRLEDD inte är ägarens val.

### S16-04 (process): Granskare A och B har klassat likadana rader olika

Granskarna gick igenom var sin halva. A behöll 18 rader som BESLUT och B behöll 48. A utgick oftast från `svar_2026-12-05_v4.md` och B från `svar_2026-12-05.md` (G/Ä). Ingen rad granskades av båda, och omgång 16 harmoniserade bara F-011 och F-016. Följande par har samma sakinnehåll eller samma ägarpunkt men olika nivå:

| Ägarpunkt | BESLUT (oftast B) | HÄRLEDD "ägaren har inte gjort valet" (oftast A) |
|---|---|---|
| E40 och E44, internt larm godkänt med G i samma svar | E44 | E40 |
| E9, korrelationskö och 42/226 | E9 | RT-11, Z05C-ORDER-DEDUP |
| E26, Z02 mot Z01 | Svk12 (B hänvisar till "Ägarens E26 (G)") | E26 |
| E30, identisk regeltext | Z1518-K-F324-E37-Z18, Z18-F324-MODEL | SENERGI-K-Z18-E37, SENERGI-R-Z18-E37, V31-KOM-096/-102/-108/-114/-120, V48-PRO-Z18-E37 |
| D14, samma D14-sats i syskonrader | V30-TID-KÄLLA-01, -03, -08, V31-TID-05 | V30-TID-KÄLLA-02, -04, -05, -07, -09, -10, R-Z13V-X-001 |
| E2 | E2 | (122 KÄLLA-rader säger att "Beslutet E2 … är härlett ur källan …, inte valt av ägaren") |

Rättelse: Se R4.

### S16-05 (märkning): 24 HÄRLEDD-rader säger fortfarande "Beslut 2026-12-05 (X):" i regeltexten

Bland de 212 raderna har 24 en regeltext med "Beslut 2026-12-05 (E30|E19|E17|E9|D12|D14; GOV-05|Svk39|Q-D-03):" utan "härlett", fast grunden säger att ägaren inte har gjort valet. Exempel:

- V31-KOM-096/-102/-108/-114/-120, SENERGI-K-Z18-E37 och V48-PRO-Z18-E37 (E30). Här går texten dessutom emot ägarens E30 (Ä).
- ES-10, FT-15, REV3-FLOW-05, R-Z15C-327-002 och -003 (E19).
- V34-AK-F502-F223 (E17), RT-11 (E9), SYS-13 (D12), H-7.5.1-09 (Svk39) och V30-TID-KÄLLA-02/-04/-05/-07/-09/-10 (D14).

Kontrollen i KONTROLL_v54.md söker bara efter "enligt ägarens beslut" och fångar inte detta.

### S16-06 (citat): Fler rader än INTYG anger saknar ordagrant källcitat

- **Rader utan verifierbart citat:** Bland de 1 014 omklassade raderna saknar 41 ett citat som finns i källtexterna. Det är 3 KÄLLA-rader (EIFS26-8-05, N27-04 och VF-05) och 38 HÄRLEDD-rader, bland dem D4, E1, E6, E22, E38, E40, FT-17-LUCKA, H-7.4.3-05, H-7.5.1-09, H-7.5.4-01/-03, L654Q-EXAKT, R-ALLM-X-044, R-UTILTS-X-007, R-Z01-X-002-LUCKA, R-Z03C-X-003, R-Z04A-X-001, R-Z04L-X-001, R-Z05L-X-001, R-Z09B-X-002, R-Z09D-X-003, R-Z09F-216-002, R-Z13V-X-001, RT-05, RT-11, Svk26, Svk28, V22-TID-20, V24-TID-08, V28-FRIST-07, V30-TID-KÄLLA-04/-07/-09/-11, V31-KOM-076, V31-KOM-078-LUCKA, Z1314-K-TRANS-SWAPPED och Z1518-K-F226-ORIGINAL-NOTFOUND.
- **Vad dessa rader har i stället:** Citatet är antingen en ren sidhänvisning ("Elmarknadshandboken s. 166"), beslutstabellens ord "härlett ur källan" eller ett utdrag ur ägarens svar.
- **Generiskt citat:** 15 av de 212 raderna (24 i hela matrisen) citerar exemplet i H §4.1 s. 68 om Z03L med 14 dagar för en annan frist, till exempel 40 dagar för Z09F eller 3 dagar för Z04L. Citatet belägger då inte radens egen frist.

### S16-07 (mindre): Rubrikrader och regelfragment

- VB-1a2, VB-1a6 och V31-TID-05 är BESLUT men har bara en rubrik som regeltext.
- P-36 (KÄLLA) och V48-AV-F04-LUCKA har fragment som regeltext.

## Rättelser innan matrisen kan godkännas

1. **R1 (S16-01).** Ta bort "ägarens tillfälliga driftval Svk34" i de 9 raderna. Välj sedan ett av två sätt:
   - (a) För in ägarens egen text som BESLUT: utgången CRL eller saknat certifikat pausar sändningen med larm tills Svk har gett besked, enligt E53 och Svk 34 i båda versionerna.
   - (b) Gör raderna till HÄRLEDD med "Gridex tolkning 2026-12-06 (F-065)". Ta inte reservgrenen i drift förrän ägaren uttryckligen har valt T.

   Lägg frågan i FRAGOR_NU_v54.md och rätta INTYG, RATTELSER_TILL_EDIEL_v54.md (R-11) och PARKERAT_2027_v54.md på samma sätt.
2. **R2 (S16-02).** Stryk Ei2-meningen i de fem raderna där fristen är en branschregel ur handboken, eller ändra "Helgflytt: nej" om fristen faktiskt står i EIFS.
3. **R3 (S16-03).** Gör Svk20 till BESLUT (F-063), åtminstone Z03-delen. Rätta grunden "ägarens beslut 2026-12-06 F-063" i de sju HÄRLEDD-raderna, eller gör dem till BESLUT.
4. **R4 (S16-04).** Bestäm vilken ägartext som är ägarens beslut 2026-12-05: `svar_2026-12-05.md` med G/Ä/A eller `_v4.md`. Harmonisera sedan paren i tabellen i S16-04, totalt cirka 30 rader. Låt en granskare läsa båda halvorna för de punkter där A och B har bedömt olika.
5. **R5 (S16-05).** I de 24 regeltexterna: ersätt "Beslut 2026-12-05 (X):" med "(härlett)" eller "Gridex tolkning", eller stryk märkningen. Utöka kontrollen till att fånga "Beslut 2026-12-05 (" utan "härlett" i KÄLLA- och HÄRLEDD-rader.
6. **R6 (INTYG).** Rätta i INTYG:
   - meningen om spärrlistan och "BESLUT används nu bara där ägaren själv har gjort valet",
   - antalet rader med bara källhänvisning (41 bland de omklassade, inte 4),
   - beskrivningen av granskningen (två disjunkta halvor utan överlapp).
7. **Inte blockerande.** Gör rubrikraderna till INFO, rätta P-36, citera Bilaga 4 s. 122 i de 115 raderna om helavvisning vid 314-fel och byt det generiska Z03L-citatet mot radens egen frist.

**Ny kontroll efter R1–R6:**

- Läs om alla 212 HÄRLEDD-rader maskinellt för felklasserna S16-02, S16-03 och S16-05.
- Dra ett nytt stickprov om 50 HÄRLEDD-rader.
- Läs om alla 87 BESLUT-rader mot den ägartext som R4 fastställer.

## Bilaga: stickprovens ID (random.Random(20261217))

**KÄLLA (100):** E24, EDI-D-075, EIFS-D-07-09-004, EIFS-D-11-13-001, EIFS-D-11-18-009, EIFS-D-12-08-002, Ei4, FK-P27-PF-Z01L-207, FK-P27-PF-Z02L-311, FK-P27-PF-Z02L-312, FK-P27-PF-Z02L-313, FK-P27-PF-Z03C-208, FK-P27-PF-Z03L-207, FK-P27-PF-Z03L-208, FK-P27-PF-Z04-Z25-311, FK-P27-PF-Z04-Z25-313, FK-P27-PF-Z04A-207, FK-P27-PF-Z04D-313, FK-P27-PF-Z04L-311, FK-P27-PF-Z04LK-313, FK-P27-PF-Z05C-207, FK-P27-PF-Z10M-207, FK-P27-PF-Z13S-312, FK-P27-PF-Z13S-313, FK-P27-PF-Z13VH-207, FK-P27-PF-Z14N-208, FK-P27-PF-Z14S-208, FK-P27-PF-Z15C-311, FK-P27-PF-Z18S-208, FK-P27-PF-Z18S-313, FK-P27-PF-Z18V-311, FK-P27-PF-Z18V-312, FK-PF-Z01LK-207, FK-PF-Z02L-311, FK-PF-Z02L-312, FK-PF-Z03-Z25-313, FK-PF-Z03C-313, FK-PF-Z03LK-311, FK-PF-Z04A-311, FK-PF-Z04LK-311, FK-PF-Z05-Z25-312, FK-PF-Z05-Z25-314, FK-PF-Z05LK-311, FK-PF-Z06G-311, FK-PF-Z08H-208, FK-PF-Z08H-314, FK-PF-Z08LK-312, FK-PF-Z09D-314, FK-PF-Z09E-207, FK-PF-Z09E-311, FK-PF-Z09F-314, FK-PF-Z09G-208, FK-PF-Z09G-311, FK-PF-Z14N-208, FK-PF-Z15C-207, FK-PF-Z15V-207, FK-PF-Z15V-208, FK-U-F-054-1-04/E31, FK-U-F-066-1-07/ERR, FK-U-F-067-1-13/ERR, P-36, P26-E2SE6A-Z01L-314-SG8-1, P26-E2SE6A-Z01LK-314-SG8-N, P26-E2SE6A-Z02L-314-SG8-N, P26-E2SE6A-Z03C-314-SG8-1, P26-E2SE6A-Z03L-314-SG8-N, P26-E2SE6A-Z04C-314-REG2PLUS, P26-E2SE6A-Z05LK-314-SG8-N, P26-E2SE6A-Z06E-DÖD-314-SG8-N, P26-E2SE6A-Z09B-314-SG8-1, P26-E2SE6A-Z09D-start-314-SG8-1, P26-E2SE6A-Z13VH-314-SG8-1, P26-E2SE6A-Z14N-314-SG8-N, P26-E2SE6A-Z14V-314-SG8-N, P26-E2SE6A-Z14VH-314-SG8-N, P26-E2SE6A-Z15C-314-SG8-N, P26-E2SE6A-Z15V-314-SG8-1, P26-E2SE6A-Z18V-314-SG8-N, P27-E2SE7A-Z03LK-314-SG8-1, P27-E2SE7A-Z04L-314-REG1, P27-E2SE7A-Z09B-314-SG8-1, P27-E2SE7A-Z09D-slut-314-SG8-1, P27-E2SE7A-Z09F-314-SG8-N, P27-E2SE7A-Z13S-314-SG8-1, P27-E2SE7A-Z14N-314-SG8-N, PF-Z01L-312, PF-Z02LK-314, PF-Z03-Z25-312, PF-Z04A-314, PF-Z05L-312, PF-Z06G-314, PF-Z08H-314, PF-Z08LK-314, PF-Z09E-312, PF-Z09E-314, PF-Z13V-314, PF-Z14N-314, PF-Z15VH-312, Svk40, Z14VH-F-227.

**HÄRLEDD (50):** D10, E1, E26, E27, E34-K-BILAT-OTHER-PARTY-LUCKA, E40, E49, H-7.4.3-05, H-7.5.1-09, H-7.5.4-01, H-7.5.4-02, R-UTILTS-X-007, R-Z03C-X-003, R-Z04D-X-001, R-Z04L-X-002, R-Z05L-X-001, R-Z06F-X-010, R-Z06F-X-012-LUCKA, R-Z08H-226-001, R-Z09D-X-002, R-Z09F-216-001, R-Z13V-X-001, Svk13, Svk20, Svk23, Svk3, Svk37, TK-05-LUCKA, V15-U-E66-MÄTMETODSSKIFTE, V18-Z04L-K02-LUCKA, V30-TID-KÄLLA-02, V30-TID-KÄLLA-10, V31-AK-Z15V-SEQ-DUB, V31-AK-Z15VH-SEQ-DUB, V31-AK-Z15VH-SEQ-LUCKA, V31-AK-Z18V-SEQ-START, V31-KOM-074, V31-KOM-078-LUCKA, V31-KOM-108, V31-KOM-120, V32-AK-Z03-Z25-F314-ORDNING, V32-AK-Z04A-F314-LUCKA, V32-AK-Z05-Z25-F314-START, V34-AK-F502-F223, Z03C-Z04C-K-SEQ-GAP, Z03L-LK-K-F314-GAP, Z05C-K-314-START, Z05C-ORDER-DEDUP, Z14S-F-227, Z18S-F-227.
