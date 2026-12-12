# Diffrapport regelmatris v56 → v57 (omgång 22)

Skriven för hand 2026-12-11. Basen är den låsta v56 (`regelmatris-v56-omg21-8c72e1f31b3e`, `quality/sources/ediel-regelmatris-v56/`). Varje ändring har en post i `ANDRINGAR_v57.tsv` med fynd-id, fält, före, efter, motiv, källa och citat. v57 har 49 965 rader: 51 nya och 14 ändrade v56-rader (68 ändringsposter). Inga v56-rader är borttagna. Regelgeneratorn är inte körd mot v57 och `lib/ediel/rules` är oförändrad.

## Källdokument och citatkontroll

Källcitaten är ordagranna utdrag ur originaldokumenten nedan. **Dokumenten finns inte i repot.** `quality/sources/` innehåller bara matriserna, fältkatalogen, UNSM-katalogerna och regelregistret, inte anvisningarna eller handboken. Utdragen är därför gjorda ur de original som fanns i sessionen. Text togs fram med `pdftotext` 24.02.0, i vanligt läge och i `-layout` för tabellrader.

| Förkortning | Fil | sha256 |
|---|---|---|
| P 26.A r4 | `Version_26-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B.pdf` | `121546dcfbd8189688ef62620439d4c12d927c50c3d6f007f747ccf28b7a9b1b` |
| P 27.A r1 | `Version_27-A_261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B.pdf` | `ef2e066f307bce0ece2190cade990ea19bacb2f58b56f0cf8071edceebd4376e` |
| U 25.A-5 | `261001_Ediel_UTILTS-APERAK_Anvisning_version_25-A-5.pdf` | `b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2` |
| H 26B | `NEMHB.pdf` (Svensk Elmarknadshandbok 26B) | `36d6a92ac55adecf427d8af21278144c045458a7234ca6487c95a1f4df2a1876` |

Sidnumren i anvisningarna är tryckt sida ("Sida N av M"), som där är lika med PDF-sidan. För handboken anges både PDF-sida och tryckt sida.

Citatkontrollen gjordes med ett Python-skript i sessionens scratchpad. Skriptet är inte incheckat, eftersom källtexterna inte finns i repot. Det tog varje text inom `"…"` och `”…”` i de nya och ändrade delarna av `kalla_citat`, `sakerhet_grund` och `regel`, och i citatkolumnen i `ANDRINGAR_v57.tsv`. Varje sådan text söktes som delsträng i källtexterna. Blanktecken slogs ihop på båda sidor; inga andra normaliseringar gjordes. Källtexterna var de fyra dokumenten ovan, `RATTNINGSPLAN.md`, `MOTSAGELSER.md` på origin/main före ändringen, `lib/ediel/rules/frist/SISTAHAND-Z04A-FONSTER.ts`, `lib/ediel/rulebook/fieldMatrix.ts`, `bilagor/B1_UTILTS_25-A-5.md` och v56-raderna.

**Utfall (efter granskningen):** 262 citat prövade och 0 fel. **230 citat är verifierade mot originaldokumenten** (pdftotext av de fyra dokumenten ovan). **32 citat stöds bara av repotext eller tidigare matris**, inte av originalen. Av dem står 13 i radernas fält och 19 i citatkolumnen i `ANDRINGAR_v57.tsv`. Det är 8 olika texter:

| Text (förkortad) | Stöd | Rader |
|---|---|---|
| "ogiltig registerstruktur" | `lib/ediel/rulebook/fieldMatrix.ts`, MOTSAGELSER.md | `sakerhet_grund` i `FK-PF-Z02L-209`, `FK-PF-Z02LK-209`, `FK-P27-PF-Z02L-209`, `FK-P27-PF-Z02LK-209` |
| "Från 2027-07-01 används Z04A (CAV+Z26) bara när sistahandsleverantören tar över." | `SISTAHAND-Z04A-FONSTER.ts`, v56-raden | `sakerhet_grund` i `Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01` |
| "Avvisas med LI→Z07" | v56-raderna | `sakerhet_grund` i de tre `CTRL-APERAK-*` |
| "Ägarbeslut 2026-12-11: ta emot båda, sänd Z07→LI." | MOTSAGELSER.md (origin/main) | `kalla_citat` i `M01-APERAK-RFF-ORDNING` och `-FRAGA`; ANDRINGAR för M-01 (5) |
| "Rättnings- och byggplan (godkänd av ägaren 2026-12-07)" och "Månadsspärren för Z09B får undantag …" | RATTNINGSPLAN.md | `kalla_citat` i `R-ALLM-X-043-UNDANTAG`; ANDRINGAR för Ä-Z09B (4) |
| "20261211000600 (G2-DGI-HOLD) ger E50 när uppdraget inte täcker giltigheten." | MOTSAGELSER.md (origin/main) | `kalla_citat` i `G2-DGI-HOLD-E50`; ANDRINGAR (1) |
| "DUBBEL-LI; 327 som period → 40/109; …" | MOTSAGELSER.md (origin/main) | ANDRINGAR för åtta M08-rader |
| "Det fastställer inte en generell 42/302 respektive 42/321." | v56-raden `E22` (ägarens svar) | ANDRINGAR för `M08-E22` |

Dessa citat avser ägarbeslut, kod eller tidigare matris och är inte källcitat. Ett andra skript krävde att 41 citat av formen `<dokument> … s. N: "…"` finns i just det dokumentet och på just den sidan. Det gav 0 fel.

## Ändrade och nya rader

### KAT: fältkatalogens 37 avvikande celler (37 nya rader)

Varje cell i `FALTKATALOG_LUCKOR_v57.json` med `kalla: matris-logg` är nu en egen rad med cellens id. Katalogvärde, matrisvärde, källans värde, status, läge (`logg`) och matrisraderna står i `kolumner`.

**KÄLLBELAGDA (33 rader, säkerhet KÄLLA, `Status v57` = KÄLLBELAGD)**

- **PRODAT (30).** Källa: P 26.A r4 §2.2, huvudtypstabellen. Citatet är tabellraden med de 13 kolumnerna Z01–Z18, och bygget läser källans värde ur den och kräver att det är lika med katalogens. Källan bekräftar katalogens huvudtypsvärde i alla 30 celler. Matrisens avvikande värde kommer från undertypsraderna (till exempel `FK-PF-Z14V-209` med R). Enligt ägarbeslutet 2026-12-10 gäller matrisen.

  | Cell | Källans värde | Sida |
  |---|---|---|
  | `KAT-PRODAT-Z14-209` | D | 17 |
  | `KAT-PRODAT-Z14-302` | D | 18 |
  | `KAT-PRODAT-Z09-216` | D | 18 |
  | `KAT-PRODAT-Z14-508` | D | 19 |
  | `KAT-PRODAT-Z14-326` | D | 19 |
  | `KAT-PRODAT-Z14-506` | D | 21 |
  | `KAT-PRODAT-Z04-319` | D | 22 |
  | `KAT-PRODAT-Z14-325` | D | 23 |
  | `KAT-PRODAT-Z09-227` | D | 23 |
  | `KAT-PRODAT-Z06-228`, `-Z09-228`, `-Z14-228` | D | 23 |
  | `KAT-PRODAT-Z06-316`, `-Z09-316` | D | 23 |
  | `KAT-PRODAT-Z01/Z02/Z03/Z04/Z05/Z06/Z08/Z14-235` | O | 23 |
  | `KAT-PRODAT-Z01/Z02/Z03/Z04/Z05/Z06/Z08/Z14-236` | O | 23 |

- **UTILTS (3).** Källa: U 25.A-5 §3.7.2.
  - `KAT-UTILTS-E66-520-METER-READING-QUALITY` och `KAT-UTILTS-S07-520-METER-READING-QUALITY` (s. 59). Tabellen Mätarställningar har raden "520 Meter reading Kvantitetskvalitet D - -", det vill säga "-" för E66 och S07.
  - `KAT-UTILTS-S07-520-MAXIMUM-POWER-QUALITY` (s. 60). Tabellen Maxeffektvärden har "520 … - D -", det vill säga "-" för S07.
  - Källans "-" stöder katalogens X (används inte). Matrisens D kommer från raderna för fält 520 utan uppdelning per kvantitet.

**HÄRLEDDA (4 rader):** `KAT-UTILTS-E31-520-METER-READING-QUALITY`, `KAT-UTILTS-S05-520-METER-READING-QUALITY`, `KAT-UTILTS-E31-520-MAXIMUM-POWER-QUALITY` och `KAT-UTILTS-S05-520-MAXIMUM-POWER-QUALITY`.

Avsnittet för aggregerade mätvärden (s. 61) har bara tabellen "Energimängd – aggregerade värden". Mätarställning och maxeffekt finns bara för enskilda mätvärden. Att kvaliteten inte används i E31 och S05 följer alltså av indelningen, men det står ingen egen cell för det. Därför är raderna HÄRLEDDA, med rubrikerna som citat.

### M-01: RFF-ordningen i PRODAT-APERAK (2 nya, 3 ändrade)

- **Ny `M01-APERAK-RFF-ORDNING` (BESLUT):** ägarbeslutet 2026-12-11.
  - Mottagning godtar Z07→LI och LI→Z07. Sändning, byggare och okänd riktning använder Z07→LI. Högst två RFF.
  - Källa: P 26.A r4 och P 27.A r1 s. 131, positivt exempel "RFF+LI:99997' RFF+Z07:735999888777777778'" och negativt exempel "RFF+Z07:735999888000000086' RFF+LI:10491001'".
- **Ny `M01-APERAK-RFF-ORDNING-FRAGA` (LUCKA, ÖPPEN):** grundfrågan till Svk/Ediel med frågetext.
- **Ändrade `sakerhet_grund`:** `CTRL-APERAK-ORDER-P26-B5-05`, `CTRL-APERAK-ORDER-P26-B5-05-MOTTAG-2027-04-14` och `CTRL-APERAK-ASSOC-P27-B5-04`. De väntar "Avvisas" med LI→Z07, och noten anger att det inte gäller mottagningen. Väntat utfall är oförändrat.

### M-03: `Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01` (1 ändrad)

`sakerhet_grund` anger nu att citatet i regeln `SISTAHAND-Z04A-FONSTER` är radens regeltext enligt ägarbeslutet (Ä4, F-041), inte ett källcitat. Fönstret "tidigast dagen efter inflyttsdagen" står inte i P 27.A r1; ordet "inflytt" finns inte i anvisningen. Källcitaten i `kalla_citat` (P 27.A r1 s. 15 och s. 66) är prövade och ordagranna. `citat_typ` är redan `beslut`.

### M-04: citat utanför `kalla_citat` (5 ändrade)

- **`Svk31`** (reglerna `UTILTS-MOTT-S02-TOLV-MANADER`, `-NEGATIV` och `-AVTAL`):
  - `kalla_citat`: H 26B PDF-s. 141 (tryckt 140), om tolv kommande kalendermånader och att negativa värden inte ska förekomma. PDF-s. 142 (tryckt 141), om S02 för dygnsavräknad anläggning utan överenskommelse och koden SCH.
  - `citat_typ`: beslut → manuellt utdrag.
  - `kalla_sida`: anger PDF-sida och tryckt sida.
- **`P-29`** (regeln `PRODAT-MOTT-Z05H-FALTFEL`): `kalla_citat` har fått s. 91: "Om tillåtna värden och villkor inte är uppfyllda enligt bilagan avvisas anläggningen." `kalla_sida` anger nu "16 och 91".
- **`E31`, `E40` och `U-07-B71058C`** (reglerna `UTILTS-MOTT-S02-AVTAL`, `E73-INTERN-SVARSFRIST` och `UTILTS-KVITTENS-PER-ORIGINAL`): raderna var redan GRIDEX utan citat. `sakerhet_grund` anger nu att de är Gridex-krav utan källa, och att regeln citerar radens regeltext.

### M-05: Z02 fält 209 (4 ändrade)

Ändrade rader: `FK-PF-Z02L-209`, `FK-PF-Z02LK-209`, `FK-P27-PF-Z02L-209` och `FK-P27-PF-Z02LK-209`. `sakerhet_grund` har fått beläggen:

- 209 är R i Z02 (§2.2 s. 17).
- 41: "Används för att indikera att ett obligatoriskt fält saknas." (§3.3 s. 93).
- 42: "Används för att indikera felaktigt innehåll i ett fält." (§3.3 s. 93).
- Exemplet med kundid står på s. 96.

**Avgörande:** saknat 209 ger ERC 41 och fel innehåll ERC 42. Kolumnen Felkod sa redan detta och är oförändrad. Kodens felkod `FIELD_MATRIX_FIELD_FORMAT_INVALID` och rubriken "ogiltig registerstruktur" passar bara fel innehåll och rättas i koden i ett eget steg.

### Ägarbeslut Z09B (1 ny, 1 ändrad)

- **Ny `R-ALLM-X-043-UNDANTAG` (BESLUT):** Z09B får bara gälla från den första i en kalendermånad, utom vid återställning av balansansvar och i fallet efter sen Z04. Källa: `RATTNINGSPLAN.md` (godkänd av ägaren 2026-12-07), steg 3: "Månadsspärren för Z09B får undantag för återställning och för fallet efter sen Z04 …".
- **Ändrad `R-ALLM-X-043`:** `sakerhet_grund` hänvisar till undantagsraden.

### Ägarbeslut M-06 / G2-DGI-HOLD (2 nya)

Rättat efter två granskare. Beslut 2026-12-11.

- **`G2-DGI-HOLD-E50` (BESLUT):** UTILTS-ERR E50 när inget DGI-uppdrag, varken aktivt eller väntande, täcker period och giltighet. Källa för E50: U 25.A-5 s. 131 och s. 10.
- **`G2-DGI-VANTANDE-HALLNING` (BESLUT, 2026-12-11):** E66 som kommer medan uppdraget väntar på godkännande hålls internt och avvisas inte. Blir uppdraget aktivt bearbetas mätserien. Avslås det svarar vi med E50.
- Koden svarar i dag med E50 direkt. Det rättas i ett eget kodsteg.

### Öppna frågor till Svk/Ediel (9 nya LUCKA-rader, ÖPPEN)

De nya raderna är `M08-DUBBEL-LI`, `M08-327-PERIOD`, `M08-Z06E-ICKEDOD`, `M08-E22`, `M08-S05-VALUTA`, `M08-S02-DYGN`, `M08-E47-210`, `M08-SKYDDAD-ID` och `M08-KVITTENS-PER-IDE`.

- Varje rad har en frågetext i `regel` ("ÖPPEN fråga till Svk/Ediel: …?") och `hantering` = "ÖPPEN: kräver svar från Svk/Ediel; ägaren skickar frågan".
- Inga svar är införda. Matrisens befintliga rader gäller tills svar finns.
- M-01:s grundfråga står i `M01-APERAK-RFF-ORDNING-FRAGA`.

## Inte ändrat

- **M-02:** ingen ny rad behövs. Den exakta raden för fält 502 finns redan: `FK-U-F-051-1-04/S02` och `/S03` (citatet rättat i v56, 6B-02). Citatet är U 25.A-5 s. 51: "502 Phase/Domain Skede R R R Aktuellt skede = planning, se kod i MKS". Det är prövat ordagrant i denna omgång. Det genererade registret pekar redan dit för `UTILTS-MOTT-502-KOD` (`lib/ediel/rules/generated/manifest.json`).
- **Övriga 481 KAT-celler** (`kalla: katalog`) ingår inte i omgång 22. Uppdraget gällde de 37 avvikande cellerna.
- **Undertypsvärdena i PRODAT** (ur "Uppgifter i PRODAT 26-A", xlsx) är inte omlästa. Huvudtypsvärdet i §2.2 är prövat.

## Granskning

Inte granskad. Exporten är byggd med `--last` och publicerad under `quality/sources/ediel-regelmatris-v57/` enligt uppdraget. Regelgeneratorn körs först efter två oberoende granskare.
