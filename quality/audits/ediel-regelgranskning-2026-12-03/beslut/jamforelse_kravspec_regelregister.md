# Jämförelse: uppladdad kravspec (fil 2) och regelregister (fil 3) mot v53

Båda filerna har lästs som data med `python3 -I` och grep. Ingenting ur dem har körts.

## 1. Vad filerna innehåller

**Fil 3: Ediel_regelregister_2026-12-03.json (5,8 MB)**

Registret har revision 12 och är daterat 2026-12-03. Det gäller svensk el, PRODAT 26.A r4 och UTILTS 25.A r5. Det bygger på följande källor, med SHA-256 för varje:
- PX: Excelbilagan till PRODAT 26.A
- P: PRODAT 26.A r4
- U: UTILTS 25.A r5
- GT: TGT 6.0.6
- AT: AGT PRODAT 5.0.2
- UT: AGT UTILTS 5.0.0
- T: T 24.A r7, som tilläggskälla

Antal poster per del:
- 124 PRODAT-fält och 152 UTILTS-fält
- 245 rader i kvittens- och feltabeller
- 44 AGT-fall och 135 TGT-fall
- 184 segment och 891 element
- 133 rader i tidsseriekatalogen
- 66 tidsregler (TD, TF, TM, TE)
- 31 fält för AI- och BI-listor
- 13 implementationsbeslut (BD), 16 aktiveringsprov (VD), 13 byggprov (BP) och 25 kombinerade flödesbeslut (SF)
- 14 källavvikelser (MC)
- granskningsrader från fjärde till sjunde omgången
- `complementary_source_review_2026_12_05` med 38 poster. Det är svarsmatrisen i maskinläsbar form.

Varje post har en lokalisering: sida, tabell och rad, eller Excelcell.

**Fil 2: Ediel_kravspecifikation_och_systemdesign_2026-12-03.md (1,34 MB, 6 120 rader)**

Kravspecifikationen omfattar:
- källregister
- PRODAT med beslutstabeller och kompletta filprov (PF-01–PF-07)
- AI och BI
- energidelning från 2027
- fjärde till sjunde källrevisionen av processkartorna
- struktur, balansansvar och fakturaunderlag

Den hänvisar till ID:n i fil 3.

## 2. Samma version som vår KRAVSPEC?

Nej, det är en annan och betydligt större version.

| | Vår `KRAVSPEC_OCH_SYSTEMDESIGN.md` | Fil 2 |
|---|---|---|
| Storlek | 228 kB | 1,34 MB |
| SHA-256 | 2dccbd81… | 7c4f818d… |
| Rubrikstruktur | GOV, ID, TR, ENV, ACK, EL, ES, UTL och MV | Källregister, PRODAT-detaljer, AI och BI samt källrevisioner |

En diff mellan filerna ger cirka 7 400 ändrade rader. Båda är daterade 2026-12-03, men dokumenten är olika.

## 3. Finns regler eller fält som saknas i v53?

Alla ID:n i fil 3 har sökts i v53-arbetsboken, utom loggfliken Rättningar v53.

| Del | Antal | Saknas i v53 |
|---|---|---|
| prodat_fields | 124 | 0 |
| utilts_fields | 152 | 0 |
| ack_and_error_check_tables | 245 | 0 |
| agt_cases och tgt_cases | 179 | 0 |
| segment_occurrences | 184 | 0 |
| segment_elements | 891 | 1 (P-DE-085-39) |
| timing_rules | 66 | 0 |
| source_discrepancies | 14 | 0 |
| BD, VD, BP och SF | 67 | 0 |
| ai_bi_fields | 31 | 0 |

v53 bygger alltså på samma register. Fil 3 tillför följande som saknas eller är tunt i v53:
- **BFNAR 2013:2 punkt 5.3** (självfakturering). Den finns i fil 3 men har ingen träff i v53.
- **EDI-avtalet §4.3** (underrättelse och radering) som egen regel. v53 har EDI-D-041, 052, 071–074, 100, 133 och 141–143, men inget 043 och inget 075.
- **P-DE-085-39**: en elementrad som saknas i v53 och ska läggas till.

## 4. Motsägelser mot v53

| Punkt | Fil 3 och svarsmatrisen | v53 | Källa | Utfall |
|---|---|---|---|---|
| Svk 19, CRL | Larma och vänta med sändningen | Använd närmast föregående CRL och larma (E53/Svk34) | T A.3.2.1: föregående CRL används och larm går | v53 har rätt. Fil 3 ska rättas. |
| Ei 2, återkallelse | Hänvisar till "§7.3" | Ingen paragrafhänvisning | EDI-avtalet §7.5 | Fil 3 och svarsmatrisen har fel paragraf. |

I stickproven hittades inga andra motsägelser.

## 5. Stickprov mot källan (83 poster)

| Urval | Antal | Metod | Utfall |
|---|---|---|---|
| PRODAT-fält, slumpurval (frö 53) | 40 | Fältkod och R/O/D/– per meddelandetyp Z01–Z18, jämförda cell för cell med Excelkällan via `origin_cell_by_column`. Excelfilens SHA-256 är 0e38a929…, lika med registrets. | 40/40 stämmer |
| UTILTS-fält, slumpurval (frö 7) | 20 | EDIFACT-mappningen för varje fält (till exempel SG5/LOC+172/C517/3225) söktes i U 25.A r5 | 20/20 stämmer |
| Källavvikelser MC-01–MC-14 | 14 | Lästa mot P och T. MC-01 och MC-14 (E2SE5A-resten i Bilaga 4) och MC-09 (fält 313) kontrollerades direkt i källtexten. | 14/14 stämmer, och MC-09 stämmer med T §2.2 |
| Svarsposter i fil 3 | 9 | Svk 2, 8, 17, 19, 24 och 25, Q14, Q16 och Ei 2 | 7 stämmer, 2 fel (Svk 19 och Ei 2) |

Slutsats: fil 3 är ett tillförlitligt fältregister som stämmer med källorna och redan finns i v53. Fil 2 är en utökad kravspecifikation och ska behandlas som en annan version än vår KRAVSPEC. Det som ska föras in i v53 är P-DE-085-39, BFNAR 5.3, EDI-avtalet §4.3 och §7.5 samt EIFS 2026:8 5 kap. 1–2 §§. Svk 19 ska inte föras in.
