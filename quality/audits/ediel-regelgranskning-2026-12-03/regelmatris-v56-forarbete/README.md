# Förarbete till regelmatris v56: granskare C:s fynd

Skrivet för hand 2026-12-10. Den låsta regelmatrisen v55 (`../regelmatris-v55/`, versions-id `regelmatris-v55-omg20-76d5b350e06e`) är inte ändrad. Katalogen innehåller rättelser av de fynd från omgång 2 av slutgranskningen av v55 som `GRANSKNING_v55.md` för till nästa matrisomgång. Rättelserna är skrivna så att v56-bygget kan anropa dem direkt.

| Fil | Innehåll |
|---|---|
| `v56_granskare_c.py` | Rättelserna `V56-C1` och `V56-C5` (`kor(ut, logg, krav)`) och tre kontroller (`kontroller(ut)`). Samma radformat och samma ändringslogg som v55 (`v55_gemensamt.Logg`). |
| `prova_v56_granskare_c.py` | Prövar rättelserna mot den låsta v55 (sha256-kontrollerad) och skriver `ANDRINGAR_v56_granskare_c.tsv`. Med `--kontrollera` skriver den ingenting och jämför bara. |
| `ANDRINGAR_v56_granskare_c.tsv` | 25 ändringsposter i 9 rader, i samma format som `ANDRINGAR_v55.tsv`. |

Kör `python3 -I prova_v56_granskare_c.py --kontrollera`. Prövningen kräver fyra saker:
- Varje ny kontroll har träffar i v55 och är tom efter rättelserna.
- Bara de nio raderna ändras.
- Varje ändrat fält har exakt en post i loggen.
- v55:s kontroll `aktuell_profil_e2se6a_efter_overgang` får inga nya träffar.

## Rättelser

| Fynd-id | Grund | Rader | Vad |
|---|---|---|---|
| V56-C1 | C-1, D-5 | `AP-PRODAT-UNH0057-MOTTAG-2027-04-14`, `FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14`, `BYGG-P-02-MOTTAG-2027-04-14`, `FK-AP-PRODAT-UNH0057` | Mottagningsraderna (riktning "tar emot", 2027-04-01–04-14) beskriver bara mottagning av närmast föregående version E2SE6A (T 24.A r7 §1.4). Texten "E2SE6A i aktuell profil" och byggreglerna för sändning med E2SE6A är borta. `BYGG-P-02-MOTTAG` hittades av den nya kontrollen och låg utanför C:s lista. `FK-AP-PRODAT-UNH0057` slutar 2027-03-31 och har nu utgåvan "26.A r4" (D-5). |
| V56-C5 | C-5 | `DGI-PROFILE`, `P-DE-043-16`, `P-DE-099-16`, `Z09B-K-EL-P26`, `FT-08` | Förväntat beteende och testfall anger E2SE6A med period, som regeltexten. `FT-08` gäller från 2027-04-01 men beskrev januari–mars (S17 i E2SE6A). Nu anges radens period först (S19 i E2SE7A, V48-B09), och januari–mars står som datumsatt historik. `FT-08` och `Z09B-K-EL-P26` hittades av den nya kontrollen. |

Nya kontroller, som läggs i v56:s kontrollmodul:
- `mottagningsrad_utan_sandtext`: en mottagningsrad till och med 2027-04-14 får inte innehålla "i aktuell profil" eller "sänt APERAK".
- `utgava_26a_27a_slutar_fore_27a`: en rad med utgåvan "26.A r4 + 27.A r1" får inte sluta före 2027-04-01.
- `e2se6a_i_facit_efter_overgang`: en regelrad som gäller efter 2027-04-14 får inte ha E2SE6A i förväntat beteende eller testfall utan period eller övergångsord inom 200 tecken. Den fyller luckan i v55:s `kraver_e2se6a`, som bara läser fältet regel.

## Väntar på ägaren

Följande rättas inte här, eftersom utfallet hänger på ett ägarbeslut i `../regelmatris-v55/AGARBESLUT_v55.md`:
- **C-2** (sex rader säger att Z04A "tas alltid emot" april–juni 2027): Ä12.
- **C-3** (fält 316 i Z14S och Z15S): Ä5.
- **C-4** (`VE-02`, 10 kap. 4 § från 2027-01-01): Ä1.

## Granskning

Rättelserna är skrivna av granskare C, som därmed är medförfattare och inte kan granska dem. De ska prövas av en granskare som inte har skrivit dem, innan v56 byggs och låses.
