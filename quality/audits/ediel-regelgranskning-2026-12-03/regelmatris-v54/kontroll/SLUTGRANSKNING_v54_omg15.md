# Slutgranskning av byggmatris v54, omgång 15

Oberoende slutgranskning 2026-12-06. Granskaren har inte gjort någon av ändringarna i omgång 15. Inga filer utom den här har ändrats.

## Utlåtande: GODKÄND MED RÄTTELSER

Stickproven från hela matrisen håller gränserna:

- **KÄLLA:** 1 fel av 100, alltså 1,0 % (95 % KI 0,03–5,4 %). Gränsen är 2 %.
- **HÄRLEDD:** 1 fel av 50, alltså 2,0 % (95 % KI 0,05–10,6 %). Gränsen är 3 %.

Båda punktskattningarna ligger under gränserna. Stickprovens storlek räcker inte för att statistiskt visa att felandelen för hela matrisen ligger under gränserna.

Bland de 84 rader som infördes i omgång 15 har **8 rader fel nivå**:

| Nivå | Rader med fel nivå |
|---|---:|
| KÄLLA | 1 av 6 |
| HÄRLEDD | 7 av 21 |
| BESLUT | 0 av 57 |

Dessutom är beslutsmärkningen i BESLUT-raderna ofta missvisande. Märkningen "enligt ägarens beslut" står också vid kodval som ägaren inte har gjort. I två rader står den vid ett val som går emot ägarens text (S15-04). Felen i de två stickproven, Svk34 och Svk38, beror på att två av ägarens svar (F-065 och F-018) inte har förts vidare till rader utanför de 84.

Rättelserna i avsnitt 7 är avgränsade. De gäller ungefär 60 rader och några meningar i INTYG och KONTROLL. Matrisen kan användas för bygget. Rättelserna R1–R6 ska göras innan raderna i S15-01–S15-05 används som facit.

## Underlag och metod

| Underlag | SHA-256 |
|---|---|
| `regler_v54.jsonl.gz` (50 294 rader, samma innehåll som i commit ef2245f5) | 8bf3f81b69029ddea698e2e3cee42bd182d0d6226e29a95ed5ed522aa4e45ba5 |
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` | 5ce124fae4dc88f8af8fbd17e899a87f05fb61a06efbdbea1eb9b3a5530881e1 |
| `INTYG_v54.md` | cb73e73807654a2c7414d57941532176e68d7201bfa4f463989be6dcd9817bf7 |
| `../beslut/agarens_svar_69_v54.md` | 14df1cd113307d39ed5051d99ee89d498deb7cec03df500be511af20d28a9a2c |
| `kontroll/KONTROLL_AGARSVAR_omg15.tsv` | f03bb34dee46609b8dbf58cb9d10a0c7749a0ddc1f1e1ad0ea7b40be440705e8 |

**Kontrollen av svaren.** Arbetskopiorna kontroll_agarsvar_1–3 är tillsammans identiska med `kontroll/KONTROLL_AGARSVAR_omg15.tsv`: 69 rader, jämförda rad för rad.

**Arbetsboken och exporten.** Exporten jämfördes med arbetsboken för sex rader: P-35, T-24, FP-04-LUCKA, Svk34, Svk38 och R-S07-530a-001. Säkerheten och ID:t stämmer i alla sex.

**Omgång 14.** Läget före omgång 15 är exporten i commit ab167161. Läget efter omgång 13 är commit ac528d55.

**Källorna.** Källtexterna är textutdrag av originalen: PRODAT 26.A r4 och 27.A r1, UTILTS 25-A-5, T 24.A r6 och r7, APERAK 05.B.5, Elmarknadshandboken 26B, EIFS 2025:1, CP-SVK v5, TGT 6.0.6, AGT, exempelsamlingarna, EDI-avtalen 2016 och 2026, SFS 2026:1281, 1282 och 1522, EU 2026/855, prop. 2025/26:240 och SFS 2026:1788.

**Citat.** Varje citat söktes maskinellt, med normaliserat blanksteg och normaliserade citattecken, i dessa källtexter. Citat som inte hittades maskinellt lästes manuellt mot sidan.

**Stickprov.** Stickproven drogs med Python `random.Random(20261206)`: 100 rader ur alla 31 135 KÄLLA-rader och 50 ur alla 7 455 HÄRLEDD-rader. Rad-ID:n står i bilagan.

## 1. De 84 införda raderna

### 1.1 Räkning och nivåbyten

Från omgång 14 till omgång 15 bytte 86 rader nivå:

| Från | Till | Rader |
|---|---|---:|
| LUCKA | BESLUT | 57 |
| LUCKA | HÄRLEDD | 18 |
| LUCKA | KÄLLA | 6 |
| GRIDEX | HÄRLEDD | 3 |
| HÄRLEDD | BESLUT (K-12) | 2 |

**De 84 införda raderna.** De 84 raderna i `AGARSVAR_INFORDA_omg15.tsv` finns alla i exporten:

| Nivå | Rader |
|---|---:|
| BESLUT | 57 |
| HÄRLEDD | 21 |
| KÄLLA | 6 |

**Nivåsummor.** Nivåsummorna i INTYG stämmer med exporten och metadatafilen:

| Nivå | Rader |
|---|---:|
| KÄLLA | 31 135 |
| HÄRLEDD | 7 455 |
| BESLUT | 1 092 |
| GRIDEX | 955 |
| PROV | 5 128 |
| INFO | 4 519 |
| LUCKA | 10 |
| UTANFÖR | 3 478 |

**Andra uppgifter.** Uppgiften att "34 av BESLUT-raderna hör till frågor med uttrycklig källa" stämmer:

| Fråga | BESLUT-rader |
|---|---:|
| F-001 | 4 |
| F-007 | 1 |
| F-009 | 1 |
| F-010 | 4 |
| F-012 | 2 |
| F-014 | 6 |
| F-016 | 10 |
| F-026 | 1 |
| F-032 | 1 |
| F-043 | 3 |
| F-057 | 1 |
| **Summa** | **34** |

Alla frågor som kontrollen bedömt som Gridex tolkning har bara BESLUT-rader. Ingen av de 84 raderna har kvar "Återstår" eller annan lucktext i regel, förväntat beteende eller testfall.

**Citat.** Citaten i de 84 raderna hittades i källtexterna, med fyra undantag. Citaten ur Ei:s "Frågor och svar om elmätning" (F-047), Edielportalens avtalssida (F-038), ENTSO-E/EU DSO Guidance (F-016) och ett citat ur Energiföretagens nyhet (F-011) finns inte lokalt och kunde inte verifieras här (avsnitt 6).

### 1.2 Bedömning per fråga

| Frågor | Rader | Bedömning |
|---|---:|---|
| F-001, F-004, F-005, F-007–F-011, F-022, F-025, F-026, F-028, F-029, F-032, F-034, F-041, F-043, F-057 (V47) | BESLUT | Nivån är rätt. Kodvalen är inte källregler och står som BESLUT. Märkningen är missvisande, se S15-04. |
| F-006 (DELVIS) | 4 BESLUT | Nivån är rätt. DELVIS-rättelsen är gjord: anvisningskontrollen omfattar enligt U s. 107 bara obligatoriska fält och korrekta koder, och kvittensnivån står som Gridex val. Valen av A904 (311, 223 och 508) är märkta som ägarens beslut, men ägaren har inte gjort dem (S15-04). |
| F-012 | 3 HÄRLEDD, 2 BESLUT | Rätt. Övergångsfallet för Z18V före bytet står bara i de två BESLUT-raderna. |
| F-014 | 6 BESLUT, 1 HÄRLEDD (V48-U11) | Rätt. Svaret på A75, DTM+693 och Z15C vid återtag är Gridex val, och V48-U11 följer entydigt av fält 223. |
| F-015 | 1 BESLUT | Nivån är rätt, men märkningen motsäger ägarens svar (S15-04). |
| F-016 | 10 BESLUT | Nivån är rätt. Löpande tid över helg står i ägarens svar. Regeln om 24 timmar för Z03L mottagen 2026-12-31 och för Z04LK är kontrollens rekommendation, inte ägarens beslut (S15-04). |
| F-017 | 2 KÄLLA | Rätt. Citaten ur P 27.A s. 75–76 och 125 och ur EIFS 12 kap. 8 och 11 §§ är verifierade. |
| F-019 (Ö-03), F-021, F-031, F-036, F-038, F-042, F-047, F-049, F-051, F-054, F-069 | HÄRLEDD eller KÄLLA | Rätt. Lagtexterna, propositionen, katalograderna och vägledningen är verifierade. VS-4306 skriver nu "vid fel i kommunikationen", så kontrollens anmärkning om §10.1.5 är rättad. |
| F-037 (DELVIS) | 1 BESLUT | Nivån är rätt och DELVIS-rättelsen är gjord: APERAK-svarets UNB följer bilaga 4 s. 122. Raden kallar CONTRL-valet "enligt ägarens beslut", men ägaren skrev "Gissa ingen BPI" (S15-04). |
| F-039 (DELVIS) | 1 KÄLLA | **Fel nivå** (S15-01). |
| F-057 (V37-L654Q-REPORT) | 1 KÄLLA | Rätt. |
| F-062 | 4 HÄRLEDD | **Fel nivå och fel spårning** för S07-delen (S15-03). |
| F-065 | 3 HÄRLEDD | **Fel nivå** (S15-02). |

### 1.3 Fynd i de införda raderna

#### S15-01 (KÄLLA, fel nivå): FP-04-LUCKA

Raden lyder: "Saknat BGM/1004 … är ett syntaxfel: negativt CONTRL sänds. Inget APERAK sänds."

Källorna går isär:

- TGT 6.0.6 testfall 1.5.1 (s. 47) och 4.5.1 (s. 67) visar BGM/1004 som saknas bara tillsammans med fel antal segment i UNT.
- T 24.A §2.1.2 begränsar CONTRL till UNSM-syntaxen, där C106/1004 är villkorat.

Kontrollens regel för F-039 säger att källorna är oeniga, att Gridex bör klara båda vägarna och att frågan bör ställas till Svenska kraftnät. KONTROLL_AGARSVAR kallar konflikten olöst. Raden anger ändå en avgjord regel som KÄLLA och nämner inte konflikten.

**Rättelse:** Gör raden till BESLUT, med Gridex val enligt TGT (negativt CONTRL) och källkonflikten angiven. Ett alternativ är HÄRLEDD med rättelsepost och en not om konflikten.

#### S15-02 (HÄRLEDD, fel nivå): T-21-LUCKA, T-24 och WD-07

Raderna säger att matrisen följer T för utgående S/MIME, och grunden säger "som svaret anger". Men ägaren skriver i F-065 att dokumenten inte fastställer vilken regel som har företräde vid CRL-avbrott, och kontrollen säger att ingen källa avgör företrädet.

LUCKLISTA.md anger regeln för rättelseposter: "BESLUT när ett beslut i Beslut 2026-12-05 avgör läsningen". Raderna har rättelseposten K-14, och läsningen avgörs av ägarens tillfälliga driftval Svk34 i BESLUTSTABELL_v54. WD-07 anger dessutom regeln om föregående CRL utan förbehållet i CP-SVK.

**Rättelse:** Gör raderna till BESLUT med hänvisning till Svk34 och R-11, och stryk "som svaret anger". Samma variant finns utanför de 84 raderna, se S15-05.

#### S15-03 (HÄRLEDD, spårning och nivå): R-S07-530a-001, V43-I02, V47-I02-LUCKA och V36-WIRE-K06

Raderna säger att matrisen följer fälttabellen s. 59 även för S07, och grunden säger "som svaret anger". Ägaren skriver i F-062 att inget S07-exempel avgör företrädet, och tillämpningen i svaret är "Stöd fältet för E30 och E66. Dokumentera den motstridiga S07-noten". Valet för S07 är alltså varken entydigt eller ägarens.

**Rättelse:** Dela raderna. E30- och E66-delen står kvar som HÄRLEDD. S07-delen blir BESLUT, eller öppen med R-08, och får en uttrycklig läsning. Rätta grunden.

#### S15-04 (BESLUT, missvisande beslutsmärkning, systematiskt)

Ägarens svar är faktasvar. Där källan saknar kod skriver ägaren oftast bara det under "Källans omfattning". Kodvalen i BESLUT-raderna kommer i stället från kontrollens fält `regel_att_infora` eller från omgång 14:s tillfälliga val. Ändå står "Ägarens beslut 2026-12-06 (F-nnn)" och "enligt ägarens beslut" i raderna.

I två rader motsäger märkningen ägarens text:

- **Z1518-K-F226-ORIGINAL-NOTFOUND:** raden säger "Källan har ingen kod för en okänd LI. Enligt ägarens beslut … ERC 42 och A904 226". Ägaren skriver att 42/226 gäller när fält 226 bevisligen har fel värde, och att det är "en annan situation än en LI som inte går att hitta alls".
- **KRAV-7E88640-LUCKA:** raden säger att CONTRL ska ha samma 0026-kod som APERAK-svaret, "enligt ägarens beslut, rättat efter kontrollen". Ägaren skrev "Gissa ingen BPI".

I dessa rader står kodvalet inte i ägarens svar:

| Rader | Kodval | Ursprung |
|---|---|---|
| FP-07-LUCKA | A904 202 | Varken i svaret eller i kontrollen |
| V15-U-E66-* och Svk30-LUCKA | A904 311, 223 och 508 | Kontrollen |
| AP-UTILTS-A509 | A509 utelämnas | Det tillfälliga valet i omgång 14 var det motsatta |
| De tio F-016-raderna | 24 timmar för Z03L mottagen 2026-12-31 och för Z04LK, märkt "ägarens beslut (F-018)" | Kontrollen säger "Gridex beslut, med rekommendationen att tillämpa 24 h". Ägaren skriver "Redovisa … som övergångsfall". |

Nivån BESLUT är rätt i alla dessa rader. Felet ligger i spårbarheten.

**Rättelse:** Skriv "Gridex beslut enligt kontrollen av ägarens svar F-nnn" där valet inte står i svaret. Ett alternativ är att låta ägaren bekräfta listan över kodval, en rad per fråga. Z1518-K-F226-ORIGINAL-NOTFOUND och KRAV-7E88640-LUCKA ska rättas i båda fallen.

### 1.4 DELVIS-rättelserna och hänvisningarna

**F-006 och F-037:** rättade i raderna, se tabellen i 1.2.

**F-039:** rättad i raden, men till en för stark nivå (S15-01).

**F-040:** klass D, utan aktiva rader. Rättelsen står i `AGARSVAR_INFORDA_omg15.tsv`.

**F-055 och F-064:** rättade i `RATTELSER_TILL_EDIEL_v54.md`:

- R-01 rad 20: T 24.A r7 §2.2 och APERAK 05.B.5 §3.2.
- R-10 rad 85: §3.3 s. 94.

**§3.5 → §3.3:** Ingen av de 84 raderna hänvisar till §3.5 för ERC- eller A903-tabellerna. De sex förekomsterna av §3.5 (i V32-S-01-LUCKA, BD-01-LUCKA och MC-14-LUCKA) gäller segmentbeskrivningar och är korrekta. Grunden i F-010, F-011, F-015, F-022, F-025, F-026, F-028 och F-029 anger §3.3.

**H §4.2.2 (F-035):** Frågans rader ligger i arkivet. Rättelsen står bara i `AGARSVAR_INFORDA_omg15.tsv`, och ingen aktiv rad hänvisar till §4.2.3 för regeln om Z09B och APERAK. Uppgiften i INTYG att hänvisningen "är rättad" stämmer därför bara i den meningen.

## 2. Stängda frågor och parkerade poster

| Kontroll | Utfall |
|---|---|
| Status i `AGARSVAR_INFORDA_omg15.tsv` | Besvarad 35, brev (R-01–R-15) 15, besvarad med raderna i arkivet 8, klass D 6, parkerad 5. Stängda: 35 + 15 + 8 + 6 = **64**. |
| Parkerade poster | **5:** P-06 (F-019), P-08 (F-030), P-11 (F-044), P-12 (F-045) och P-13 (F-046). Tillsammans har de 10 LUCKA-rader: 1 + 1 + 1 + 6 + 1. PARKERAT_2027 redovisar 5 parkerade och 10 besvarade poster. |
| `FRAGOR_NU_v54.md` och `fragor_nu_v54.csv` | 0 obesvarade. CSV-filen har BOM och bara rubrikraden. |
| `RATTELSER_TILL_EDIEL_v54.md` | 15 poster i brevform. |
| Säkerhetsgrund för LUCKA | Alla 10 LUCKA-rader börjar med "2027, parkerad (P-nn)". Inga rader pekar längre på N- eller R-poster. |

**Anmärkningar:**

- F-062 och F-065 är formellt stängda men i sak avgjorda av Gridex (S15-02 och S15-03).
- F-018 (P-05) är stängd, men 33 KÄLLA- och HÄRLEDD-rader säger fortfarande att "skillnaden står som fråga i frågefilen (F-018)" (S15-05).

## 3. Stickprov från hela matrisen

### KÄLLA: 1 fel av 100

**Maskinell citatkontroll.** 80 citat hittades i sin helhet och 12 delvis. 8 hittades inte, eftersom tabellcellerna i källtexterna har en annan layout än citaten. Alla 20 lästes manuellt mot statustabellen eller sidan och stämmer, till exempel D/R/O-kolumnen för respektive undertyp, U s. 113 för C106 och EIFS 11 kap. s. 22.

**Fel: Svk34.** Raden ligger i fliken Beslut 2026-12-05 och lyder "T Bilaga A.3.2.1 följs … CP-SVK §4.4.7 c … mildras av att användning då sker på förlitande parts egen risk". Det är ägarens tillfälliga driftval: Svk34 har statusen "TILLFÄLLIGT DRIFTVAL – ÖPPEN" i BESLUTSTABELL_v54. Det avgör en källkonflikt som ägaren i F-065 säger är olöst. Nivån ska vara BESLUT.

**Anmärkningar, ej räknade som fel.** Raderna är sakligt riktiga. INTYG redovisar detta som en känd restklass (S11-07) som inte intygas:

- V48-UTILTS-R04, CERT-CRL-FORCERAD och REG17-01-105 har Gridex-satser i regeltexten.
- Z02L-F-Elanvändare, V36-AK-ERR-RETURN och FK-P27-PF-Z15VH-NAD-IV har svaga citat.

### HÄRLEDD: 1 fel av 50

**Maskinell citatkontroll.** 41 citat hittades i sin helhet, 3 delvis och 6 inte maskinellt. Alla lästes manuellt och stämmer, bland annat H 26B §11.4.3 ("Z15 skall skickas dagen efter") och P 27.A exemplet för Z09F (E2SE7A, 20271001, 20271015, E64, Z04 och UNT 16).

**Fel: Svk38.** Raden lyder: "Från 2026-12-31 … ska Z04L sändas inom 24 timmar". Ägaren skriver i F-018 att det svenska branschbeskedet om Z04L gäller från 2027-01-01, och att Z03L mottagen 2026-12-31 är ett övergångsfall utan publicerad regel. Omgång 15 för in samma fall som BESLUT i F-016-raderna. Svk38 står kvar som HÄRLEDD, och grunden säger fortfarande att frågan F-018 är öppen.

**Anmärkningar, ej räknade som fel:**

- GA7-06, RP-02 och V30-DGI-27 har Gridex-formuleringar (S11-07).
- Z08-H-NO-NEW-SUPPLIER saknar slutdatum, fast den beskriver anvisning med Z04A, som ändras 2027-07-01 enligt F-019 och F-041.

## 4. De 10 kvarvarande LUCKA-raderna

Alla 10 hör till en parkerad post, har exakt ett ID i `lucka` och har en grund som beskriver ägarens svar och vad som fortfarande saknas. Det stämmer mot svaren F-019, F-030, F-044, F-045 och F-046. Ingen LUCKA-rad finns utanför P-06, P-08, P-11, P-12 och P-13.

**Anmärkningar:**

- **V48-AV-R02:** raden är skriven som en regel, inte som en lucka: "Tillgodoräkna högst uppmätt uttag. Hantera överskjutande energi som eget avtalsfall. Överskottet ger inget avdrag i en annan kvart." Den sista meningen är besvarad med källa (elsystemförordningen 13 kap. 11 §), och den mittersta är en Gridex-sats.
- **V48-AV-F04-LUCKA:** regeltexten består bara av fragmentet "Taket „högst upp till faktiskt uttag“".
- **Giltighetsdatum:** bara FT-07-LUCKA har ett giltighetsdatum, trots att alla 10 rader gäller 2027-poster.

**Rekommendation:** Skriv de två raderna som "Återstår: …". För över den besvarade delen till en HÄRLEDD-rad och sätt giltighetsdatum. Det är inget villkor för godkännandet.

## 5. INTYG_v54 mot det faktiska läget

| Påstående i INTYG | Bedömning |
|---|---|
| Nivåsummorna, 91 → 10 LUCKA, 81 stängda rader plus 3 GRIDEX-rader = 84, 34 BESLUT-rader till uttryckliga frågor, 12 rader under K-12 (två BESLUT) och 3 478 UTANFÖR | **Stämmer.** |
| "40 av de införda raderna … 0 fel av 40" | **Stämmer inte.** Rad 36–40 i `STICKPROV_omg15.tsv` är K-12-rader (V48-PRO-EX13, Z13S-F-217, FK-P27-PF-Z14S-217, P27-PF-Z13S-217 och V12) och hör inte till de 84. KONTROLL_v54:s "rader som inte är införda: 0" är därför också fel. Av deras 40 rader har den här granskningen funnit fel nivå i 4 (FP-04-LUCKA, R-S07-530a-001, WD-07 och V47-I02-LUCKA) och missvisande märkning i 2 (Z1518-K-F226-ORIGINAL-NOTFOUND och KRAV-7E88640-LUCKA). |
| "Stickprovet i omgång 13 (raderna har inte ändrats sedan dess)" | **Stämmer inte helt.** V48-U02 ändrades i omgång 15 från HÄRLEDD till BESLUT, och V27-E-K10 finns inte längre i exporten. 78 av 80 rader är oförändrade. |
| "matrisen följer den källa svaret anger" (rättelseposterna) | **Stämmer inte** för R-08 (F-062) och R-11 (F-065). Svaren anger där inte vilken källa som har företräde. |
| "varje införd rad har rätt nivå" (maskinella kontroller med 0 fel) | **Stämmer inte** i sak för de 8 raderna i S15-01–S15-03. De maskinella kontrollerna fångar inte en källkonflikt som har avgjorts i en KÄLLA- eller HÄRLEDD-rad. |
| "H §4.2.2 (F-035) är rättade" | **Delvis.** Rättelsen står bara i `AGARSVAR_INFORDA_omg15.tsv` (avsnitt 1.4). |
| "Inga frågor som behövs nu är obesvarade", 5 parkerade poster och R-01–R-15 som brev | **Stämmer.** |
| Det som inte intygas: Gridex-satser i äldre rader, stickprovets precision och okopplade provfall | **Stämmer** och bekräftas av stickproven. |

## 6. Kontroller som inte gick att göra och antaganden

- Följande citat kunde inte verifieras lokalt, eftersom källan finns bara på webben:
  - Ei "Frågor och svar om elmätning" (V49-SE-R-AGENT).
  - Edielportalens sida om avtalet 2026 (OM-06-LUCKA).
  - ENTSO-E/EU DSO Guidance s. 11 (F-016-raderna).
  - Delar av Energiföretagens nyhet 2026-09-04.

  Kontrollen av svaren anger att källorna hämtades 2026-12-06. Raderna är inte räknade som fel.
- Arbetsboken lästes bara för de sex raderna i stickprovet mellan exporten och arbetsboken. All övrig granskning gjordes mot exporten, som har samma innehåll som den incheckade versionen.
- Arkivfilen, utanför-exporten och flyttlistan har inte granskats på nytt.

## 7. Rättelser som villkor för godkännandet

**R1.** Gör **FP-04-LUCKA** till BESLUT, eller HÄRLEDD med rättelsepost. Ange källkonflikten mellan TGT och T §2.1.2 och UNSM D.97A, och märk negativt CONTRL som Gridex val. Uppdatera förväntat beteende och testfall. (S15-01)

**R2.** Gör **T-21-LUCKA, T-24 och WD-07** till BESLUT med hänvisning till Svk34 och R-11, och stryk "som svaret anger". Samma variant finns utanför de 84 raderna och ska rättas likadant:

- Svk34 och CERT-CRL-FEL (KÄLLA).
- RW-04, RW-04-SVAR och E53 (HÄRLEDD).

(S15-02 och avsnitt 3)

**R3.** Dela **R-S07-530a-001, V43-I02, V47-I02-LUCKA och V36-WIRE-K06**. E30- och E66-delen står kvar som HÄRLEDD. S07-delen blir BESLUT eller öppen med R-08. Rätta grunden till det ägaren faktiskt skrev. (S15-03)

**R4.** Rätta beslutsmärkningen i BESLUT-raderna från omgång 15. Skriv "Gridex beslut enligt kontrollen av ägarens svar F-nnn" där valet inte står i ägarens svar, eller hämta ägarens bekräftelse av listan över kodval. Följande rader ska rättas oavsett väg (S15-04):

- **Z1518-K-F226-ORIGINAL-NOTFOUND:** raden ska inte påstå att 42/226 för en okänd LI är ägarens beslut.
- **KRAV-7E88640-LUCKA:** märkningen ska följa samma regel.
- **De tio F-016-raderna:** fallet med 31 december och Z04LK ska märkas som Gridex beslut enligt kontrollen av F-018.

**R5.** För vidare svaret på F-018 till de rader som står kvar sedan omgång 13. Ta bort "skillnaden står som fråga i frågefilen (F-018)" ur de 33 KÄLLA- och HÄRLEDD-raderna. Åtta HÄRLEDD-rader anger det svenska kravet på Z04L inom 24 timmar från 2026-12-31: Svk38, E23, BD-03-LUCKA, Z04L-SWEDISH-24H-2027-01-01, Z05-2027-SWEDISH-24H, Z08-EU-SWITCH-BOUNDARY-LUCKA, Z03-SWITCH-2027-24H och V46-B01. Ge dem giltighet från 2027-01-01, med 31 december som BESLUT enligt F-016-raderna, eller gör dem till BESLUT. Rader som bara anger EU-kravet för steg 1.13–1.19 från 2026-12-31 är rätt och ska inte ändras.

**R6.** Rätta INTYG_v54 och KONTROLL_v54 enligt tabellen i avsnitt 5:

- Stickprovet i omgång 15 omfattar 35 införda rader och 5 K-12-rader, och resultatet ska ersättas med denna granskning.
- 2 av raderna i omgång 13:s stickprov har ändrats eller tagits bort.
- Meningen "matrisen följer den källa svaret anger" stämmer inte för R-08 och R-11.
- Uppgiften om F-035 ska formuleras som att rättelsen bara står i `AGARSVAR_INFORDA_omg15.tsv`.

Redovisa felandelarna i den här granskningen.

## 8. Rekommendationer utan krav

1. **PRODAT-F7C4506:** raden gäller från 2027-07-01 men innehåller en mening om tiden till och med 2027-06-30. Systerraderna gäller från 2027-04-01. Samordna giltigheten.
2. **F-012-raderna:** raderna gäller från 2027-04-01 men inleds med regeln för januari–mars 2027. Märk den meningen som bakgrund.
3. **K-12-raderna:** P27-PF-Z13S-217, P27-E2SE7A-Z13S-217-SG8-1 och -SG8-N samt V12 säger "anges alltid Z04 (§2.3)". Enligt ägarens läsning i F-063 är Z04 Gridex sändningsval, eftersom Z03 är tillåten i Z13S. Skriv "Gridex sänder Z04" som i SENERGI-K-Z13S-Z03.
4. **De två LUCKA-raderna i avsnitt 4:** skriv om dem och sätt giltighetsdatum på de parkerade LUCKA-raderna.
5. **Variantsvep:** gör ett svep över rader som beskriver anvisning med Z04A utan slutdatum 2027-06-30 (Z08-H-NO-NEW-SUPPLIER m.fl.). Skilj ut fältrader för Z04A för sistahandsleverantör, som fortsätter att gälla.

## Bilaga: rad-ID i stickproven

Stickproven drogs med Python `random.Random(20261206)` och `sample(...)`, först KÄLLA och sedan HÄRLEDD, i exportens radordning.

**KÄLLA (100):** P27-E2SE7A-Z09G-Anläggning-SG8-1, P27-E2SE7A-Z13V-207-MEDD, FK-PF-Z18V-212, UTILTS-V34-SEG-r5-UNB-S005/0025, P27-PF-Z03-Z25-236, P27-E2SE7A-Z01L-204-MEDD, P26-E2SE6A-Z15C-203-MEDD, P-F-074/Z14, Z03C-F-225, P27-E2SE7A-Z18S-211-SG8-N, P26-E2SE6A-Z15C-259-SG8-1, V48-UTILTS-R04, PF-Z01L-262, PF-Z08LK-321, V36-AK-ERR-RETURN, P27-PF-Z09G-259, FK-PF-Z04D-513, P-DE-104-28, E34-K-BILAT-OTHER-PARTY, P26-E2SE6A-Z13V-224-SG8-1, P-F-031/Z14, FK-PF-Z14V-251, EIFS-D-11-06-008, P26-E2SE6A-Z05C-312-MEDD, P26-E2SE6A-Z01L-227-SG8-1, P-F-085/Z02, P26-E2SE6A-Z15V-307-SG8-N, P27-E2SE7A-Z06E-BILAT-261-SG8-N, P26-E2SE6A-Z01L-254-SG8-1, FK-P27-PF-Z15VH-NAD-IV, A05-FÄLT-DTM137, PF-Z10M-232, **Svk34 (fel)**, U35-0288, P27-E2SE7A-Z04-Z25-el-261-REG2PLUS, P26-E2SE6A-Z14V-224-SG8-1-ED, P27-E2SE7A-Z05C-251-SG8-N, P27-E2SE7A-Z13V-249-SG8-1, P26-E2SE6A-Z04A-el-220-REG2PLUS, P26-E2SE6A-Z04-Z25-el-225-SG8-N, P-F-037/Z04, PF-Z09F-229, P27-PF-Z03C-226, P27-PF-Z03C-208, P27-E2SE7A-Z14VH-207-MEDD, FK-P27-PF-Z14S-223, FK-PF-Z05-Z25-217, P26-E2SE6A-Z05-Z25-el-253-SG8-N, P27-PF-Z18V-217, FK-P27-PF-Z10M-306, PF-Z08LK-222, Z02L-F-Elanvändare, P26-E2SE6A-Z02LK-231-SG8-1, PF-Z02LK-326, P26-E2SE6A-Z03C-258-SG8-N, FK-PF-Z01L-NAD-IT, P27-E2SE7A-Z04LK-215-REG2PLUS, FK-PF-Z04D-306, V34-AF-506264, P26-E2SE6A-Z01L-226-SG8-1, P27-PF-Z06G-231, CERT-CRL-FORCERAD, P27-E2SE7A-Z09F-208-MEDD, P27-PF-Z18V-211, U35-0344, P26-E2SE6A-Z08LK-231-SG8-1, P26-E2SE6A-Z08LK-306-SG8-1, P27-E2SE7A-Z18V-311-MEDD, P26-E2SE6A-Z08LK-508-SG8-N, R-E31-511-005, Z03C-F-508, P27-PF-Z02LK-210, P27-E2SE7A-Z14N-237-SG8-1, V20-Z05C-K08, P26-E2SE6A-Z04A-el-261-REG2PLUS, U35-K062, P26-E2SE6A-Z01LK-227-SG8-1, P27-E2SE7A-Z08LK-251-SG8-N, P27-E2SE7A-Z02L-233-SG8-N, UTILTS-V36-CODE-520-46, FK-PF-Z03-Z25-308, P27-PF-Z02LK-314, P26-E2SE6A-Z04LK-318-REG1, FK-PF-Z15C-513, Z04C-F-317, P26-E2SE6A-Z13VH-213-SG8-N, REG17-01-105, FK-P27-PF-Z02LK-316, UR-028, UTILTS-SEG-r5-SG5/SG6/RFF-C506/1153, P26-E2SE6A-Z05-Z25-el-320-SG8-N, R-UTILTS-X-024, FK-P27-PF-Z06G-301, PF-EL-240, FK-P27-PF-Z04A-219, P-F-006/Z01, P26-E2SE6A-Z04L-508-REG1, PF-Z10M-311, P-DE-059-30, PF-Z06E-302.

**HÄRLEDD (50):** SENERGI-K-F327-MISSING, P26-R4-E2SE6A-Z06F-2ffea435b3e5, FK-U-F-057-1-03/E31, V31-BESLUT-04, ENV-LEX-NUMBER, U-DE-113-18, V46-SV-F242-F243, MSG-P27-Z18S, GA7-06, P27-E2SE7A-Z14V-302-SG8-N, V31-S-07, P26-R4-E2SE6A-Z06G-30b1b7117ca9, P26-R4-E2SE6A-Z06F-e2d085887118, V20-Z05C-K02, P26-E2SE6A-Z09G-253-SG8-N, P26-R4-E2SE6A-Z06G-b5258326d1b8, V29-AGT-N12, P26-E2SE6A-Z09F-250-SG8-N, TM-21, P26-R4-E2SE6A-Z10M-F214-FÖRSTA, V15-U-E66-RIKTNING, P26-E2SE6A-Z14V-236-SG8-N-ED, KRAV-EC68995, V16-EX-3378-137-Z09F, V49-OBJ-F-H4, U-F-051-1-19/S03, V47-REQ-F16, RP-02, OBJ-G-S07-PRODAT, **Svk38 (fel)**, RT-14, A05-FÄLT-FTX-AAO, V30-DGI-27, FK-PF-Z15C-209, P26-E2SE6A-Z09D-start-250-SG8-N, P26-E2SE6A-Z09D-start-310-SG8-N, UTILTS-REQUEST-ERROR, P27-E2SE7A-Z14N-228-SG8-1, P26-R4-E2SE6A-Z06F-3efa73ae0f49, U-F-054-1-08/E31, Z08-H-NO-NEW-SUPPLIER, P26-R4-E2SE6A-Z06F-33462eb1baa8, V49-OBJ-F-K2, Z04L-Z04LK-CURRENT-METER, P27-E2SE7A-Z14V-325-SG8-N, U4-E73-S02, P26-R4-E2SE6A-Z06G-f2477fff20cd, P26-E2SE6A-Z09B-211-SG8-1, K15-K01, P26-R4-E2SE6A-Z06F-bef56b3570aa.
