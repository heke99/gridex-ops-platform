# Regelmatris v54

v54 är v53 rensad till byggflikar. Flikar med historik, kodobservationer och innehåll utanför scope ligger i en separat arkivfil, liksom sammanslagna navigeringsflikar, borttagna kolumner och borttagna rader. v53 är inte ändrad.

v54 är byggd i sju omgångar. Omgång 2 rättar fynden i `kontroll/GRANSKNING_v54.md`: kolumner med krav är återställda, kodflikar och 681 rader utanför DDQ/DGI är arkiverade och Start här pekar på byggflikar i v54. Omgång 3 rättar fynden i `kontroll/GRANSKNING_v54_omg2.md`: Krav från kodflikar har ett krav per rad med utfall och utan masterplan och kodlänkar, ytterligare 448 rader för S01/S04/S06/S08 och 7 356 naturgasrader (senare etapp) är arkiverade, och 47 kolumner med kodutfall är flyttade till arkivet. Omgång 4 för in besluten och källkontrollerna 2026-12-05 (beslutstabellen v54), tar bort ÖPPEN FRÅGA för frågor om 2027 utan svar (daterad regel kvar, lucka L27-01–L27-04) och lägger till flikarna **Fältkatalog DDQ DGI** och **Lucklista**. Omgång 5 rättar fynden i `kontroll/GRANSKNING_v54_omg4.md` (bland annat 27.A-rader för alla PRODAT-undertyper, felkoder för 235/236, 313 och 508 och sidhänvisningar), för in de åtta reglerna i `../beslut/kontroll_samlade_svar.md`, ger varje regel- och fältrad kolumnerna Regel-ID v54, Säkerhet (KÄLLA, HÄRLEDD, BESLUT eller LUCKA), Säkerhetsgrund, Förväntat beteende och Testfall, och exporterar dem till `regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json` och `regler_v54.csv.gz`.

| Fil | Innehåll |
|---|---|
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` | 483 byggflikar i byggordning, bland dem **Fältkatalog DDQ DGI** (alla fält som DDQ och DGI skickar eller tar emot, nio uppgifter per fält) och **Lucklista** (omgång 4) samt **Krav från kodflikar** med krav ur arkiverade kodflikar (ett krav per rad, med utfall, källa och länk till byggflik). Fliken **Ändringar v54** loggar varje ändring med omgång. Länkar till arkivet står som text: "Arkiv: <flik>". |
| `Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx` | 539 flikar som inte är byggflikar. **Arkivregister** visar klass, omgång, skäl och var raderna hamnat. **Borttagna kolumner** innehåller kolumner utan krav (kodutfall, kodbevis, SHA-256, provgränser). **Borttagna rader** innehåller rader som bara gäller S01, S04, S06, S08, stödtjänster, nätägarens egna sändningar eller naturgas (senare etapp), samt de gamla raderna på Start här. |
| `regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json` | En post per regel och fält (53 264 poster) med alla kolumner, säkerhet (KÄLLA, HÄRLEDD, BESLUT, LUCKA, INFO), fullständig säkerhetsgrund, giltighet, roll, riktning, förväntat beteende och testfall (omgång 7). Okomprimerat cirka 125 MB; filen lagras bara gzippad. |
| `regler_v54.csv.gz` | Samma poster utan kolumnen `kolumner` (omgång 7). |
| `kontroll/STICKPROV_omg7.tsv` | Stickprov på 300 rader som fick KÄLLA i omgång 7, lästa mot källan (3 fel). |
| `kontroll/ANDRINGAR_omg7.tsv.gz` | Varje cell som ändrats i omgång 7. |
| `kontroll/STICKPROV_omg6.tsv` | Stratifierat stickprov på 300 KÄLLA-rader lästa mot källan (omgång 6). |
| `kontroll/ANDRINGAR_omg6.tsv.gz` | Varje cell som ändrats i omgång 6. |
| `kontroll/SLUTGRANSKNING_v54.md` | Slutgranskningen av omgång 5. |
| `JAMFORELSE_INSTRUKTION.md` | Hur en agent jämför Gridex OPS mot reglerna, med kodställen som är kontrollerade i repot (omgång 5). |
| `LUCKLISTA.md` | Lucklistan: luckor som återstår, tillfälligt val, vem som kan svara och om luckan gäller 2027. Tas upp med ägaren sist. |
| `flyttlista_v54.tsv` | Varje arkiverad flik, flyttad eller arkiverad rad och borttagen eller återställd kolumn, med omgång. |
| `bygghandbok/` | Kopia av v53-handboken. Hänvisningar till arkiverade flikar har prefixet "Arkiv: ". |
| `Cheat_sheet_Ediel_Gridex_OPS_v54.md` | Lathunden, med samma rättning. |
| `KONTROLL_v54.md` | Antal flikar, rättningar per fynd, kontrollutfall och SHA-256. |
| `kontroll/GRANSKNING_v54.md` | Den oberoende granskningen av omgång 1. |
| `kontroll/GRANSKNING_v54_omg2.md` | Den oberoende granskningen av omgång 2. |
| `kontroll/GRANSKNING_v54_omg4.md` | Den oberoende granskningen av omgång 4. |

Märkningarna i cellerna ("Beslut 2026-12-05 (ID)", "Enligt källa (ID)", "ÖPPEN FRÅGA …") är desamma som i v53. Från omgång 4 har varje ÖPPEN FRÅGA luckans ID ("…; lucklistan L-ID"). Från omgång 5 står stängda frågor som "Beslut 2026-12-05 (Svk10, stängd i omgång 5 …)" och avgränsningar som "Avgränsning (Q-D-03, omgång 5)", och frågor om 2027 utan svar står som "Daterad regel med källa (ID)". Se `../regelmatris-v53/README.md`.


Omgång 6 rättar `kontroll/SLUTGRANSKNING_v54.md`: säkerheten bygger på radens innehåll och kontrolleras maskinellt mot källtexten (ny nivå INFO), säkerhetsgrunden är hel, L-Svk9 gäller bara fält 223 och 226, UNA har samma nivå i CONTRL och kuvertet, lucklistan är omräknad och JAMFORELSE_INSTRUKTION har ett fungerande kodexempel. Se KONTROLL_v54.md.

Omgång 7 söker upp rätt plats i källorna för de 7 210 byggrader som i omgång 6 stod som LUCKA L-V54-04 (regeln återfanns inte på angiven plats), och för L-V54-02/03 där det gick. 2 525 rader har fått rättad eller kompletterad hänvisning och Säkerhet KÄLLA, 308 HÄRLEDD; 4 377 rader står kvar som LUCKA, nu grupperade efter ämne (L-V54-10, L-V54-12–L-V54-20) i stället för en samlingspost. L-V54-02 är delad i L-V54-02 och L-V54-21–L-V54-23. Stickprov 300 rader: 3 fel (1,0 %). Se KONTROLL_v54.md och LUCKLISTA.md.
