# Förarbete till regelmatris v56: granskare C:s fynd och ägarbesluten 2026-12-10

Skrivet för hand 2026-12-10. Den låsta regelmatrisen v55 (`../regelmatris-v55/`, låst om efter ägarbesluten 2026-12-10; `regler_v55.jsonl.gz` sha256 `271b3b39…7971`) är inte ändrad. Katalogen innehåller rättelser av de fynd från omgång 2 av slutgranskningen av v55 som `GRANSKNING_v55.md` för till nästa matrisomgång. Den innehåller också de delar av ägarbesluten 2026-12-10 (Ä1, Ä5, Ä12 i `AGARBESLUT_v55.md`) som var hänvisade dit. Rättelserna är skrivna så att v56-bygget kan anropa dem direkt.

| Fil | Innehåll |
|---|---|
| `v56_granskare_c.py` | Rättelserna `V56-C1` och `V56-C5` (`kor(ut, logg, krav)`), `V56-A12` och `V56-A1` (`kor_agarbeslut(ut, logg, krav)`) och sex kontroller (`kontroller(ut)`). Samma radformat och samma ändringslogg som v55 (`v55_gemensamt.Logg`). |
| `prova_v56_granskare_c.py` | Prövar rättelserna mot den låsta v55 (sha256-kontrollerad) och skriver `ANDRINGAR_v56_granskare_c.tsv`. Med `--kontrollera` skriver den ingenting och jämför bara. |
| `ANDRINGAR_v56_granskare_c.tsv` | 53 ändringsposter i 23 rader, i samma format som `ANDRINGAR_v55.tsv`. Inga nya rader. |

Kör `python3 -I prova_v56_granskare_c.py --kontrollera`. Prövningen kräver fem saker:
- Varje ny kontroll har träffar i v55 och är tom efter rättelserna.
- Bara de 23 raderna ändras.
- Varje ändrat fält har exakt en post i loggen.
- v55:s kontroll `aktuell_profil_e2se6a_efter_overgang` får inga nya träffar.
- Raderna i C-2 beskriver inte perioden från 2027-07-01 (samma mönster som v55:s `n07_en_period_per_rad`, utom "ERC 42 med A904 260"; se nedan).

## Rättelser

| Fynd-id | Grund | Rader | Vad |
|---|---|---|---|
| V56-C1 | C-1, D-5 | `AP-PRODAT-UNH0057-MOTTAG-2027-04-14`, `FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14`, `BYGG-P-02-MOTTAG-2027-04-14`, `FK-AP-PRODAT-UNH0057` | Mottagningsraderna (riktning "tar emot", 2027-04-01–04-14) beskriver bara mottagning av närmast föregående version E2SE6A (T 24.A r7 §1.4). Texten "E2SE6A i aktuell profil" och byggreglerna för sändning med E2SE6A är borta. `BYGG-P-02-MOTTAG` hittades av den nya kontrollen och låg utanför C:s lista. `FK-AP-PRODAT-UNH0057` slutar 2027-03-31 och har nu utgåvan "26.A r4" (D-5). |
| V56-C5 | C-5 | `DGI-PROFILE`, `P-DE-043-16`, `P-DE-099-16`, `Z09B-K-EL-P26`, `FT-08` | Förväntat beteende och testfall anger E2SE6A med period, som regeltexten. `FT-08` gäller från 2027-04-01 men beskrev januari–mars (S17 i E2SE6A). Nu anges radens period först (S19 i E2SE7A, V48-B09), och januari–mars står som datumsatt historik. `FT-08` och `Z09B-K-EL-P26` hittades av den nya kontrollen. |
| V56-A12 | Ä12 (C-2) | `MSG-P-Z04A`, `Z04AZ25-R-A-BIL`, `Z04AZ25-K-F260-A-ROLE`, `Z04A-BILATERAL`, `V32-AK-Z04A-OTHER-BILAT`, `Svk5`; skälet i `P27-PF-Z04A-260`, `-SVAR`, `-LUCKA`, `V32-S-01-LUCKA`, `Z04A-P27-ACK` | Ägaren följde källan i Ä12. Fält 260 prövas för anvisad leverantör hela perioden till och med 2027-06-30. Saknat fält ger ERC 41, och okänt område eller ett område där mottagaren inte är anvisad leverantör ger ERC 42 med A904 260. Z04A avvisas inte för saknade förutsättningar hos mottagaren, och sistahandsrollen prövas inte i perioden. "Tas alltid emot" är borta. B4-radernas skäl säger nu att bara sistahandsdelen börjar 2027-07-01. Regeltexten i de raderna är oförändrad. |
| V56-A1 | Ä1 (C-4) | `VE-02`, `REV4-FLOW-08`, `REV4-FLOW-08-LUCKA` | 10 kap. 4 § i elmarknadslagen (rapportering till ett företag som elproducenten utsett) gäller från ikraftträdandet 2027-01-01 (SFS 2026:1282 1 §), som radernas egen text säger. `VE-02` behåller rollerna (10 kap. 3 §) utan datum och hänvisar till `REV4-FLOW-08` för 4 §. `REV4-FLOW-08` och dess GRIDEX-del gäller från 2027-01-01. Kontrollen hittade `REV4-FLOW-08`, som redan var en egen rad för 4 §. Därför behövdes ingen ny rad. Om ellagen (1997:857) har en motsvarande skyldighet före 2027-01-01 är inte prövat mot lagtexten. |

**Ä5 (C-3)** ändrar inget i datat. Ägaren valde "ingen kontroll" som grundval för grå fält, och då är de 241 raderna för fält 316, bland dem de sex för Z14S och Z15S, redan rätt. Matrisen anger fortsatt båda utfall som källan tillåter. Gridex undantag per fält skrivs som GRIDEX-rader i steg 6.

**Måste med i v56:s kontrollmodul.** v55:s `n07_en_period_per_rad` underkänner en rad för perioden till och med 2027-06-30 som nämner "ERC 42 med A904 260". Efter Ä12 gäller just den prövningen i perioden, för anvisad leverantör. I v56 ska mönstret för period A därför bara underkänna sistahandsdelen ("från 2027-07-01", "bör avvisas", "prövas mot fält 260"), inte "ERC 42 med A904 260".

Nya kontroller, som läggs i v56:s kontrollmodul:
- `mottagningsrad_utan_sandtext`: en mottagningsrad till och med 2027-04-14 får inte innehålla "i aktuell profil" eller "sänt APERAK".
- `utgava_26a_27a_slutar_fore_27a`: en rad med utgåvan "26.A r4 + 27.A r1" får inte sluta före 2027-04-01.
- `z04a_tas_alltid_emot_fore_0701`: ingen regelrad som gäller någon dag till och med 2027-06-30 får säga att Z04A "tas alltid emot".
- `b4_hela_260_fran_0701`: inget skäl får säga att hela prövningen av fält 260 börjar 2027-07-01.
- `elmarknadslagen_10_4_fore_2027`: en regel ur elmarknadslagen 10 kap. 4 § får inte gälla före 2027-01-01.
- `e2se6a_i_facit_efter_overgang`: en regelrad som gäller efter 2027-04-14 får inte ha E2SE6A i förväntat beteende eller testfall utan period eller övergångsord inom 200 tecken. Den fyller luckan i v55:s `kraver_e2se6a`, som bara läser fältet regel.

## Granskning

Rättelserna är skrivna av granskare C på ägarens uppdrag. C är därmed medförfattare och kan inte granska dem. De ska prövas av en granskare som inte har skrivit dem, innan v56 byggs och låses.
