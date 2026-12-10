# Kontroll av regelmatris v57 (omgång 22)

Rapporten skrivs av `bygg_v57.py`. Bygget skriver ingenting om någon kontroll är FEL.

## Indata

| Fil | sha256 |
|---|---|
| `regelmatris-v56/regler_v56.jsonl.gz` | `df1bb6f05fd6be16d2fa1c0ff8700c3cdac530542f232655d9b6949ed43e5606` |
| `regelmatris-v56/regler_v56_utanfor.jsonl.gz` | `65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630` |

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `unika_id` | samma id mer än en gång i v57 och arkivet | 0 | OK |
| `radantal` | v57 har samma antal rader som v56 | 0 | OK |
| `inga_omojliga_intervall` | giltig_fran > giltig_till | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare | 0 | OK |
| `u1_en_period_per_rad` | U-1-rad som slutar 2027-03-31 men nämner E2SE7A i regel, förväntat beteende eller testfall | 0 | OK |
| `u1_hanvisning_finns` | U-1-rad hänvisar till en 27.A-rad som inte finns | 0 | OK |
| `u2_belagd` | U-2-rad utan utgåvan "26.A r4 + 27.A r1" och 27.A-jämförelse | 0 | OK |
| `a6_bara_26A_utan_slutdatum` | rad med bara 26.A som källa utan utgåva och slutdatum, inklusive undantagen från omgång 21 | 0 | OK |
| `f316_r_d_ingen_kontroll` | fält 316 (R eller D, inte INFO) med "Ingen kontroll, varken …" | 0 | OK |
| `f316_d_utan_villkor` | D-rad för fält 316 som tillåter 41 utan villkoret | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v57 utan ändringspost | 0 | OK |
| `varje_post_har_kalla` | ändringspost utan källa, citat, motiv eller fynd | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

| Säkerhet | v56 | v57 |
|---|---|---|
| BESLUT | 75 | 75 |
| GRIDEX | 962 | 962 |
| HÄRLEDD | 7590 | 7590 |
| INFO | 4406 | 4406 |
| KÄLLA | 31721 | 31721 |
| LUCKA | 22 | 22 |
| PROV | 5156 | 5156 |

## Ändrade rader per fynd

| Fynd | Rader | Poster |
|---|---|---|
| U-1 | 10 | 73 |
| U-2 | 5 | 15 |
| F316-R | 164 | 428 |
| F316-D | 6 | 6 |
| **Unika rader** | **185** | **522** |

## Fält 316 som inte ändrats

Raderna har kvar "Ingen kontroll, varken om fältet finns eller saknas", eftersom fältet inte används i varianten och därför aldrig ger avvisning (N05):

| Status | Rader |
|---|---|
| används inte: ANVÄND REGISTER 1 | 10 |
| används inte: D-FALSKT | 20 |
| används inte: Fält 316 (Land-elanvändare) i Z14N: – (u | 1 |
| används inte: O-KOPIA | 4 |
| används inte: UTELÄMNA | 4 |
| används inte: Utelämna NAD+UD med alla delar i Z14N. | 1 |
| används inte: Utelämna hela NAD+UD och dess delar. | 6 |
| används inte: Utelämna i utgående meddelande för denna | 1 |
| används inte: Utelämna vid sändning. | 8 |
| används inte: – · Utelämna | 16 |

## U-1 och U-2

| Rad | Fynd | Åtgärd |
|---|---|---|
| `P-DE-043-16` | U-1 | slutar 2027-03-31; efterföljande period: P27-R1-312-PROFILE och P27-PF-Z01L-312 med flera (en per undertyp) |
| `P-DE-099-16` | U-1 | slutar 2027-03-31; efterföljande period: P27-AP-UNH0057 och V55-D35-KVITTENS-APERAK-SAND |
| `Z03C-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z03C-312 |
| `Z04C-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z04C-312 |
| `Z09B-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z09B-312 |
| `AP-PRODAT-UNH0057` | U-1 | slutar 2027-03-31; efterföljande period: P27-AP-UNH0057 och V55-D35-KVITTENS-APERAK-SAND |
| `Z15V-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z15V-312 |
| `Z15VH-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z15VH-312 |
| `Z15C-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z15C-312 |
| `Z18V-F-312` | U-1 | slutar 2027-03-31; efterföljande period: P27-PF-Z18V-312 |
| `RP-06` | U-2 | båda utgåvorna; jämförda fält: Z03C 223, Z04C 223, Z05C 223 |
| `Z09FG-F-REQUEST` | U-2 | båda utgåvorna; jämförda fält: Z09F 217, Z09F 223 |
| `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR` | U-2 | båda utgåvorna; jämförda fält: Z06E 223, Z09E 223 |
| `V43-S02-F07` | U-2 | båda utgåvorna; jämförda fält: Z04D 213, Z10M 213 |
| `V49-PRO-R-FORM-G` | U-2 | båda utgåvorna; jämförda fält: Z13V 223, Z13V 311 |
