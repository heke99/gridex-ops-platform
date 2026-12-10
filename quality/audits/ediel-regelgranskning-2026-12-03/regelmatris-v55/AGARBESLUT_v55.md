# Ägarbeslut för regelmatris v55 (omgång 20)

Skriven för hand i steg 5 (2026-12-10). Del 1 är besluten som redan är fattade. Del 2 är de öppna punkterna, numrerade, med en rekommendation per punkt. Ingen öppen punkt är rättad på gissning: matrisen står som källan säger, och där källan lämnar ett val står båda utfallen som tillåtna.

Regeln för alla punkter: källan vinner över ett ägarsvar där källan är entydig. Ägaren bestämmer bara där källan lämnar ett val, eller där frågan gäller Gridex egen design.

## 1. Fattade beslut

### 2026-12-08

| Nr | Beslut | Förhållande till matrisen |
|---|---|---|
| B1 | **Dataskyddsnoteringen för energidelningsregistret är godkänd.** Gallring efter 36 månader. | Gridex egen design (steg 3 i rättningsplanen: "Ägaren har godkänt dataskyddsnoteringen"). Matrisen har ingen rad som anger en gallringstid för energidelningsregistret, och ingen rad nämner 36 månader. `BG-02` säger att bevarandetider beslutas per ändamål och att inget gallras förrän de är fastställda; detta är beslutet för energidelningsregistret. Ingen matrisrad är ändrad. |
| B2 | **BRP-taket är 15 kalenderdagar utan helgflytt.** Fristen för att återställa balansansvaret är tio vardagar, högst femton kalenderdagar; taket på femton kalenderdagar flyttas inte när sista dagen är en helgdag. | Stämmer med matrisen. `FT-05`, `FT-05-GRIDEX`, `TF-26`, `Z09B-RESTORE-10-WORK-15-CALENDAR`, `Z04A-BALANCE-RESTORE` och `PR-10` anger "tio vardagar, högst femton kalenderdagar" och ingen av dem lägger helgflytt på taket. Helgflytten enligt lag (1930:173) 2 § står bara i tredagarsfristerna för Z04L (`TF-10`, `GT7-02-SVAR`, `Z04L-Z04LK-CONFIRM-3D`, fynd M8). Ingen matrisrad är ändrad. |
| B3 | **TR-09: följ profilen.** | Profilen är T 24.A r7 §3.1 s. 20: "krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser. Aktörer kan överenskomma bilateralt …". Matrisen följer den redan: PRODAT krypteras, kvittenser (CONTRL, APERAK, UTILTS-ERR) sänds utan S/MIME men med TLS, och UTILTS-affärsmeddelanden behåller S/MIME enligt beslut 2026-12-07 (`V55-BESLUT-UTILTS-SMIME`). Ingen matrisrad är ändrad. Om "följ profilen" är tänkt att ändra beslutet 2026-12-07 om S/MIME för UTILTS behöver ägaren säga det uttryckligen; så är det inte tolkat här. |

### 2026-12-07 (redan införda i matrisen)

| Nr | Beslut | Rader |
|---|---|---|
| B4 | Fält 260 i Z04A följer lagen: kontrollen för anvisad leverantör och sistahandsleverantör gäller från 2027-07-01 (SFS 2026:1282 1 §). | `P27-PF-Z04A-260`, `P27-PF-Z04A-260-SVAR`, `P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA`, `Z04A-P27-ACK` (BESLUT). |
| B5 | UTILTS-affärsmeddelanden behåller S/MIME; systemet kontrollerar inte att den bilaterala överenskommelsen finns. | `V55-BESLUT-UTILTS-SMIME` (BESLUT). |

## 2. Öppna punkter som kräver ägarbeslut

| Nr | Fråga | Rekommendation |
|---|---|---|
| Ä1 | **N16: 20 rader saknar startdatum** (14 från bygget och sex som granskare B tog bort datumet på, fynd B-4). Femton av dem bygger på regler som redan gäller och inte på 2026 års lagar: `MSG-U-E66` (U 25.A-5), `KRAV-1705209`, `R-ALLM-X-026-SVAR` (handboken), `ES-04`, `E-07-07` (EIFS 2025:1), `TM-18`, `FT-11`, `VE-02`, `VT-24`, `GT7-03-LUCKA`, `V49-SE-R-COST` (ellagen 1997:857, fortsätter i elmarknadslagen), `GS7-09` (förordning 2023:242 16–19 §§), `R-PRODAT-X-002` (förordning 1999:716) och `N27-17` (Ei:s rapportering, inget systemkrav). `GS7-04` har ett motsvarande krav i förordning (2023:242) 10 §, och `V32-BESLUT-15` pekar på 11 kap. 28 §, som gäller först från 2027-07-01; ingen av de två är kontrollerad mot lagtexten. | **Lämna de femton utan startdatum och stryk dem ur N16.** Källan i raderna är entydig: kravet gäller redan i dag, så ett startdatum 2027-01-01 skulle stänga av det under 2026. Inget ägarval. **`GS7-04` och `V32-BESLUT-15`:** lämna utan datum och kontrollera mot lagtexten i nästa matrisomgång; texten finns inte i repot, så raderna är inte ändrade. |
| Ä2 | **N16: `FT-03`** beskriver själva övergången 2026-12-31–2027-01-01. | **Lämna utan datum.** Raden är en övergångsbeskrivning, inte en regel med egen giltighetstid. |
| Ä3 | **N16: `Z04L-ORDINARY-14D-THREE-WEEKS` och `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`** blandar en regel som gäller nu (handbokens 14 dagar; P 26.A) med en lagdel från 2027-01-01 (elmarknadslagen 12 kap. 3 §). | **Dela varje rad i två, en per period, i nästa matrisomgång**, med lagtexten som citat för 2027-delen. Det är en källfråga, inte ett ägarval; ägaren behöver bara godkänna att delningen görs efter låsningen. |
| Ä4 | **N16: `Z04A-BILAT-CLARIFICATION`** är ett ägarbeslut (BESLUT) om anvisning till och med 2027-06-30. Raden saknar slutdatum. | **Bekräfta slutdatum 2027-06-30.** Det följer av beslut B4 och SFS 2026:1282 1 § (sistahandsreglerna gäller från 2027-07-01). Ägaren äger raden, så datumet sätts inte utan bekräftelse. |
| Ä5 | **Grå fält (N01–N04, M2, M3; 807 rader, och 18 rader för fält 316 i Z14 och Z15 efter granskare A).** Bilaga 4 s. 121 gör mottagningskontrollen frivillig. Matrisen anger båda utfallen som tillåtna. Vilket utfall väljer Gridex? Ytterligare 241 rader för fält 316 i andra huvudtyper säger fortfarande "Ingen kontroll", alltså bara det ena tillåtna utfallet. | **Välj "ingen kontroll" som grundval:** ett grått fält som saknas eller har oväntat innehåll ger aldrig ERC 41/42. Det är det utfall källan alltid tillåter, och det ger inga negativa APERAK som motparten kan bestrida. Gör undantag per fält bara där Gridex behöver uppgiften för att kunna behandla meddelandet, och skriv varje undantag som en GRIDEX-rad med skäl (steg 6). Tills beslutet är fattat behåller koden sitt nuvarande utfall. Med det valet är de 241 raderna redan rätt; väljer ägaren i stället att kontrollera fält 316 ska de få samma text som M2-raderna. |
| Ä6 | **Täckning från 2027-04-01: 564 rader för energidelning ur 26.A (`P26-E2SE6A-Z1xV-…-ED`) saknar 27.A-rad med samma ID-mönster** (luckan `V55-LUCKA-27A-09`). | **Ingen sakfråga för ägaren: stäng luckan genom att para raderna i steg 6.** Granskningen i steg 5 visar att alla 564 har en 27.A-rad med samma fält och segment under ID-mönstret `P27-E2SE7A-Z1xS-…` (V byts mot S, ändelsen -ED faller); 559 av dem har samma regeltext när version, S17/S19 och variantnamn räknas bort, och de fem övriga skiljer där 27.A faktiskt ändrar (fält 217, 223 och 324). Luckan beror alltså på ID-mönstret, inte på att källan saknar regler. Fram till dess gäller ägarbeslutet att energidelning hanteras manuellt. Ägaren behöver bara godkänna att luckraden tas bort när parningen är granskad. |
| Ä7 | **N18 och N19 (TROLIG, 98 rader):** nätets sändinnehåll och nätets handläggning är märkta som nätets krav med en Gridex-del (mottagning och bevakning) i stället för flyttade till UTANFÖR. | **Behåll märkningen.** Raderna beskriver vad Gridex tar emot och ska förvänta sig, och flyttas de försvinner mottagningskontrollen ur facit. De ska inte ge avvisning på nätets frister eller handläggning; det är redan så de är märkta. |
| Ä8 | **N06 (TROLIG, 4 rader):** en avslutande blank i ett fält ger negativt CONTRL; ett nytt prov finns för ledande blank. Källan säger inte uttryckligen vilken kvittens som gäller. | **Behåll negativt CONTRL och styrk det i motpartsprov** innan regeln används för avvisning i drift. Tills provet är gjort ska koden inte avvisa enbart på detta. |
| Ä9 | **D35: kvittensens version 2027-04-01–04-14.** APERAK som sänds från 2027-04-01 har E2SE7A, också på ett E2SE6A-original. Slutsatsen är HÄRLEDD ur T 24.A r7 §1.4 s. 4; källan säger det inte uttryckligen, och för UTILTS-APERAK gäller motsatt princip (U 25.A-5 s. 108: "Samma version som i det mottagna Ediel-meddelandet"). Efter granskare B (B-3) säger raden `V55-D35-KVITTENS-APERAK-SAND` att utfallet är obestyrkt tills motpartsprovet är kört. | **Använd slutsatsen som arbetsantagande och kör motpartsprov VD-02 före 2027-04-01.** Källans grundregel ("den version som gäller då meddelandet skickas") stöder slutsatsen, men den är inte entydig för kvittenser. Ägaren behöver se till att provet blir av; matrisen har ingen rad med id VD-02. |
| Ä10 | **Tidsserieproduktlistan** (2026-09-28) är en egen källa som kan ändras oberoende av anvisningen. Kopplingen till produktkoderna i P 27.A r1 §2.6 är inte prövad. | **Pröva kopplingen i steg 6–7** och lägg listans version som egen källa i registret. Inget ägarval förrän en skillnad hittas. |

## 3. Källfrågor som inte kräver ägarbeslut

De här punkterna kan inte avgöras ur repot, eftersom källtexten inte finns där. De avgörs av källan, inte av ägaren, och är inte rättade.

| Nr | Fråga | Rekommendation |
|---|---|---|
| K1 | **`V16-VÄRDE-04` (INFO)** definierar platshållaren `{felposition_i_7111}` som ett 242-värde i 7111 som "prövas endast om format/syntax godkänts", medan de 70 M1-raderna säger att värdet inte ryms i an..3 och därför är ett syntaxfel med negativt CONTRL (granskare A, A-2). | **Behåll M1 (negativt CONTRL)**, som är fyndets och rättningsplanens utfall, och läs P 26.A r4 s. 87 och §2.6 om produktkodens längd i steg 7. Är produktkoden alltid längre än tre tecken ska INFO-raden skrivas om; kan den vara tre tecken behöver M1 delas i två fall. INFO-rader ingår inte i facit. |
| K2 | **`Svk5-FRAN-2027-07-01`** hänvisar till elmarknadslagen 11 kap. 22–28 §§, medan övriga rader om sistahand hänvisar till 26–33 §§ (granskare A, A-11). | **Kontrollera mot SFS 2026:1281.** Båda kan vara rätt: 22 § och följande gäller förlorat balansansvar (jfr `FT-05`), 26–33 §§ sistahandsleverans. Inget datum eller utfall beror på hänvisningen. |
| K3 | **Citat som inte bär hela påståendet.** Raderna i `BEDOMNING_26A_v55.tsv` och raderna med utgåvan "26.A r4 + 27.A r1" vilar på textjämförelsen i omgång 20, inte på ett 27.A-citat i varje rad (A-6, A-7, B-7); 86 rader med 27.A-utgåva citerar bara 26.A (A-11); `V33-AK-E73-OK` citerar bara A503 (B-9). | **Komplettera citaten när P 27.A r1 läses rad för rad i steg 7.** Tills dess gäller textjämförelsen. Inget utfall i facit ändras av detta. |

## 4. Parallella grenar efter granskningen

Granskarna A och B började efter sina utfall själva rätta fynden, sedan ägaren skrivit "kör allting effektivt" i deras sessioner: utkastet PR #1365 (B:s rättelser i v55) och grenen `claude/regelmatris-v56-omg21` (A:s v56). B:s rättelser ingår i denna gren; A:s fynd är rättade här i v55 (`GRANSKNING_v55.md`).

| Nr | Fråga | Rekommendation |
|---|---|---|
| Ä11 | Ska PR #1365 och grenen `claude/regelmatris-v56-omg21` finnas kvar? | **Stäng PR #1365 utan merge och ta bort v56-grenen** när denna PR är mergad. De ändrar samma filer, och en v56 bredvid en låst v55 ger två facit. Ingen av dem är stängd eller ändrad härifrån. |
