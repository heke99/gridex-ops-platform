# Kontroll av regelmatris v56 (omgång 21)

Rapporten skrivs av `bygg_v56.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.

## Indata

| Fil | sha256 |
|---|---|
| `regelmatris-v55/regler_v55.jsonl.gz` | `c1573cff2caa317edfe953dec3e7f4ccbaeaae3346aae975893228563be1de76` |
| `regelmatris-v55/regler_v55_utanfor.jsonl.gz` | `65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630` |

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `unika_id` | samma id förekommer mer än en gång i v56 och arkivet | 0 | OK |
| `inga_omojliga_intervall` | giltig_fran > giltig_till | 0 | OK |
| `giltig_ej_null` | giltig_fran eller giltig_till är null | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava "26.A r4" och giltig_till inte 2027-03-31 eller tidigare | 0 | OK |
| `a1_formatfel_utan_forbehall` | formatfelet i 7111 och ERC 41/42 i samma fält utan förbehållet om negativt CONTRL | 0 | OK |
| `a2_felposition_efter_syntax` | definitionen av {felposition_i_7111} säger att värdet prövas efter godkänd syntax | 0 | OK |
| `a3_316_ingen_kontroll_z14_z15` | fält 316 i Z14/Z15 (inte INFO) med "Ingen kontroll, varken …" | 0 | OK |
| `a4_ensamt_referensfel` | E66 fält 226 med den gamla meningen om ensamt referensfel | 0 | OK |
| `a5_e2se6a_aktuell_efter_overgang` | regelrad som gäller efter 2027-04-14 och anger E2SE6A som aktuell profil utan E2SE7A | 0 | OK |
| `a6_bara_26A_utan_slutdatum` | KÄLLA/HÄRLEDD med bara 26.A som källa, utan utgåva och slutdatum (undantag: 15 rader vars text själv anger 27.A-perioden) | 0 | OK |
| `a7_dubbel_utgava_utan_belagg` | rad med utgåvan "26.A r4 + 27.A r1" utan 27.A-hänvisning, eller i de prövade flikarna utan jämförelse i omgång 21 | 0 | OK |
| `a8_s19_utan_startdatum` | regelrad i "Marknadsfält energidelning" (KÄLLA/HÄRLEDD) eller ENERGI-Z14S/V48-B09/V48-B09-SVAR utan giltig_fran | 0 | OK |
| `a9_z04a_260_tackning` | fält 260 i Z04A (27.A) saknar rad 2027-04-01–06-30, eller paret ansluter inte | 0 | OK |
| `a10_rollbrist_skild_fran_faltfel` | fält 260-raderna skiljer inte rollbrist från okänt eller ogiltigt områdes-id | 0 | OK |
| `luckor_har_rad` | lucka L-V56-* utan luckrad | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v56 utan ändringspost | 0 | OK |
| `varje_post_har_kalla` | ändringspost utan källa, citat, motiv eller fynd | 0 | OK |
| `radantal` | v56 = v55 + nya rader | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

| Säkerhet | v55 | v56 | Skillnad |
|---|---|---|---|
| BESLUT | 74 | 75 | +1 |
| GRIDEX | 962 | 962 | +0 |
| HÄRLEDD | 7590 | 7590 | +0 |
| INFO | 4406 | 4406 | +0 |
| KÄLLA | 31721 | 31721 | +0 |
| LUCKA | 8 | 22 | +14 |
| PROV | 5156 | 5156 | +0 |
| **Summa** | **49917** | **49932** | **+15** |

## Ändrade rader per fynd

| Fynd | Rader | Poster |
|---|---|---|
| A-1 | 5 | 14 |
| A-2 | 1 | 1 |
| A-3 | 18 | 46 |
| A-4 | 2 | 7 |
| A-5 | 13 | 104 |
| A-6 | 3710 | 8937 |
| A-7 | 1759 | 3530 |
| A-8 | 41 | 82 |
| A-9 | 2 | 7 |
| A-10 | 2 | 5 |
| **Unika rader** | **5547** | **12733** |

## Utfall per fynd

| Fynd | Utfall |
|---|---|
| A-6 | 3696 rader fick slutdatum 2027-03-31; 2165 har 27.A-rad för samma huvudtyp och fält, övriga står i luckor. 15 rader vars text själv anger 27.A-perioden är inte ändrade. |
| A-7 | 1753 rader belagda med jämförelse mot 27.A-raderna; 5 rader återställda till 26.A r4 med slutdatum. |
| Luckor | 14 luckrader: V56-LUCKA-27A-01 (Elementstruktur, 651 rader), V56-LUCKA-27A-02 (Z06 fältprover, 239 rader), V56-LUCKA-27A-03 (Flöden och byggregler, 108 rader), V56-LUCKA-27A-04 (Segmentstruktur, 108 rader), V56-LUCKA-27A-05 (Krav från kodflikar, 88 rader), V56-LUCKA-27A-06 (Kvittens och fel, 73 rader), V56-LUCKA-27A-07 (Fältkombinationer avslut, 61 rader), V56-LUCKA-27A-08 (Z04D fältprov och beslut, 60 rader), V56-LUCKA-27A-09 (Fält per meddelande, 40 rader), V56-LUCKA-27A-10 (APERAK fält, 7 rader), V56-LUCKA-27A-11 (Fält för mätdata v49, 7 rader), V56-LUCKA-27A-12 (Kvittensregler avslut, 6 rader), V56-LUCKA-27A-13 (Z09FG fält i svensk el, 6 rader), V56-LUCKA-27A-14 (övriga flikar (Avslut tryckta ärendepar: 3; Beslut 2026-12-05: 3; Bygg varje meddelande: 3; E fält i svensk el: 1; E gruppomfång: 2; E svensk elprocess: 1; Frister Z01 och Z02: 2; Fält för mätvärden v44: 1; Fält som styr byggval v43: 1; Fält vid leverantörsbyte v46: 4; Fältkatalog DDQ DGI: 1; Grupper Z01 och Z02: 2; Grupper för Z13 och Z14: 1; Gränsprov för S02 och 50 MW: 1; Kvittensfält Z04A och Z25: 1; Kvittensfält avslut: 1; Kvittenskoder avslut: 1; Källbesked energidelning v48: 1; Källbesked för mätdata v49: 1; Källbesked för period v45: 1; Källbeslut Z04A och Z25: 1; Källbeslut Z15 och Z18: 1; Marknadsfält Z13 och Z14: 4; Marknadsfält Z15 och Z18: 3; PRODAT produkt- och fältval: 3; Regler för energidelning v48: 2; Regler för mätdata v49: 1; Regler för rapportprofiler v45: 1; Regler som styr byggval v43: 1; Regler vid leverantörsbyte v46: 3; S02 och exakt 50 MW: 1; Svensk energidelning: 2; Svensk mätvärdesåtkomst DGI: 1; Svenska avslutsprocesser: 1; Undertypsval Z04A och Z25: 2; Z03L LK gruppomfång: 1; Z04C produktfamiljer: 2; Z04D och Z10M byggvillkor: 3; Z04D och Z10M fält: 4; Z04L LK marknadsflöden: 1; Z04L LK produktkoder: 3; Z09B fält i svensk el: 3; Z09D fält i svensk el: 3; Z09D gruppomfång: 1; Z09FG gruppomfång: 1; Öppna driftbevis: 1), 82 rader) |

## Undantag i A-6

Raderna har bara 26.A som källa men anger själva vad som gäller från 27.A (2027-04-01). De delas inte i denna omgång: `RP-06`, `P-DE-043-16`, `P-DE-099-16`, `Z03C-F-312`, `Z04C-F-312`, `Z09FG-F-REQUEST`, `Z09B-F-312`, `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`, `V43-S02-F07`, `AP-PRODAT-UNH0057`, `Z15V-F-312`, `Z15VH-F-312`, `Z15C-F-312`, `Z18V-F-312`, `V49-PRO-R-FORM-G`.
