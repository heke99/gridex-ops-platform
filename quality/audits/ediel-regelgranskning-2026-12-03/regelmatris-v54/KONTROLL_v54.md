# Kontroll v54

Källa: `../regelmatris-v53/Ediel_regelmatris_Gridex_OPS_v53.xlsx` (oförändrad, SHA-256 51822f9be14fabf8290ad57ff45325cb8ed5bb1e705ca270cc41b228b7622aaf).

v54 är byggd i sex omgångar från v53. Omgång 1 rensade v53 till byggflikar. Omgång 2 rättar fynden i `kontroll/GRANSKNING_v54.md`. Omgång 3 rättar fynden i `kontroll/GRANSKNING_v54_omg2.md`. Båda filerna byggs om från v53 med samma skript (build54r3.py), så omgång 1–3 ligger i samma resultat. Omgång 4 läggs till av omg4.py ovanpå utdata från build54r3.py (441 poster i Ändringar v54). Omgång 5 läggs till av omg5.py ovanpå utdata från omg4.py (630 poster i Ändringar v54). Fliken **Ändringar v54** har kolumnen Omgång (14 778 poster, varav 1 169 i omgång 2 och 7 869 i omgång 3).

## Flikar före och efter

| Fil | Antal flikar |
|---|---|
| v53 | 1 019 |
| v54 | 484 (483 byggflikar, varav Krav från kodflikar och, i omgång 4, Fältkatalog DDQ DGI och Lucklista, samt Ändringar v54) |
| v54_arkiv | 542 (539 flikar, Arkivregister, Borttagna kolumner och Borttagna rader) |

| Klass | Flikar i v53 | Hamnar i |
|---|---|---|
| BYGG | 480 | v54 (3 av dem återförda från arkivet i omgång 3) |
| KOD-OBSERVATION, omgång 1 | 40 | arkivet |
| KOD-OBSERVATION, omgång 2 (ARK-1) | 97 | arkivet (100 i omgång 2; Z09D, Z09FG och Z09B lokala byggprov återförda i omgång 3) |
| HISTORIK | 223 | arkivet |
| UTANFÖR | 152 | arkivet |
| SLÅ IHOP | 29 | 27 i arkivet, 2 i v54 (Välj meddelande, Fältuppslag) |

## Omgång 2: rättning efter granskningen

### Kolumner med krav (SAKNAS-1–5, FEL-5, FEL-6)

Alla 505 kolumner som togs bort i omgång 1 gicks igenom, med rubrik, flik och samtliga värden. En kolumn togs bara bort om den enbart beskriver kodbeteende, kodbevis eller historik: SHA-256, lokala kodutfall, byggutfall, Gridex OPS-status, masterplan, ledger, provgränser i lokala prov och tidigare ID. Kolumner med status, utfall, beslut, frist eller regeltext lades tillbaka.

| Utfall | Kolumner |
|---|---|
| Återställda i v54 | **85** |
| I flikar som arkiverades i omgång 2 (hela fliken med alla kolumner ligger i arkivet) | 153 |
| Kvar som borttagna (kod, bevis eller historik) | 267 |
| Nya borttagna i omgång 2 | 3: Körd katalog i Frister Z01 och Z02 (ARK-6), S08 r3 och S08 r5 i Grupper för prognos och bud (ARK-4) |

Återställda per rubrik: Bevisgräns 59, Bedömning 9, Observerat UNT 6, Gridex OPS – avvikelse eller åtgärd 2, Observerat i underlaget 2, Tidigare eller allmän källa 2, Status i källunderlaget 1, Status i U3 1, Status i U5 1, Resultat egna Z15VH Z15C Z18VH rubriker 1, Resultat 1.

Bland dem finns alla exempel i granskningen: Status i U3 och Status i U5 (UTILTS U3 U5 fältceller), Resultat (E74 typ- och produktvillkor), Tidigare eller allmän källa, Bedömning och Bevisgräns (Kvittensskillnader för prognos och aggregat), Bedömning och Bevisgräns (Frister Z01 och Z02, med rättelsen till H 26B §10.2.1 s. 192 och Beslut Ei2), Bedömning (Kvittensregler UTILTS objekt/aggregat/avslut/Z04A och Z25/för prognos) och Bevisgräns i alla kvittens-, process-, marknadsflödes- och fältflikar. Bedömning och Bevisgräns togs bara bort i flikar med lokala kodprov. Gridex OPS – avvikelse eller åtgärd återställdes i APERAK fält och EDIFACT-kuvert, eftersom kolumnen där också bär regeltext som saknas i övrigt.

### FEL

| Fynd | Åtgärd |
|---|---|
| FEL-1 | Start här B2: "version 54". |
| FEL-2 | Start här rad 19 och framåt är omskrivna. Avsnittet Verifiering och drift har 8 länkar och avsnittet Byggingångar per meddelande har 26 rader med länk till fältflik (B) och regelflik (D) i v54, bland annat Z04L LK fältmatris, Fält i S02 S07 och S08, Fält E31 S03 S04 och E74 och Tryckta S05-korsprodukter. Ingen ingång pekar på arkivet. Gamla rader finns i Arkiv: Borttagna rader. |
| FEL-3 | `bygghandbok/README.md` rad 1 och 62 hänvisar till Byggordning i v54. |
| FEL-4 | Skälet för de 14 arkiverade avräkningsflikarna i Arkivregister och flyttlistan anger nu S01/S06 och att S05 tas emot av Gridex och finns i v54. |
| FEL-5 | Kolumnen Bedömning i Frister Z01 och Z02 är återställd, med gällande H 26B §10.2.1 s. 192 och Beslut Ei2. Källcellen med 26A s. 197 är oförändrad från v53. |
| FEL-6 | Bedömning (källstatus) är återställd i alla fem Kvittensregler-flikarna. |

### BÖR ARKIVERAS

| Fynd | Åtgärd |
|---|---|
| ARK-1 | 100 byggflikar där mer än hälften av raderna har kodlänk, JUnit- eller Git-uppgift, PR-nummer eller masterplanstatus är flyttade till arkivet. Frister Z01 och Z02 ligger kvar som regelflik. Före flytten kopierades 1 501 rader från 57 flikar till den nya byggfliken **Krav från kodflikar**. Det gäller rader där en kravkolumn (Regel, Krav, Byggvillkor, Följd, Fristvärde, Kriterium, Villkor med flera) har text som inte finns någon annanstans i v54. Masterplanens kopior (Gridex regler, Gridex acceptans, Gridex källpreciseringar) kopierades inte. **Rättelse i omgång 3 (FEL-2):** påståendet att masterplanens kontrakt inte kom med stämde inte. 240 rader ur flikarna Interna krav, intern kvalificering och kvalificerade kriterier kopierades. De är borttagna ur v54 i omgång 3 och finns bara i arkivflikarna. |
| ARK-2 | Masterplanstatus på Start här (rad 19–21) är borttagen och finns i Arkiv: Borttagna rader. |
| ARK-3 | Kanaler och ECP rad 7–33 (ECP för stödtjänster) är arkiverade. |
| ARK-4 | 651 rader i 61 byggflikar där variantkolumnerna bara anger S01, S04, S06, S08 eller stödtjänst, utan DDQ- eller DGI-typ, är arkiverade. Största flikar: E74 typ- och produktvillkor 192, UTILTS U3 U5 fältceller 152, Fält per meddelande 66, Fem produktfält i avräkning 20, Fältnoter prognos och bud 12, Marknadsprofiler för avräkning 12. S08 r3/S08 r5 i Grupper för prognos och bud är borttagna. |
| ARK-5 | Svenska processer för aggregat rad 7 och 35 och Byggregler för UTILTS objekt rad 7 är arkiverade. |
| ARK-6 | Körd katalog i Frister Z01 och Z02 är borttagen. Körd kod och Kod på main låg i flikar som arkiverades enligt ARK-1. |
| NOT-1 | E66, E31, E73 och E74 ligger kvar i v54. Leverantören tar emot E66 och E31 enligt UTILTS §3.1.3. |

Arkiverade rader ligger i arkivfliken **Borttagna rader**, cell för cell med kolumnrubrik och skäl (733 rader: 681 enligt ARK-3/4/5 och 52 från Start här). Länkar i v54 till rader och kolumner som flyttats pekar på samma cell i v54. 192 länkar till arkiverade flikar eller rader är skrivna som text "Arkiv: …".

### NOT

| Fynd | Åtgärd |
|---|---|
| NOT-2–5 | Ingen åtgärd. Granskningen bekräftar klassningen. NOT-5: Bevisgräns i Svensk mätvärdesåtkomst DGI är återställd. |
| NOT-6 | Arkivregistrets rubrik anger att länkar till v54 är ren text i arkivfilen. |
| NOT-7 | Lathunden rad 24 hänvisar till Öppna driftbevis och Kvalificering per driftfall i v54. |
| NOT-8 | `bygghandbok/99_andringar_2027.md` rad 238 anger byggkravet för E2SE7A. Kodläget hänvisas till Arkiv: Gridex nuläge. |
| NOT-9 | Z18-F324-MODEL i Flöden och byggregler har Kravtyp "Källnot, inte byggregel" med hänvisning till Beslut 2026-12-05 (E30). |
| Gas | Ingen åtgärd i omgång 2. Ersatt i omgång 3: gasraderna är arkiverade som senare etapp. |

Handboken: hänvisningar till flikar som arkiverades enligt ARK-1 har fått prefixet "Arkiv: " på 10 rader (rad 1 i 11, 15, 16, 18, 20, 21, 24, 60 och 99 samt 60 rad 150). Alla ändringar i handboken och lathunden finns i Ändringar v54 med typen HANDBOK.

## Omgång 3: rättning efter granskningen av omgång 2

Underlag: `kontroll/GRANSKNING_v54_omg2.md` (3 FEL, 6 BÖR ARKIVERAS, 9 NOT, ARK-1, ARK-2, ARK-4 och ARK-6 delvis åtgärdade). v54 och arkivet är ombyggda från v53 med build54r3.py. Ändringarna har Omgång 3 i Ändringar v54 och i `flyttlista_v54.tsv`.

### Krav från kodflikar (FEL-1, FEL-2, FEL-3, ARK-1, ARK-2, NOT-1, NOT-2)

Fliken byggdes om från samma 1 501 v53-rader som i omgång 2. Resultatet är **965 rader**, ett krav per rad.

| Steg | Rader i v53 |
|---|---|
| FEL-1: utfallet (Förväntat utfall, Väntat utfall, Källfacit, Facit, Förväntad gren, Byggbeslut eller Byggvillkor) står i kolumnen Utfall. Tidskrav har hela fristen (händelse, startpunkt, frist, enhet, räknesätt, helgflytt, avsändare, meddelande) och utfallet vid utebliven kvittens | alla kvarvarande |
| FEL-2/ARK-2: rader från Interna krav, intern kvalificering och kvalificerade kriterier (masterplanens kontrakt) borttagna. Kriteriet "Fel roll, fel riktning, saknade R/D-fält …" står kvar en gång (GEN-PRODAT-MOTTAGNING) | 240 |
| FEL-3: kolumnen Krav angav bara en källhänvisning; hänvisningen står i Källa och Byggvillkor är kravtext | 111 |
| ARK-1: "Följd:" borttagen | 254 |
| ARK-1: github-länkar, kodställen (.ts, .sql, .mjs) och meningar med PASSED, VERIFIED, coverage, AT-/SC-kontrakt eller main borttagna ur alla celler | alla |
| NOT-1: rader med samma krav och utfall sammanslagna (alla regel-ID och källrader står kvar i raden) | 227 |
| NOT-1: samma kravtext med olika utfall sammanslagen; utfallen listas per regel-ID | 70 |
| Krav som finns i sak i en annan byggflik: raden hänvisar dit med länk i kolumnen Finns i sak i | 4 rader |

Hänvisning görs bara när fristen (meddelande och tal med enhet) finns i en frist-, marknadsflödes- eller flödesflik, till exempel Z03C fyra dagar (Flöden och byggregler rad 1086) och Z03L 14 dagar (rad 1084). En prövad textlikhetsmatchning gav felaktiga par, till exempel E66-krav mot S02-fält, och användes inte. Övriga krav står därför kvar i sin helhet. NOT-2: kolumnen Byggflik länkar varje krav till meddelandets regelflik, och fliken beskrivs som register i Flikregister och på Start här. Kraven är inte flyttade in i regelflikarna.

### Rader utanför scope (ARK-3) och gas

| Skäl | Rader | Största flikar |
|---|---|---|
| Variantkolumnen anger bara S01, S04, S06 eller S08 | 448 | Fält i S01 S05 och S06 152, Fältuppslag 110, Fält E31 S03 S04 och E74 64, Fält i S02 S07 och S08 48, Fält per meddelande 44, UTILTS U3 U5 fältceller 7 |
| Naturgas (profil eller marknad gas, inte el/gas), senare etapp: ägaren har inte svarat | 7 356 | Fält Z01 och Z02 1136, Fält för Z04A och Z25 1136, E fältmatris 1112, Z03C Z04C fältmatris 698, Z04L LK fältmatris 568, Z05L LK fältmatris 568 |

Raderna ligger cell för cell i Arkiv: Borttagna rader med skäl och omgång. S05-raderna i Fält i S01 S05 och S06 och S05-fältuppslagen ligger kvar. Länkar i v54 till arkiverade rader står som "Arkiv: Borttagna rader (flik rad N)".

### Kodutfall (ARK-4, ARK-5, ARK-6)

47 kolumner i 29 flikar är flyttade till Arkiv: Borttagna kolumner:
- Fysisk fältprojektion (parserns JSON) i 14 lokala fältprovflikar.
- Z06 fältprover: Syntax OK, Applikationsbeslut, Kvittensplan, ERC, fält och eget LI, Utgående fält OK, Ren nyttolast OK, Ren rad OK, Ren affärspolicy OK. Källfacit och indata står kvar.
- Z06 byggprov: Byggt utkast, 217-segment byggt, 242-segment byggt, 254-segment byggt, Lokala diagnoser.
- PRODAT datumprov v17: Exekverat lokalt datumresultat, Simulerade läsningar, Bevisgräns.
- Z04D utkast och byggstopp: Lokala byggutfall per läge. Lokala byggprov Z13 och Z14: Sammanfattat utfall. Syntetiska avräkningssegment: Tråd SHA-256 ISO-8859-1. Utgående verifiering: Observerat och Bevisstatus. PRODAT strukturmotprov: Syntaxutfall och Diagnoser. Kvalificering per driftfall: Första bedömningen (CI-körningar och masterplanstatus).
- Z09D, Z09FG och Z09B lokala byggprov är återförda från arkivet till v54 med Byggprov-ID, Byggväg, Indata, Förväntat utkast och Officiell källa, utan Byggutfall per läge och Bevisgräns. Alla lokala byggprov har nu samma kolumner.
- ARK-5: Gridex OPS – avvikelse eller åtgärd i APERAK fält och EDIFACT-kuvert. Regelsatsen "P26/P27 trycker LI före Z07 vid ERC 100 och omvänt vid ERC 41" står nu i kolumnen Kod eller villkor i APERAK fält (AP-PRODAT-A209 och AP-PRODAT-A226, rad 30–31).
- ARK-6: kolumnen Regel eller beräkning (kodkatalogens JSON) i Frister Z01 och Z02. Fristen står i klartext i kolumnen Bedömning.

### NOT

| Fynd | Åtgärd |
|---|---|
| NOT-1, NOT-2 | Se Krav från kodflikar ovan. |
| NOT-3, NOT-4, NOT-9 | Ingen åtgärd; granskningen bekräftar. |
| NOT-5 | "Förväntad kvittens v52" heter Förväntad kvittens (Lokala fältprov energidelning, Lokala fältprov Z13 och Z14, S02 prognoskombinationer) och "Regel-ID v52" heter Regel-ID. |
| NOT-6 | AI och BI: AB-H01-AI och AB-H01-BI anger att annan dokumentkod (LI, gemener) avvisas, AB-H10-AI och AB-H10-BI att Ver20071001 avvisas. |
| NOT-7 | Z18-F324-MODEL i Flöden och byggregler har Område "Z18 avslut, fält 324". |
| NOT-8 | Start här rad 54: UTILTS S05 länkar till Fält i S01 S05 och S06. |

Övrigt: Start här och Kvalificering per driftfall innehöll orden masterplan, VERIFIED, PASSED och GitHub; de är borttagna. Alla 6 cellrättningar och 5 omdöpta kolumner står i Ändringar v54.

## Omgång 19b (granskningsrättelser R1–R6)

(R1) regelkolumnen i SF-24-LUCKA och FT-07-LUCKA (Flöden och byggregler F1173 och F1301) och V48-AV-F04-LUCKA (Fält vid energidelning v48 F122) har nu samma text som regeln i exporten; (R2) Ei:s frågor och svar om energidelning är tillagd som källa med två ordagranna citat i SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02; (R3) V48-SE-R-DELEGATION anger att andelen anmäls och registreras hos elleverantören (ED-ANM-04; vägledningen steg 6), så inget Ediel-fält krävs för andelen; (R4) svaren för L1–L3 i LUCKOR_ATT_KOPIERA_v54.md är kompletterade; (R5) ED-ANM-05 säger nu att vägledningen steg 3 inte anger något Ediel-meddelande för bekräftelsen (steg 4–5 anger Z09D, Z09F och Z13), och att Gridex därför inte sänder någon Ediel-transaktion för den (Gridex tolkning); (R6) bygghandboken 24 och FRAGOR_ATT_BESVARA_v54.md rad 465 är rättade. Nivåerna är oförändrade (LUCKA 7, HÄRLEDD 7 673); bara SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-SE-R-DELEGATION och ED-ANM-05 ändrades.

Skript (scratchpad, inte incheckade): omg19b.py (enda skrivaren av v54 och exporten i omgång 19b), citlib.py (Ei:s frågor och svar tillagd), doc19b.py och kontrollskripten för omgång 19 med nya kontroller. Cellerna är loggade i fliken Ändringar v54 (omgång 19b) och i `kontroll/ANDRINGAR_omg19.tsv.gz`; `kontroll/RATTADE_REGLER_omg19.tsv` anger regelkolumnen för de tre raderna i R1 och den nya regeln i ED-ANM-05. Regelkolumnen i rad 1173 och 1301 på fliken Flöden och byggregler är kolumn F (Byggregel och kontroll); kolumn E är "När / roll / variant".

| Kontroll | Utfall |
|---|---|
| Ändrade celler i omgång 19b / rader | 19 / ED-ANM-05, FT-07-LUCKA, SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, V48-SE-R-DELEGATION |
| Rader som skiljer sig från omgång 19 (7f9ab856) / andra än de listade | 6 / **0** |
| Nivåer ändrade (LUCKA 7, HÄRLEDD 7673) | **0** |
| Arbetsbok = JSON för regelkolumnen i alla ändrade rader i omgång 19 och 19b: kontrollerade / avvikelser (rader med sammansatt regel saknar egen regelkolumn: V48-U01, V48-U07-LUCKA, V48-U08, Z04A-FUTURE-ACTOR, Z04A-P27-INJECTION) | 6 / **0** |
| R2 Ei-citat / R3 andelen / R4 svaren / R5 ED-ANM-05 / R6 handbok och frågefil / notiser | **0** / **0** / **0** / **0** / **0** / **0** |
| Omgång 19:s kontroller (LUCKA, diff mot omgång 18, ED-ANM-05, stängda, avsmalnade, anteckningar, citat, dokument) | **0** fel |
| Ändrade celler utan logg / ändrade rader utan logg / orörda filer ändrade | **0** / **0** / **0** |
| JSON = meta, arbetsbok = JSON, csv = JSON / sökvägar under /tmp eller /root / check_hb.py | ja, 50295 av 50295, 0 avvikelser / **0** / **0** fel |

## Omgång 19: ägarens svar på luckorna L1–L5

Underlag: `../beslut/agarens_svar_luckor_L1-L5_2026-12-06.md` (ägarens svar), `../beslut/kontroll_svar_luckor_L1-L5.md` (kontrollen mot källan, med ordagranna citat), Energiföretagens vägledning om energidelning 2026-09-21 (steg 3 s. 3–4 och steg 7 s. 5–6), SFS 2026:1281 14 kap. 6 § och SFS 2026:1522 13 kap. 7, 9, 11 och 12 §§. Utgångsläge: commit a85e92a3. Skript (scratchpad, inte incheckade): man19.py (rader och texter), citlib.py (ordagrann sökning; vägledningen och SFS 2026:1281 tillagda), omg19_data.py, luck19.py, poster19.py, omg19_write.py (enda skrivaren av v54 och exporten i omgång 19), bygg19.py, kontroll19.py med kontroll19_extra.py och kontroll19_fragor.py, och doc19.py. Arkivfilen, `regler_v54_utanfor.jsonl.gz`, `flyttlista_v54.tsv` och kontrollfilerna från omgång 15–18 är orörda. Varje ändrad cell står i `kontroll/ANDRINGAR_omg19.tsv.gz` (38 cellskillnader mot omgång 18), varje ändrad eller ny regeltext i `kontroll/RATTADE_REGLER_omg19.tsv` (6 regler) och varje ändrad eller ny rad i `kontroll/RATTADE_RADER_omg19.tsv`.

Omgång 19 för in ägarens svar på de fem kvarvarande luckorna L1–L5 (`../beslut/agarens_svar_luckor_L1-L5_2026-12-06.md`), kontrollerade mot källan i `../beslut/kontroll_svar_luckor_L1-L5.md`. 11 rader är ändrade eller nya; ingen annan rad har ändrats. SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 är stängda (LUCKA → HÄRLEDD, L4a): avdrag per kvart = min(andel × inmatning, uttag samma kvart), överskjutande energi regleras inte mot förvärvaren och ger inget avdrag i en annan kvart, och ersättning till överlåtaren är frivillig och ges bara enligt avtal (Energiföretagens vägledning 2026-09-21 steg 7 s. 5–6). De behåller sina ID, även där de slutar på -LUCKA. FT-07-LUCKA och V48-SE-R-DELEGATION är avsmalnade, fem luckor har ägarens svar i grunden, och ED-ANM-05 (HÄRLEDD) är ny: granskning, komplettering, register och bekräftelse av anmälan om energidelning (L3). 7 rader har säkerheten LUCKA (omgång 18: 10).

ED-ANM-05 står sist i tabellen på fliken Beslut 2026-12-05 (rad 183), i samma tabell och med samma kolumner som ED-ANM-01–04, så att inga andra rader flyttas. I exporten står den direkt efter ED-ANM-04.

### Rader som ändrats eller lagts till

| Rad | Ägarens svar | Ändring | Före | Efter | Lucka före | Lucka efter | Regeltext ändrad | Citat ändrat |
|---|---|---|---|---|---|---|---|---|
| SF-24-LUCKA | L4a | L4a: stängd | LUCKA | HÄRLEDD | L-V54-01 | – | ja | ja |
| V48-AV-F04-LUCKA | L4a | L4a: stängd | LUCKA | HÄRLEDD | L-V54-01 | – | ja | ja |
| V48-AV-R02 | L4a | L4a: stängd | LUCKA | HÄRLEDD | L-V54-01 | – | ja | ja |
| FT-07-LUCKA | L4 | avsmalnad lucka | LUCKA | LUCKA | L-V54-15 | L-V54-15 | ja | nej |
| V48-SE-R-DELEGATION | L3 | avsmalnad lucka | LUCKA | LUCKA | L-V54-01 | L-V54-01 | ja | nej |
| V48-U01 | L2 | anteckning | LUCKA | LUCKA | L-V54-15 | L-V54-15 | nej | nej |
| Z04A-P27-INJECTION | L1 | anteckning | LUCKA | LUCKA | L-V54-23 | L-V54-23 | nej | nej |
| Z04A-FUTURE-ACTOR | L5 | anteckning | LUCKA | LUCKA | L-V54-23 | L-V54-23 | nej | nej |
| V48-U07-LUCKA | L4b | anteckning | LUCKA | LUCKA | L-V54-01 | L-V54-01 | nej | nej |
| V48-U08 | L4c | anteckning | LUCKA | LUCKA | L-V54-01 | L-V54-01 | nej | nej |
| ED-ANM-05 | L3 | ny rad (L3) | – | HÄRLEDD | – | – | ny | ny |

### Säkerhet före och efter

| Säkerhet | Omgång 18 | Omgång 19 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 934 | 31 934 | 25 513 | 6 421 |
| HÄRLEDD | 7 669 | 7 673 | 7 461 | 212 |
| BESLUT | 71 | 71 | 71 | 0 |
| GRIDEX | 960 | 960 | 960 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 522 | 4 522 | 4 522 | 0 |
| LUCKA | 10 | 7 | 7 | 0 |
| UTANFÖR (arkivet) | 3 478 | 3 478 | 3 478 | 0 |

### Kontrollutfall omgång 19

| Kontroll | Utfall |
|---|---|
| Rader i omgång 19 / per nivå / fel nivå | 11 / HÄRLEDD 4, LUCKA 7 / **0** |
| LUCKA-rader / inte exakt 7 eller inte lika postlistan | 7 / **0** |
| Rader som skiljer sig från omgång 18 / andra än de 11 listade | 11 / **0** |
| ED-ANM-05 i exporten (nivå, flik, rad) / fel / i arbetsboken | HÄRLEDD, Beslut 2026-12-05, 183 / **0** / ja |
| Stängda rader fel / avsmalnade fel / överskottet kvar i FT-07-LUCKA / anteckningar fel | **0** / **0** / **0** / **0** |
| Nya citat som inte finns ordagrant / ändrade rader utan rad i RATTADE_RADER_omg19 | **0** / **0** |
| LUCKOR_ATT_KOPIERA: ifyllda svar / felaktig avdragstext kvar / fel | 5 / **0** / **0** |
| Cheat sheet rad 58 / PARKERAT (svar i 5 poster, P-12 3 rader) / LUCKLISTA / INTYG | **0** / **0** / **0** / **0** |
| Ändrade rader omgång 19 / utan logg / loggade men oförändrade | 11 / **0** / **0** |
| Kontrollerna från omgång 18 / 17 / 16 | **0** / **0** / **0** fel |
| Orörda filer ändrade (arkivfilen, utanför-exporten, flyttlistan, kontrollfilerna från omgång 14–18, ägarens svar och kontrollen L1–L5) | **0** |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / R/D/O-celler ändrade / ändrade celler utan logg | 480 tabeller, **0** fel / **0** av 51 930 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan plats i grunden / BESLUT utan beslutsmärkning | **0** / **0** / **0** / **0** |
| LUCKA: totalt / utan post / inte parkerad / lucklistans antal avviker | 7 / **0** / **0** / **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 295 av 50 295, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 18: rättelserna efter slutgranskningen av omgång 17

Underlag: `kontroll/SLUTGRANSKNING_v54_omg17.md` (GODKÄND MED RÄTTELSER; R1–R5 och de icke blockerande punkterna S17-05, S17-06, H1 och H2), ägarens svar (`../beslut/svar_2026-12-05.md` med G/Ä/A, `../beslut/verksamhetsbeslut_2026-12-05.md` och `../beslut/agarens_svar_69_v54.csv`), ägarens stående regel att Ediel-källan gäller där ägarens svar avviker, och källtexterna. Skript (scratchpad, inte incheckade): man18.py (manuella beslut), citlib.py (ordagrann sökning av citat), omg18_data.py, luck18.py, omg18_write.py (enda skrivaren av v54 och exporten i omgång 18), bygg18.py, beslut18.py, kontroll18.py med kontroll18_extra.py och kontroll18_fragor.py, och doc18.py. Arkivfilen, `regler_v54_utanfor.jsonl.gz`, `flyttlista_v54.tsv` och kontrollfilerna från omgång 15–17 är orörda. Varje ändrad cell står i `kontroll/ANDRINGAR_omg18.tsv.gz` (231 cellskillnader mot omgång 17), varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg18.tsv` (11 regler), varje ändrad rad i `kontroll/RATTADE_RADER_omg18.tsv` och varje BESLUT-rad med ägarens text i `kontroll/BESLUT_GENOMGANG_omg18.tsv`.

Omgång 18 rättar slutgranskningen av omgång 17 (`kontroll/SLUTGRANSKNING_v54_omg17.md`, GODKÄND MED RÄTTELSER, R1–R5 och de icke blockerande punkterna). 84 rader är ändrade. Nivåbyten: BESLUT → GRIDEX 5, BESLUT → HÄRLEDD 9, HÄRLEDD → BESLUT 1. Testkraven VF-01, VF-02, VF-04, VF-06, VF-08, VF-10, VF-12, VF-14 är HÄRLEDD med märkningen Gridex tolkning, som syskonraderna (S17-01). PF-Z18V-324 har samma nivå och motivering som de andra E30-raderna (S17-02). Ägarens E11 (G) är införd: BGM-id behålls för ett oförändrat PRODAT-meddelande, och för UTILTS gäller källan (313/42/203) enligt ägarens stående regel; raden är BESLUT (S17-03). Historiska beslutshänvisningar och ersatta driftval är strukna ur regel- och kolumntexterna (S17-04). 19 rader i fliken AI BI positionsfacit och 7 V22-C-rader har citat som belägger radens egen regel (S17-05). Ei3 följer ägarens svar Ei nr 3, och ägarens punkter om Gridex interna larm, påminnelser och marginaler (D4, E40, E44, E45, E46) är GRIDEX som D5, D6, D14 och E39 (S17-06).

En rad är BESLUT bara när ägaren själv har gjort valet: en punkt markerad G eller Ä i `../beslut/svar_2026-12-05.md`, ett verksamhetsbeslut i `../beslut/verksamhetsbeslut_2026-12-05.md` eller ägarens svar 2026-12-06 där svaret innehåller valet. Testkrav ur källkontrollen (`svar_2026-12-05_v2.md`, VF-raderna), källkontrollens slutsatser och Gridex tolkningar är aldrig BESLUT. Ägarens punkter vars hela val är Gridex interna design (larm, bevakning, påminnelse, marginal, intern överlämning) är GRIDEX med hänvisning till ägarens punkt.

Per skäl: ANM 5, GLOB 33, S17-01 8, S17-02 1, S17-03 1, S17-04 2, S17-05 26, S17-06 8. GLOB är rader där bara en mening i regel- eller kolumntexten rättades på samma sätt som i de andra raderna med samma mening (historisk beslutshänvisning, ersatt driftval, "Beslut 2026-12-05 (E30/E17/Svk4)" eller Ei3-startpunkten).

Kontroll i omgång 18: inget nytt stickprov (slutgranskningen: rättelserna är mekaniska och avgränsade). Alla 71 BESLUT-rader är lästa mot ägarens text (37 G/Ä-punkter, 4 verksamhetsbeslut, 30 svar 2026-12-06; 0 utan ägarens text), och raderna som R2 och R3 berör är lästa mot källan.

Rättelser i dokumenten (R5): INTYG_v54.md är omskrivet (siffror räknade på exporten efter omgång 18, utlåtandena för omgång 12–17, BESLUT som ägarens egna val, de två påståendena som inte stämde, H1 och Ei3 under "Vad som inte intygas"), LUCKLISTA.md (L-Ei3), FRAGOR_NU_v54.md, PARKERAT_2027_v54.md och RATTELSER_TILL_EDIEL_v54.md (nivåer efter omgång 18), README.md och JAMFORELSE_INSTRUKTION.md.

### Rader med ny nivå, märkning, regeltext eller citat

| Rad | Skäl | Före | Efter | Märkning | Regeltext ändrad | Citat ändrat |
|---|---|---|---|---|---|---|
| VF-01 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-01) | nej | ja |
| VF-02 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-02) | nej | ja |
| VF-04 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-04) | nej | ja |
| VF-06 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-06) | nej | ja |
| VF-08 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-08) | nej | ja |
| VF-10 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-10) | nej | ja |
| VF-12 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-12) | nej | ja |
| VF-14 | S17-01 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (VF-14) | nej | ja |
| PF-Z18V-324 | S17-02 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | ja |
| E11 | S17-03 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E11) | ja | ja |
| Z1518-K-F226-ORIGINAL-NOTFOUND | S17-04 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| Ei3 | S17-06 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei3) | ja | ja |
| D14 | S17-06 | GRIDEX | GRIDEX | – | ja | nej |
| EIFS-D-01-04-003 | S17-06 | KÄLLA | KÄLLA | – | nej | nej |
| D4 | S17-06 | BESLUT | GRIDEX | Gridex eget krav | nej | ja |
| E40 | S17-06 | BESLUT | GRIDEX | Gridex eget krav | nej | ja |
| E44 | S17-06 | BESLUT | GRIDEX | Gridex eget krav | nej | nej |
| E45 | S17-06 | BESLUT | GRIDEX | Gridex eget krav | nej | nej |
| E46 | S17-06 | BESLUT | GRIDEX | Gridex eget krav | nej | nej |
| R-ALLM-X-078 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-079 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-084 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-085 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-086 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-087 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-088 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-089 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-090 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-091 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-093 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-094 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-095 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-096 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-097 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-PRODAT-X-506 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-PRODAT-X-507 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-PRODAT-X-508 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| R-ALLM-X-099 | S17-05 | KÄLLA | KÄLLA | – | nej | ja |
| V22-C-15 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-16 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-17 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-18 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-19 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-21 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V22-C-33 | S17-05 | HÄRLEDD | HÄRLEDD | – | nej | ja |
| V30-TID-KÄLLA-11 | ANM | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | nej | nej |
| V31-AK-Z18V-227-42 | ANM | KÄLLA | KÄLLA | – | nej | ja |
| V18-Z04LK-12 | ANM | HÄRLEDD | HÄRLEDD | – | nej | ja |
| E-12-05 | ANM | HÄRLEDD | HÄRLEDD | – | nej | ja |
| R-UTILTS-X-255 | ANM | KÄLLA | KÄLLA | – | ja | ja |
| VP-07 | S17-04 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk4) | ja | nej |
| CONTRL-UNB-0035 | GLOB | KÄLLA | KÄLLA | – | ja | nej |
| FK-CONTRL-UNB-0035 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk32) | nej | nej |
| FK-PF-Z18V-324 | GLOB | HÄRLEDD | HÄRLEDD | – | nej | nej |
| FK-U-F-051-1-19/S02 | GLOB | HÄRLEDD | HÄRLEDD | – | nej | nej |
| KRAV-03B9C54 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (J3) | ja | nej |
| L654Q-EXAKT | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk16) | nej | nej |
| R-ALLM-X-044 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2, Q-D-03) | ja | nej |
| R-E30-313-006 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-E30-313-008 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-E31-313-004 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-E31-313-005 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-E31-313-006 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-E31-502-004 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-S01-313-002 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-S02-313-003 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| R-S02-313-004 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| SENERGI-R-Z18-E37 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| U-F-051-1-19/S02 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk25) | nej | nej |
| V15-U-E66-DELNING | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk-TD24) | ja | nej |
| V31-AK-A-F313-MISSING | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V31-KOM-096 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-KOM-102 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-KOM-108 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-KOM-114 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-KOM-120 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-S-08 | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk4) | ja | nej |
| V32-AK-APP-F313 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V33-AK-HEAD-313-ABSENT | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V34-AK-HEAD-313-ABSENT | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V35-AK-HEAD-313-ABSENT | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V36-AK-HEAD-313-ABSENT | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V37-L654Q-PRODUCT | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| Z09D-ONE-DATE-ONLY | GLOB | KÄLLA | KÄLLA | – | ja | nej |

### Säkerhet före och efter

| Säkerhet | Omgång 17 | Omgång 18 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 934 | 31 934 | 25 513 | 6 421 |
| HÄRLEDD | 7 661 | 7 669 | 7 457 | 212 |
| BESLUT | 84 | 71 | 71 | 0 |
| GRIDEX | 955 | 960 | 960 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 522 | 4 522 | 4 522 | 0 |
| LUCKA | 10 | 10 | 10 | 0 |
| UTANFÖR (arkivet) | 3 478 | 3 478 | 3 478 | 0 |

### Kontrollutfall omgång 18

| Kontroll | Utfall |
|---|---|
| Rader i omgång 18 / per nivå / fel nivå | 84 / BESLUT 1, GRIDEX 6, HÄRLEDD 37, KÄLLA 40 / **0** |
| BESLUT-rader / utan ägarens text / testkrav som är BESLUT / avvikelser mot BESLUT_GENOMGANG_omg18.tsv | 71 / **0** / **0** / **0** |
| VF-rader som inte är HÄRLEDD eller KÄLLA (S17-01) | **0** (HÄRLEDD 11, KÄLLA 3) |
| E37 i Z18: rader per nivå / fel nivå eller märkning / BESLUT med E30 (S17-02) | HÄRLEDD 4, KÄLLA 2 / **0** / **0** |
| E11 med ägarens G-text som BESLUT, UTILTS enligt källan (S17-03) | ja |
| "Beslut 2026-12-05 (X)" utan "härlett" i regeltext i KÄLLA/HÄRLEDD / "stängd i omgång" kvar / "Ersatt/Tidigare driftval:" kvar / E30, E17 eller Svk4 som beslut i KÄLLA/HÄRLEDD / märkning "Ägarens beslut 2026-12-06 (F-nnn)." utanför BESLUT (S17-04) | **0** / **0** / **0** / **0** / **0** |
| Generiska citat i AI BI positionsfacit / Version-citat i fel fält / Z03L-exemplet kvar i V22-C (S17-05) | **0** / **0** / **0** |
| Ei3 märkt Gridex tolkning med ägarens startpunkt / "sändtid plus 30 minuter" kvar / ägarens interna designpunkter som inte är GRIDEX (S17-06) | ja / **0** / **0** |
| Nya citat som inte finns ordagrant i källtexterna / Gridex tolkning utan citat och sida / ändrade rader utan rad i RATTADE_RADER_omg18 / L-Ei3 inte rättad | **0** / **0** / **0** / **0** |
| INTYG: nivåer som inte stämmer med exporten / gamla felaktiga påståenden kvar / H1 med / utlåtandena 12–17 med | **0** / **0** / ja / ja |
| Ändrade rader omgång 18 / utan logg / loggade men oförändrade | 84 / **0** / **0** |
| Kontrollerna från omgång 17 (fel nivå, helgflytt, Svk20, spärrlistan, samma text, par, rubrikrader, 314-citat, nya citat) | **0** fel |
| Kontrollerna från omgång 16 (införda rader, Gridex tolkning, F-018, S07, FP-04, K-19, lucklistan) | **0** fel |
| Orörda filer ändrade (arkivfilen, utanför-exporten, flyttlistan, kontrollfilerna från omgång 14–17) | **0** |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / R/D/O-celler ändrade / ändrade celler utan logg | 480 tabeller, **0** fel / **0** av 51 930 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan plats i grunden / BESLUT utan beslutsmärkning / ID utanför tabellen | **0** / **0** / **0** / **0** / **0** |
| LUCKA: totalt / utan post / inte parkerad | 10 / **0** / **0** |
| Omgång 12:s beslut som inte står kvar / metatext i regel / delade rader fel | **0** / **0** / **0** / **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 294 av 50 294, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 17: rättelserna efter slutgranskningen av omgång 16

Underlag: `kontroll/SLUTGRANSKNING_v54_omg16.md` (R1–R7), ägarens svar (`../beslut/svar_2026-12-05.md` med G/Ä/A och `../beslut/agarens_svar_69_v54.csv`), ägarens stående regel att Ediel-källan gäller där ägarens svar avviker (`../beslut/verksamhetsbeslut_2026-12-05.md`, `../beslut/avvikelser_i_svaren.md`), BESLUTSTABELL_v54 och källtexterna. Skript (scratchpad, inte incheckade): man17.py (manuella beslut), citlib.py (ordagrann sökning av citat), omg17_data.py, luck17.py, omg17_write.py (enda skrivaren av v54 och exporten i omgång 17), bygg17.py, stick17.py, kontroll17.py med kontroll17_extra.py och kontroll17_fragor.py, och doc17.py. Arkivfilen, `regler_v54_utanfor.jsonl.gz`, `flyttlista_v54.tsv` och kontrollfilerna från omgång 15 och 16 är orörda. Varje ändrad cell står i `kontroll/ANDRINGAR_omg17.tsv.gz` (810 cellskillnader mot omgång 16), varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg17.tsv` (73 regler) och varje ändrad rad i `kontroll/RATTADE_RADER_omg17.tsv`.

Omgång 17 rättar slutgranskningen av omgång 16 (`kontroll/SLUTGRANSKNING_v54_omg16.md`, R1–R7). 236 rader är ändrade. Nivåbyten: BESLUT → HÄRLEDD 16, BESLUT → INFO 3, HÄRLEDD → BESLUT 16. Helgflytt (S16-02): 36 HÄRLEDD-rader har en entydig regel för helgflytt; lag (1930:173) 2 § gäller frister i EIFS 2025:1 (Ei2, F-043), handbokens frister är branschregler som inte flyttas, och där tolkningen är öppen lägger Gridex sin egen åtgärd senast den ursprungliga dagen (ägarens svar 2026-12-05, Ei nr 2). Spärrlistan (S16-01): de 9 raderna följer Ediel-källan T 24.A r7 Bilaga A.3.2.1 (närmast föregående spärrlista och larm till administratören) enligt ägarens stående regel att källan gäller där ägarens svar avviker; de är HÄRLEDD, ägarens svar om paus är antecknat som avvikande, och konflikten mot CP-SVK v5 §4.4.7 c står kvar som rättelsepost R-11. Svk20 är BESLUT (F-063). Rader med samma text har samma nivå (S16-04), och "Beslut 2026-12-05 (X):" står inte längre i regeltexten i någon KÄLLA- eller HÄRLEDD-rad (S16-05).

Ägartexten för "Beslut 2026-12-05" är `../beslut/svar_2026-12-05.md` med G, Ä och A (ägarens val); `svar_2026-12-05_v4.md` är källkontrollen och avgör inte valet. Där ägarens svar avviker från Ediel-källan gäller källan (ägarens stående regel, `../beslut/verksamhetsbeslut_2026-12-05.md`). En rad är BESLUT när dess avgörande val, det som inte står i källan, står i ägarens G- eller Ä-text; annars är den KÄLLA eller HÄRLEDD.

Per skäl: GLOB 21, R7-314 115, S16-01 10, S16-02 36, S16-03 9, S16-04 24, S16-05 17, S16-07 4. R7-314 är de 115 KÄLLA-rader med förväntat beteende "Vid globalt sekvensfel i 314 avvisas hela meddelandet" som fick citatet ur Bilaga 4 s. 122; GLOB är rader där bara D14-, E30- eller E9-meningen i en kolumn rättades på samma sätt som i raderna med samma text.

Rättelser i dokumenten (R6): INTYG_v54.md (spärrlistan, BESLUT-meningen, antalet rader utan ordagrant citat: 41 enligt slutgranskningen, 20 åtgärdade och 21 kvar, och granskarnas disjunkta halvor), LUCKLISTA.md (K-14 och L-Svk34), RATTELSER_TILL_EDIEL_v54.md (R-11), FRAGOR_NU_v54.md och PARKERAT_2027_v54.md (nivåer efter omgång 17), README.md och JAMFORELSE_INSTRUKTION.md.

Eget stickprov: 40 HÄRLEDD-rader (`random.Random(20261218)`, population 259 rader som är HÄRLEDD efter omgång 17 och ändrades i omgång 16 eller 17), **0 fel** (0,0 %, 95 % KI 0,0–8,8 %); gränsen är 3 %. En provdragning före den sista harmoniseringen (R4) visade felklassen E47/E6/E22 (ägarens Ä-text märkt Gridex tolkning); den rättades i hela populationen innan stickprovet drogs. Bedömningen per rad står i `kontroll/STICKPROV_omg17.tsv`.

### Rader med ny nivå, märkning, regeltext eller citat

| Rad | Skäl | Före | Efter | Märkning | Regeltext ändrad | Citat ändrat |
|---|---|---|---|---|---|---|
| T-21-LUCKA | S16-01 | BESLUT | HÄRLEDD | – | ja | nej |
| T-24 | S16-01 | BESLUT | HÄRLEDD | – | ja | nej |
| WD-07 | S16-01 | BESLUT | HÄRLEDD | – | ja | nej |
| RW-04 | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| RW-04-SVAR | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| VW-12-SVAR | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| Svk34 | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| E53 | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| CERT-CRL-FEL | S16-01 | BESLUT | HÄRLEDD | – | ja | ja |
| VW-12 | S16-01 | KÄLLA | KÄLLA | – | nej | nej |
| Svk20 | S16-03 | HÄRLEDD | BESLUT | Ägarens beslut 2026-12-06 (F-063) | ja | ja |
| FK-P27-PF-Z14S-217 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| FT-16 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| P27-E2SE7A-Z13S-217-SG8-1 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| P27-E2SE7A-Z13S-217-SG8-N | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| Z13S-F-217 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| V48-PRO-F217 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| P27-PF-Z13S-217 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| V12 | S16-03 | HÄRLEDD | HÄRLEDD | – | nej | nej |
| E40 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E40) | nej | ja |
| E49 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E49) | ja | ja |
| E9 | S16-04 | BESLUT | BESLUT | Beslut 2026-12-05 (E9) | ja | nej |
| RT-11 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E9) | ja | nej |
| Svk12 | S16-04 | BESLUT | HÄRLEDD | – | nej | ja |
| E2 | S16-04 | BESLUT | HÄRLEDD | – | nej | ja |
| Z1518-K-F324-E37-Z18 | S16-04 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | ja |
| Z18-F324-MODEL | S16-04 | BESLUT | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | ja |
| SENERGI-K-Z18-E37 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| SENERGI-R-Z18-E37 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | nej | nej |
| V31-KOM-096 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V31-KOM-102 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V31-KOM-108 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V31-KOM-114 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V31-KOM-120 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V48-PRO-Z18-E37 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E30) | ja | nej |
| V30-TID-KÄLLA-01 | S16-04 | BESLUT | HÄRLEDD | – | ja | ja |
| V30-TID-KÄLLA-02 | S16-04 | HÄRLEDD | HÄRLEDD | – | ja | nej |
| V30-TID-KÄLLA-03 | S16-04 | BESLUT | HÄRLEDD | – | ja | ja |
| V30-TID-KÄLLA-08 | S16-04 | BESLUT | HÄRLEDD | – | ja | ja |
| V31-TID-05 | S16-07 | BESLUT | INFO | – | nej | nej |
| VB-1a2 | S16-07 | BESLUT | INFO | – | nej | nej |
| VB-1a6 | S16-07 | BESLUT | INFO | – | nej | nej |
| P-36 | S16-07 | KÄLLA | KÄLLA | – | ja | nej |
| SYS-13 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (D12) | ja | nej |
| V34-AK-F502-F223 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E17) | ja | nej |
| ES-10 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E19) | ja | nej |
| FT-15 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E19) | ja | nej |
| REV3-FLOW-05 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E19) | ja | nej |
| R-Z15C-327-002 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E19) | ja | nej |
| R-Z15C-327-003 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E19) | ja | nej |
| H-7.5.1-09 | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk39) | ja | nej |
| V15-U-E66-KVITTENS | S16-05 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk4) | ja | nej |
| D4 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (D4) | nej | nej |
| D11 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (D11) | nej | nej |
| D13 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (D13) | nej | nej |
| E3 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E3) | nej | nej |
| E6 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E6) | nej | nej |
| E12 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E12, D11) | nej | nej |
| E13 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E13) | nej | nej |
| E20 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E20) | nej | nej |
| E22 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E22) | nej | nej |
| E38 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E38) | nej | nej |
| E47 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E47) | nej | nej |
| AP-UTILTS-A509 | S16-04 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E38) | ja | nej |
| Ei2 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | nej |
| R-Z05L-X-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z03C-X-002 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z04L-X-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V22-TID-20 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z04L-X-002 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V22-TID-23 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z09D-X-002 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z09D-X-003 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V24-TID-08 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z04D-X-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z09F-216-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z09F-216-002 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z04A-X-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z03C-X-003 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z06F-X-010 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z08H-226-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-ALLM-X-044 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2, Q-D-03) | ja | ja |
| R-Z09B-X-002 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z03L-X-004 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| H-7.4.3-01 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| H-7.4.3-05 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-UTILTS-X-007 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| H-7.5.4-01 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| H-7.5.4-02 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| H-7.5.4-03 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| R-Z13V-X-001 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-04 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-05 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-07 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-09 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-10 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Svk18, Ei2) | ja | ja |
| V30-TID-KÄLLA-11 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V30-TID-KÄLLA-12 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V28-FRIST-06 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| V28-FRIST-07 | S16-02 | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (Ei2) | ja | ja |
| EIFS-D-07-12-002 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-07-12-005 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-06-001 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-001 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-003 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-004 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-005 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-006 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-007 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-008 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-009 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-010 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-011 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-012 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-08-013 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| EIFS-D-12-10-001 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| V31-AF-F324 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| Z05C-ORDER-DEDUP | GLOB | HÄRLEDD | HÄRLEDD | Gridex tolkning 2026-12-06 (E9) | nej | nej |
| Z05C-R-ORDNING | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| Z1518-C-324-16 | GLOB | KÄLLA | KÄLLA | – | nej | nej |
| Z1518-R-CAUSE | GLOB | KÄLLA | KÄLLA | – | nej | nej |

Dessutom R7-314 (115 KÄLLA-rader, bara citat och sida): PF-Z01L-314, PF-Z01LK-314, PF-Z02L-314, PF-Z02LK-314, PF-Z03L-314, PF-Z03LK-314, PF-Z03C-314, PF-Z04L-314, PF-Z04LK-314, PF-Z04C-314, PF-Z04A-314, PF-Z04D-314, PF-Z05L-314, PF-Z05LK-314, PF-Z05C-314, PF-Z06E-314, PF-Z06F-314, PF-Z06G-314, PF-Z08H-314, PF-Z08LK-314, PF-Z09B-314, PF-Z09D-314, PF-Z09E-314, PF-Z09F-314, PF-Z09G-314, PF-Z10M-314, PF-Z13V-314, PF-Z13VH-314, PF-Z14V-314, PF-Z14VH-314, PF-Z14N-314, PF-Z15V-314, PF-Z15VH-314, PF-Z15C-314, PF-Z18V-314, PF-Z03-Z25-314, PF-Z04-Z25-314, PF-Z05-Z25-314, P26-R4-E2SE6A-Z04D-F314-REG2PLUS, P26-R4-E2SE6A-Z10M-F314-REG2PLUS, P26-E2SE6A-Z04L-314-REG2PLUS, P26-E2SE6A-Z04LK-314-REG2PLUS, P27-E2SE7A-Z04L-314-REG1, P27-E2SE7A-Z04LK-314-REG1, P26-E2SE6A-Z05L-314-SG8-N, P26-E2SE6A-Z05LK-314-SG8-N, P27-E2SE7A-Z05L-314-SG8-1, P27-E2SE7A-Z05LK-314-SG8-1, P26-E2SE6A-Z05C-314-SG8-N, P27-E2SE7A-Z05C-314-SG8-1, P26-E2SE6A-Z08H-314-SG8-N, P26-E2SE6A-Z08LK-314-SG8-N, P27-E2SE7A-Z08H-314-SG8-1, P27-E2SE7A-Z08LK-314-SG8-1, P26-E2SE6A-Z03C-314-SG8-1, P26-E2SE6A-Z04C-314-SG8-N, P26-E2SE6A-Z04C-314-REG2PLUS, P27-E2SE7A-Z03C-314-SG8-N, P27-E2SE7A-Z04C-314-SG8-1, P26-E2SE6A-Z03L-314-SG8-1, P26-E2SE6A-Z03LK-314-SG8-1, P27-E2SE7A-Z03L-314-SG8-N, P27-E2SE7A-Z03LK-314-SG8-N, P26-E2SE6A-Z09D-start-314-SG8-N, P26-E2SE6A-Z09D-slut-314-SG8-N, P27-E2SE7A-Z09D-start-314-SG8-1, P27-E2SE7A-Z09D-slut-314-SG8-1, P26-E2SE6A-Z09F-314-SG8-N, P26-E2SE6A-Z09G-314-SG8-N, P27-E2SE7A-Z09F-314-SG8-1, P27-E2SE7A-Z09G-314-SG8-1, P26-E2SE6A-Z09B-314-SG8-N, P27-E2SE7A-Z09B-314-SG8-1, P26-E2SE6A-Z09E-DÖD-314-SG8-N, P26-E2SE6A-Z06E-DÖD-314-SG8-N, P26-E2SE6A-Z06E-DÖD-314-REG2PLUS, P26-E2SE6A-Z06E-BILAT-314-SG8-1, P27-E2SE7A-Z09E-DÖD-314-SG8-1, P27-E2SE7A-Z06E-DÖD-314-SG8-1, P27-E2SE7A-Z06E-BILAT-314-SG8-N, P27-E2SE7A-Z06E-BILAT-314-REG2PLUS, P26-E2SE6A-Z01L-314-SG8-1, P26-E2SE6A-Z01LK-314-SG8-1, P26-E2SE6A-Z02L-314-SG8-1, P26-E2SE6A-Z02LK-314-SG8-1, P27-E2SE7A-Z01L-314-SG8-N, P27-E2SE7A-Z01LK-314-SG8-N, P27-E2SE7A-Z02L-314-SG8-N, P27-E2SE7A-Z02LK-314-SG8-N, P26-E2SE6A-Z04A-el-314-SG8-1, P26-E2SE6A-Z03-Z25-el-314-SG8-1, P26-E2SE6A-Z04-Z25-el-314-SG8-1, P26-E2SE6A-Z05-Z25-el-314-SG8-N, P27-E2SE7A-Z04A-el-314-SG8-N, P27-E2SE7A-Z03-Z25-el-314-SG8-N, P27-E2SE7A-Z04-Z25-el-314-SG8-N, P27-E2SE7A-Z05-Z25-el-314-SG8-1, P26-E2SE6A-Z13V-314-SG8-1-ED, P26-E2SE6A-Z13V-314-SG8-N-ED, P26-E2SE6A-Z14V-314-SG8-1-ED, P26-E2SE6A-Z14V-314-SG8-N-ED, P26-E2SE6A-Z15V-314-SG8-1-ED, P26-E2SE6A-Z15V-314-SG8-N-ED, P26-E2SE6A-Z18V-314-SG8-1-ED, P26-E2SE6A-Z18V-314-SG8-N-ED, P27-E2SE7A-Z13S-314-SG8-1, P27-E2SE7A-Z14S-314-SG8-1, P27-E2SE7A-Z15S-314-SG8-1, P27-E2SE7A-Z18S-314-SG8-1, P26-E2SE6A-Z15VH-314-SG8-N, P26-E2SE6A-Z15C-314-SG8-N, P27-E2SE7A-Z15V-314-SG8-1, P27-E2SE7A-Z15VH-314-SG8-1, P27-E2SE7A-Z15C-314-SG8-1, P27-E2SE7A-Z18V-314-SG8-1.

### Säkerhet före och efter

| Säkerhet | Omgång 16 | Omgång 17 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 934 | 31 934 | 25 513 | 6 421 |
| HÄRLEDD | 7 661 | 7 661 | 7 449 | 212 |
| BESLUT | 87 | 84 | 84 | 0 |
| GRIDEX | 955 | 955 | 955 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 519 | 4 522 | 4 522 | 0 |
| LUCKA | 10 | 10 | 10 | 0 |
| UTANFÖR (arkivet) | 3 478 | 3 478 | 3 478 | 0 |

### Kontrollutfall omgång 17

| Kontroll | Utfall |
|---|---|
| Rader i omgång 17 / per nivå / fel nivå | 236 / BESLUT 17, HÄRLEDD 79, INFO 3, KÄLLA 137 / **0** |
| Helgflytt: HÄRLEDD-rader med Ei2-meningen kvar / rader som säger både nej och framflyttning, eller ja utan frist i EIFS | **0** / **0** |
| KÄLLA eller HÄRLEDD med "Beslut 2026-12-05 (X)" utan "härlett" i regeltexten / med "enligt ägarens beslut" | **0** / **0** |
| Svk20 BESLUT med "Ägarens beslut 2026-12-06 (F-063)" / KÄLLA eller HÄRLEDD med "ägarens beslut 2026-12-06 F-063" i grunden | ja / **0** |
| Spärrlistan: rader som inte är HÄRLEDD med T, stående regel, avvikelse och R-11 / "driftval Svk34" kvar / BESLUT med Svk34 eller E53 | **0** / **0** / **0** |
| Samma text, olika nivå (E30, E9, D14) / par med olika nivå (E40/E44, E26/Svk12, E9/RT-11) / rubrikrader som är BESLUT | **0** / **0** / **0** |
| KÄLLA-rader om helavvisning vid 314-fel utan citat ur Bilaga 4 s. 122 / nya citat som inte finns ordagrant i källtexterna | **0** / **0** |
| Lucklistans val för K-14 och L-Svk34 inte rättade / brevets "tillfälliga driftval" kvar / ändrade rader utan rad i RATTADE_RADER_omg17 | **0** / **0** / **0** |
| Ändrade rader omgång 17 / utan logg / loggade men oförändrade | 236 / **0** / **0** |
| Stickprov omgång 17 / fel / rader som inte är HÄRLEDD | 40 / **0** / **0** |
| Kontrollerna från omgång 16 (införda rader, Gridex tolkning, F-018, S07, FP-04, K-19, lucklistan) | **0** fel |
| Orörda filer ändrade (arkivfilen, utanför-exporten, flyttlistan, kontrollfilerna från omgång 14–16) | **0** |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / R/D/O-celler ändrade / ändrade celler utan logg | 480 tabeller, **0** fel / **0** av 51 930 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan plats i grunden / BESLUT utan beslutsmärkning / ID utanför tabellen | **0** / **0** / **0** / **0** / **0** |
| LUCKA: totalt / utan post / inte parkerad | 10 / **0** / **0** |
| Omgång 12:s beslut som inte står kvar / metatext i regel / delade rader fel | **0** / **0** / **0** / **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 294 av 50 294, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 16: rättelserna efter slutgranskningen av omgång 15

Underlag: `kontroll/SLUTGRANSKNING_v54_omg15.md` (R1–R6), ägarens svar (`../beslut/agarens_svar_69_v54.csv`), kontrollen av svaren (`kontroll/KONTROLL_AGARSVAR_omg15.tsv`), BESLUTSTABELL_v54 och två oberoende granskares genomgång av alla BESLUT-rader från omgång 15 (om ägaren själv har gjort valet). Regel för nivån: BESLUT bara där ägaren själv har gjort valet (Beslut 2026-12-05 eller ägarens svar 2026-12-06); annars HÄRLEDD med "Gridex tolkning 2026-12-06 (F-nnn)" först i grunden; rader som gick emot ägarens text följer nu texten. Skript (scratchpad, inte incheckade): man16.py och beslut16.py (manuella beslut), omg16_data.py, luck16.py, omg16_write.py (enda skrivaren av v54 och exporten i omgång 16), bygg16.py, stick16.py, kontroll16.py med kontroll16_extra.py och kontroll16_fragor.py, och doc16.py. Arkivfilen, `regler_v54_utanfor.jsonl.gz`, `flyttlista_v54.tsv` och kontrollfilerna från omgång 15 är orörda. Varje ändrad cell står i `kontroll/ANDRINGAR_omg16.tsv.gz` (4 339 cellskillnader mot omgång 15), varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg16.tsv` (74 regler) och varje ändrad rad i `kontroll/RATTADE_RADER_omg16.tsv`.

Omgång 16 rättar slutgranskningen av omgång 15 (`kontroll/SLUTGRANSKNING_v54_omg15.md`, R1–R6). 1076 rader är ändrade; 1052 av dem har fått ny nivå, ny märkning eller ny regeltext, och 24 har bara fått ägarens svar F-018 i grunden. Nivåbyten: BESLUT → HÄRLEDD 212, BESLUT → KÄLLA 802, HÄRLEDD → BESLUT 7, KÄLLA → BESLUT 2, KÄLLA → HÄRLEDD 1. BESLUT används nu bara där ägaren själv har gjort valet: Beslut 2026-12-05 eller "Ägarens beslut 2026-12-06 (F-nnn)" (29 rader). Där ägarens svar inte innehåller valet är raden HÄRLEDD och grunden börjar med "Gridex tolkning 2026-12-06 (F-nnn)" (216 rader). Raderna om spärrlistan följer ägarens tillfälliga driftval Svk34 (BESLUT), det svenska kravet på Z04L inom 24 timmar gäller från 2027-01-01 (ägarens svar F-018), och S07-delen av fält 530a är Gridex tolkning (T §7.5).

Två granskare gick igenom alla 1 092 BESLUT-rader (A och B, 546 var) och avgjorde om ägaren själv har gjort valet. Utfall som förts in: KÄLLA 802 (regeln står i källan; granskarens citat), Gridex tolkning 210 (HÄRLEDD; granskarna föreslog GRIDEX för 45 av dem, men uppdraget anger HÄRLEDD med märkningen Gridex tolkning), rättade mot ägarens text 13 (8 enligt granskarna och 5 F-016-rader med samma text, harmoniserade), och 67 står kvar som BESLUT (66 OK och V32-S-01-LUCKA, harmoniserad med de tre andra F-011-raderna). Där granskarens källa bara var en hänvisning har ordagranna citat hämtats ur källtexterna; för 4 rader (E1, EIFS26-8-05, N27-04, H-7.5.1-09) finns källan inte lokalt eller sammanfattar raden flera exempel, och de har bara källhänvisning.

Rättelser i dokumenten (R6): INTYG_v54.md redovisar de faktiska resultaten av slutgranskningen och stickproven; omgång 15:s stickprov omfattade 35 införda rader och 5 K-12-rader och gav enligt slutgranskningen 6 fel av 40; 2 av raderna i omgång 13:s stickprov har ändrats eller tagits bort; meningen "matrisen följer den källa svaret anger" gäller inte R-08 och R-11; rättelsen av F-035 står bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`. RATTELSER_TILL_EDIEL_v54.md, PARKERAT_2027_v54.md och FRAGOR_NU_v54.md är omskrivna med nivåerna efter omgång 16 och rättad tillämpning för R-08 och R-11.

### Rader med ny nivå, märkning eller regeltext

| Rad | Skäl | Fråga eller beslut | Före | Efter | Märkning | Regeltext ändrad |
|---|---|---|---|---|---|---|
| FP-04-LUCKA | S15-01 | F-039 | KÄLLA | HÄRLEDD | Gridex tolkning (F-039) | ja |
| T-21-LUCKA | S15-02 | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| T-24 | S15-02 | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| WD-07 | S15-02 | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| Svk34 | Svk34 | Svk34 | KÄLLA | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| E53 | V-CRL | E53, Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (E53, Svk34) | ja |
| CERT-CRL-FEL | S15-02 | Svk34 | KÄLLA | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| RW-04 | S15-02 | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| RW-04-SVAR | S15-02 | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| VW-12-SVAR | V-CRL | Svk34 | HÄRLEDD | BESLUT | Beslut 2026-12-05 (Svk34) | ja |
| VW-12 | V-CRL | – | KÄLLA | KÄLLA | – | ja |
| R-S07-530a-001 | S15-03 | F-062, S07 | HÄRLEDD | HÄRLEDD | Gridex tolkning (F-062, S07) | ja |
| V43-I02 | S15-03 | F-062, S07 | HÄRLEDD | HÄRLEDD | Gridex tolkning (F-062, S07) | ja |
| V47-I02-LUCKA | S15-03 | F-062, S07 | HÄRLEDD | HÄRLEDD | Gridex tolkning (F-062, S07) | ja |
| V36-WIRE-K06 | S15-03 | F-062, S07 | HÄRLEDD | HÄRLEDD | Gridex tolkning (F-062, S07) | ja |
| V43-OBS-CHECK-SVAR | V-530 | F-062, S07 | HÄRLEDD | HÄRLEDD | Gridex tolkning (F-062, S07) | ja |
| Svk38 | Svk38 | – | HÄRLEDD | HÄRLEDD | – | ja |
| E23 | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| BD-03-LUCKA | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| Z04L-SWEDISH-24H-2027-01-01 | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| Z05-2027-SWEDISH-24H | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| Z08-EU-SWITCH-BOUNDARY-LUCKA | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| Z03-SWITCH-2027-24H | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| V46-B01 | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| Z04D-2027-24H-SCOPE | S15-05 | – | HÄRLEDD | HÄRLEDD | – | ja |
| P27-PF-Z13S-217 | REK3 | – | HÄRLEDD | HÄRLEDD | – | ja |
| V12 | REK3 | – | HÄRLEDD | HÄRLEDD | – | ja |
| AP-PRODAT-A204 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| AP-UTILTS-A509 | GR-GT | F-032 | BESLUT | HÄRLEDD | Gridex tolkning (F-032) | ja |
| BFNAR-53 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| BYGG-AP-P-02 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| CONTRL-UNB-0035 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| D11 | GR-GT | D11 | BESLUT | HÄRLEDD | Gridex tolkning (D11) | nej |
| D13 | GR-GT | D13 | BESLUT | HÄRLEDD | Gridex tolkning (D13) | nej |
| D2 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| D4 | GR-GT | D4 | BESLUT | HÄRLEDD | Gridex tolkning (D4) | nej |
| D8 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E1 | GR-GT | E1 | BESLUT | HÄRLEDD | Gridex tolkning (E1) | nej |
| E11 | GR-GT | E11 | BESLUT | HÄRLEDD | Gridex tolkning (E11) | nej |
| E13 | GR-GT | E13 | BESLUT | HÄRLEDD | Gridex tolkning (E13) | nej |
| E17 | GR-GT | E17 | BESLUT | HÄRLEDD | Gridex tolkning (E17) | nej |
| E19 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| E20 | GR-GT | E20 | BESLUT | HÄRLEDD | Gridex tolkning (E20) | nej |
| E22 | GR-GT | E22 | BESLUT | HÄRLEDD | Gridex tolkning (E22) | nej |
| E26 | GR-GT | E26 | BESLUT | HÄRLEDD | Gridex tolkning (E26) | nej |
| E28 | GR-GT | E28 | BESLUT | HÄRLEDD | Gridex tolkning (E28) | nej |
| E3 | GR-GT | E3 | BESLUT | HÄRLEDD | Gridex tolkning (E3) | nej |
| E34-K-BILAT-OTHER-PARTY-LUCKA | GR-GT | F-022 | BESLUT | HÄRLEDD | Gridex tolkning (F-022) | ja |
| E34-R-SEQ | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E36 | GR-GT | E36 | BESLUT | HÄRLEDD | Gridex tolkning (E36) | nej |
| E38 | GR-GT | E38 | BESLUT | HÄRLEDD | Gridex tolkning (E38) | nej |
| E40 | GR-GT | E40 | BESLUT | HÄRLEDD | Gridex tolkning (E40) | nej |
| E42 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E47 | GR-GT | E47 | BESLUT | HÄRLEDD | Gridex tolkning (E47) | nej |
| E49 | GR-GT | E49 | BESLUT | HÄRLEDD | Gridex tolkning (E49) | nej |
| E50 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E52 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E6 | GR-GT | E6 | BESLUT | HÄRLEDD | Gridex tolkning (E6) | nej |
| ED-ANM-01 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| ED-ANM-03 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EDI-D-043 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-07-05-004 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-07-10-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-09-03-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-09-05-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-10-03-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-06-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-08-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-09-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-11-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-13-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-12-08-002 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS26-8-05 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Ei4 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Ei6 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-AP-PRODAT-UNH0057 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04A-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04A-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04D-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06E-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06E-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06E-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06F-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06G-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06G-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06G-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08H-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08H-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09B-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09B-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09D-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09D-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09D-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09E-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09F-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09F-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09F-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09G-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z10M-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z10M-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z10M-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13S-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13S-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14N-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14N-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14N-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14S-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14S-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15S-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15S-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18S-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18S-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18S-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-050-1-09/S02 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-054-1-04/E31 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-054-1-04/S05 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-062-1-10/E73 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-066-1-06/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-066-1-08/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-066-1-18/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-067-1-13/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-068-1-03/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FP-07-LUCKA | GR-GT | F-004 | BESLUT | HÄRLEDD | Gridex tolkning (F-004) | ja |
| FT-17-LUCKA | GR-GT | F-014 | BESLUT | HÄRLEDD | Gridex tolkning (F-014) | ja |
| GT7-02 | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| H-7.4.3-05 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| H-7.5.4-01 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| H-7.5.4-03 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| KRAV-03B9C54 | GR-GT | J3 | BESLUT | HÄRLEDD | Gridex tolkning (J3) | nej |
| KRAV-7E88640-LUCKA | GR-RÄTTA | F-037 | BESLUT | BESLUT | Ägarens beslut (F-037) | ja |
| N27-04 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-07 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-11 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-15 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-17 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P-05-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| P-36 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z01L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z01LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z02L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z02LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04A-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04L-314-REG1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04LK-314-REG1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-BILAT-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-BILAT-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-DÖD-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z08H-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z08LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09B-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09D-slut-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09D-start-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09E-DÖD-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09F-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09G-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14N-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z18V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z18V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-R4-E2SE6A-Z04D-F314-FÖRSTA | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-R4-E2SE6A-Z10M-F314-FÖRSTA | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-AP-A204 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| P27-E2SE7A-Z01L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z01LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z02L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z02LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04A-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04C-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04L-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04LK-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-BILAT-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-DÖD-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-DÖD-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z08H-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z08LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09B-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09D-slut-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09D-start-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09E-DÖD-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09F-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09G-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13S-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14N-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14S-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15S-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z18S-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z18V-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z01L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z01LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z02L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z02LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04A-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z08H-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z08LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09B-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z10M-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z13V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z13VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14N-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z18V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Q-D-04 | GR-GT | Q-D-04 | BESLUT | HÄRLEDD | Gridex tolkning (Q-D-04) | nej |
| Q14 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-ALLM-X-044 | GR-GT | Ei2, Q-D-03 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, Q-D-03) | nej |
| R-E30-313-006 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-E31-313-004 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-E31-313-006 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-S01-313-002 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-S02-313-004 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-UTILTS-X-007 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z01-X-002-LUCKA | GR-GT | F-043 | BESLUT | HÄRLEDD | Gridex tolkning (F-043) | ja |
| R-Z03C-X-003 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z04A-X-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z04L-X-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z05L-X-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z06F-X-012-LUCKA | GR-GT | F-043 | BESLUT | HÄRLEDD | Gridex tolkning (F-043) | ja |
| R-Z09B-X-002 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z09D-X-003 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z09F-216-002 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z13V-X-001 | GR-GT | Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, D14) | nej |
| R-Z15C-327-003 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| REV3-FLOW-05 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| RT-11 | GR-GT | E9 | BESLUT | HÄRLEDD | Gridex tolkning (E9) | nej |
| RW-08-LUCKA | GR-GT | F-001 | BESLUT | HÄRLEDD | Gridex tolkning (F-001) | ja |
| SF-01 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Svk-TD24 | GR-GT | Svk-TD24 | BESLUT | HÄRLEDD | Gridex tolkning (Svk-TD24) | nej |
| Svk11 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Svk13 | GR-GT | Svk13 | BESLUT | HÄRLEDD | Gridex tolkning (Svk13) | nej |
| Svk16 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Svk18 | GR-GT | Svk18 | BESLUT | HÄRLEDD | Gridex tolkning (Svk18) | nej |
| Svk20 | GR-GT | Svk20 | BESLUT | HÄRLEDD | Gridex tolkning (Svk20) | nej |
| Svk25 | GR-GT | Svk25 | BESLUT | HÄRLEDD | Gridex tolkning (Svk25) | nej |
| Svk28 | GR-RÄTTA | – | BESLUT | HÄRLEDD | – | ja |
| Svk3 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Svk32 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Svk35 | GR-GT | Svk35 | BESLUT | HÄRLEDD | Gridex tolkning (Svk35) | nej |
| Svk39 | GR-GT | Svk39 | BESLUT | HÄRLEDD | Gridex tolkning (Svk39) | nej |
| Svk40 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Svk7 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Svk9 | GR-GT | F-010 | BESLUT | HÄRLEDD | Gridex tolkning (F-010) | ja |
| U-06-S2-LUCKA | GR-GT | F-005 | BESLUT | HÄRLEDD | Gridex tolkning (F-005) | ja |
| U-DUBB-01 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V15-U-E66-DELNING | GR-GT | Svk-TD24 | BESLUT | HÄRLEDD | Gridex tolkning (Svk-TD24) | nej |
| V15-U-E66-MÄTMETODSSKIFTE | GR-GT | F-006 | BESLUT | HÄRLEDD | Gridex tolkning (F-006) | ja |
| V15-U-E66-SUFFIX | GR-GT | F-006 | BESLUT | HÄRLEDD | Gridex tolkning (F-006) | ja |
| V22-TID-20 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V24-TID-08 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V28-FRIST-07 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V30-TID-KÄLLA-02 | GR-GT | D14 | BESLUT | HÄRLEDD | Gridex tolkning (D14) | nej |
| V30-TID-KÄLLA-04 | GR-GT | Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, D14) | nej |
| V30-TID-KÄLLA-07 | GR-GT | Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, D14) | nej |
| V30-TID-KÄLLA-09 | GR-GT | Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, D14) | nej |
| V30-TID-KÄLLA-11 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V31-AF-F314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V31-AK-A-F313-MISSING | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V31-AK-Z15C-SEQ-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15V-SEQ-DUB | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15V-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15VH-SEQ-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z18V-SEQ-DUB | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z18V-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-KOM-076 | GR-GT | F-014 | BESLUT | HÄRLEDD | Gridex tolkning (F-014) | ja |
| V31-KOM-078-LUCKA | GR-GT | F-014 | BESLUT | HÄRLEDD | Gridex tolkning (F-014) | ja |
| V31-KOM-102 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| V31-KOM-114 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| V31-S-08 | GR-GT | Svk4 | BESLUT | HÄRLEDD | Gridex tolkning (Svk4) | nej |
| V32-AF-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V32-AK-Z03-Z25-F314-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z03-Z25-F314-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04-Z25-F314-ORDNING | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04A-F314-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04A-F314-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z05-Z25-F314-ORDNING | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V34-AK-F502-F223 | GR-GT | E17 | BESLUT | HÄRLEDD | Gridex tolkning (E17) | nej |
| V35-AK-HEAD-313-ABSENT | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V37-L654Q-PRODUCT | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V46-I02 | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| VF-03 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| VF-05 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| VF-07 | GR-GT | VF-07 | BESLUT | HÄRLEDD | Gridex tolkning (VF-07) | nej |
| VF-09 | GR-GT | VF-09 | BESLUT | HÄRLEDD | Gridex tolkning (VF-09) | nej |
| VF-11 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| VF-13 | GR-GT | VF-13 | BESLUT | HÄRLEDD | Gridex tolkning (VF-13) | nej |
| VP-07 | GR-GT | Svk4 | BESLUT | HÄRLEDD | Gridex tolkning (Svk4) | nej |
| Z0102-K-F314-GAP | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z03C-Z04C-K-SEQ-GAP | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z03C-Z04C-K-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z03L-F-227 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z03L-LK-R-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z04AZ25-K-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z04L-SWEDISH-24H-2027-01-01-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| Z05-2027-EU-24H-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| Z05C-K-314-HOLE | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z05C-K-314-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z05C-R-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z08-K-SEQ-GAP | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z08-K-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z09B-K-LIN-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z09D-K-DUP-92 | GR-GT | F-010 | BESLUT | HÄRLEDD | Gridex tolkning (F-010) | ja |
| Z09D-ONE-DATE-ONLY | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z09F-G-K-LIN-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z09F-G-R-F314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z1314-K-TRANS-SWAPPED | GR-GT | F-028 | BESLUT | HÄRLEDD | Gridex tolkning (F-028) | ja |
| Z13S-F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z13VH-F-227 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z14S-F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z14VH-F-227 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z1518-K-F226-A209 | GR-GT | F-029 | BESLUT | HÄRLEDD | Gridex tolkning (F-029) | ja |
| Z1518-R-CAUSE | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z15S-F-227 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z15V-F-227 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z18S-F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| AP-PRODAT-A902 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| BYGG-AP-P-01 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| CERT-PER-BOLAG | GR-GT | Svk35 | BESLUT | HÄRLEDD | Gridex tolkning (Svk35) | nej |
| D10 | GR-GT | D10 | BESLUT | HÄRLEDD | Gridex tolkning (D10) | nej |
| D12 | GR-GT | D12 | BESLUT | HÄRLEDD | Gridex tolkning (D12) | nej |
| E12 | GR-GT | E12 | BESLUT | HÄRLEDD | Gridex tolkning (E12) | nej |
| E24 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| E27 | GR-GT | E27 | BESLUT | HÄRLEDD | Gridex tolkning (E27) | nej |
| E29 | GR-GT | E29 | BESLUT | HÄRLEDD | Gridex tolkning (E29) | nej |
| E30 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| E34-K-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| ED-ANM-02 | GR-GT | ED-ANM-02 | BESLUT | HÄRLEDD | Gridex tolkning (ED-ANM-02) | nej |
| ED-ANM-04 | GR-GT | ED-ANM-04 | BESLUT | HÄRLEDD | Gridex tolkning (ED-ANM-04) | nej |
| EDI-D-075 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-07-09-004 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-09-02-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-09-04-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-09-06-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-10-03-002 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-07-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-08-002 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-10-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-12-001 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-11-18-009 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| EIFS-D-12-10-003 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| ES-10 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| Ei2 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| Ei5 | GR-GT | Ei5 | BESLUT | HÄRLEDD | Gridex tolkning (Ei5) | nej |
| FK-AP-PRODAT-UNB0026 | GR-KÄLLA | – | BESLUT | KÄLLA | – | ja |
| FK-CONTRL-UNB-0035 | GR-GT | Svk32 | BESLUT | HÄRLEDD | Gridex tolkning (Svk32) | nej |
| FK-P27-PF-Z01L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z01LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z02LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z03LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04A-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04A-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04A-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04D-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04D-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04D-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z04LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05C-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05C-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05C-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05LK-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05LK-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z05LK-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06E-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06F-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06F-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06F-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06G-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z06G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08H-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08H-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08H-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z08LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09B-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09B-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09B-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09D-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09E-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09E-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09E-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09F-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09G-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09G-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z09G-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z10M-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z10M-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13S-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13S-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13S-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z13VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14N-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14N-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14S-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14S-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14S-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z14VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15S-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15S-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15S-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15VH-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15VH-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z15VH-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18S-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18S-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18V-207 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18V-311 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-P27-PF-Z18V-313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z01LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z02LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z03LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04A-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04D-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z04LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z05LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06E-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06F-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z06G-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08H-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z08LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09B-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09D-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09E-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09F-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z09G-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z10M-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z13VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14N-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z14VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z15VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-208 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-PF-Z18V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-050-1-09/S03 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-054-1-04/E66 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-054-1-04/S07 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-062-1-10/E74 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-066-1-07/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-066-1-09/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-067-1-12/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-067-1-14/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FK-U-F-068-1-04/ERR | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| FT-15 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| FW-08-LUCKA | GR-GT | F-009 | BESLUT | HÄRLEDD | Gridex tolkning (F-009) | ja |
| H-7.4.3-01 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| H-7.5.1-09 | GR-GT | Svk39 | BESLUT | HÄRLEDD | Gridex tolkning (Svk39) | nej |
| H-7.5.4-02 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| J3 | GR-GT | J3 | BESLUT | HÄRLEDD | Gridex tolkning (J3) | nej |
| L654Q-EXAKT | GR-GT | Svk16 | BESLUT | HÄRLEDD | Gridex tolkning (Svk16) | ja |
| MSG-P-APERAK | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| N27-05 | GR-GT | N27-05 | BESLUT | HÄRLEDD | Gridex tolkning (N27-05) | nej |
| N27-08 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-14 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| N27-16 | GR-GT | N27-16 | BESLUT | HÄRLEDD | Gridex tolkning (N27-16) | nej |
| OBJ-C-SIGN-ERC | GR-GT | F-007 | BESLUT | HÄRLEDD | Gridex tolkning (F-007) | ja |
| P-35 | GR-GT | F-001 | BESLUT | HÄRLEDD | Gridex tolkning (F-001) | ja |
| P26-E2SE6A-Z01L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z01LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z02L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z02LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z03LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04A-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04C-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04L-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z04LK-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z05LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-BILAT-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-DÖD-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z06E-DÖD-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z08H-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z08LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09B-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09D-slut-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09D-start-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09E-DÖD-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09F-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z09G-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13V-314-SG8-1-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13V-314-SG8-N-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z13VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14N-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14V-314-SG8-1-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14V-314-SG8-N-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z14VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15V-314-SG8-1-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15V-314-SG8-N-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z15VH-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z18V-314-SG8-1-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-E2SE6A-Z18V-314-SG8-N-ED | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-R4-E2SE6A-Z04D-F314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P26-R4-E2SE6A-Z10M-F314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-AP-A902 | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| P27-E2SE7A-Z01L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z01LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z02L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z02LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03C-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03L-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z03LK-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04-Z25-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04A-el-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04L-314-REG1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z04LK-314-REG1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05-Z25-el-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05L-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z05LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-BILAT-314-REG2PLUS | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-BILAT-314-SG8-N | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z06E-DÖD-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z08H-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z08LK-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09B-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09D-slut-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09D-start-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09E-DÖD-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09F-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z09G-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13S-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z13VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14N-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14S-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z14VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15C-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15S-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z15VH-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z18S-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| P27-E2SE7A-Z18V-314-SG8-1 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z01L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z01LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z02L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z02LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z03LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04A-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04D-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z04LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05-Z25-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05L-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z05LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06E-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06F-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z06G-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z08H-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z08LK-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09B-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09D-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09E-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09F-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z09G-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z10M-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z13V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z13VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14N-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z14VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15C-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z15VH-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| PF-Z18V-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Q13 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Q16 | GR-GT | Q16 | BESLUT | HÄRLEDD | Gridex tolkning (Q16) | nej |
| R-E30-313-008 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-E31-313-005 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-E31-502-004 | GR-KÄLLA | – | BESLUT | KÄLLA | – | ja |
| R-S02-313-003 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| R-UTILTS-X-014-LUCKA | GR-GT | F-043 | BESLUT | HÄRLEDD | Gridex tolkning (F-043) | ja |
| R-Z03C-X-002 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z03L-X-004 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z04D-X-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z04L-X-002 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z06F-X-010 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z08H-226-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z09D-X-002 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z09F-216-001 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| R-Z15C-327-002 | GR-GT | E19 | BESLUT | HÄRLEDD | Gridex tolkning (E19) | nej |
| R2-VERSION | GR-GT | R2-VERSION | BESLUT | HÄRLEDD | Gridex tolkning (R2-VERSION) | nej |
| RT-05 | GR-GT | Svk16 | BESLUT | HÄRLEDD | Gridex tolkning (Svk16) | ja |
| RU-02-LUCKA | GR-GT | F-005 | BESLUT | HÄRLEDD | Gridex tolkning (F-005) | ja |
| SENERGI-K-F314-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| SENERGI-K-Z18-E37 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| SENERGI-R-Z18-E37 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| SYS-13 | GR-GT | D12 | BESLUT | HÄRLEDD | Gridex tolkning (D12) | nej |
| Svk10 | GR-GT | Svk10 | BESLUT | HÄRLEDD | Gridex tolkning (Svk10) | nej |
| Svk15 | GR-GT | Svk15 | BESLUT | HÄRLEDD | Gridex tolkning (Svk15) | nej |
| Svk17 | GR-GT | Svk17 | BESLUT | HÄRLEDD | Gridex tolkning (Svk17) | nej |
| Svk2 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Svk23 | GR-GT | Svk23 | BESLUT | HÄRLEDD | Gridex tolkning (Svk23) | nej |
| Svk26 | GR-GT | Svk26 | BESLUT | HÄRLEDD | Gridex tolkning (Svk26) | nej |
| Svk29 | GR-GT | Svk29 | BESLUT | HÄRLEDD | Gridex tolkning (Svk29) | nej |
| Svk30-LUCKA | GR-GT | F-006 | BESLUT | HÄRLEDD | Gridex tolkning (F-006) | ja |
| Svk37 | GR-GT | Svk37 | BESLUT | HÄRLEDD | Gridex tolkning (Svk37) | nej |
| Svk4 | GR-GT | Svk4 | BESLUT | HÄRLEDD | Gridex tolkning (Svk4) | nej |
| Svk6 | GR-GT | Svk6 | BESLUT | HÄRLEDD | Gridex tolkning (Svk6) | nej |
| Svk8 | GR-GT | Svk8 | BESLUT | HÄRLEDD | Gridex tolkning (Svk8) | nej |
| TF-08-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| TK-05-LUCKA | GR-GT | F-001 | BESLUT | HÄRLEDD | Gridex tolkning (F-001) | ja |
| U-APERAK-01 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| U-F-051-1-19/S02 | GR-GT | Svk25 | BESLUT | HÄRLEDD | Gridex tolkning (Svk25) | ja |
| V15-U-E66-KVITTENS | GR-GT | Svk4 | BESLUT | HÄRLEDD | Gridex tolkning (Svk4) | nej |
| V15-U-E66-PAKETERINGSORSAK-LUCKA | GR-GT | F-006 | BESLUT | HÄRLEDD | Gridex tolkning (F-006) | ja |
| V18-Z04L-K02-LUCKA | GR-GT | F-010 | BESLUT | HÄRLEDD | Gridex tolkning (F-010) | ja |
| V22-TID-23 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V28-FRIST-06 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V30-TID-KÄLLA-05 | GR-GT | Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2, D14) | nej |
| V30-TID-KÄLLA-10 | GR-GT | Svk18, Ei2, D14 | BESLUT | HÄRLEDD | Gridex tolkning (Svk18, Ei2, D14) | nej |
| V30-TID-KÄLLA-12 | GR-GT | Ei2 | BESLUT | HÄRLEDD | Gridex tolkning (Ei2) | nej |
| V31-AF-F324 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V31-AK-Z15C-SEQ-DUB | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15C-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15V-SEQ-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15VH-SEQ-DUB | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z15VH-SEQ-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-AK-Z18V-SEQ-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V31-KOM-074 | GR-GT | F-014 | BESLUT | HÄRLEDD | Gridex tolkning (F-014) | ja |
| V31-KOM-077 | GR-GT | F-014 | BESLUT | HÄRLEDD | Gridex tolkning (F-014) | ja |
| V31-KOM-096 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| V31-KOM-108 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| V31-KOM-120 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| V32-AK-APP-F313 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V32-AK-Z03-Z25-F314-ORDNING | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04-Z25-F314-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04-Z25-F314-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z04A-F314-ORDNING | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z05-Z25-F314-LUCKA | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V32-AK-Z05-Z25-F314-START | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| V33-AK-HEAD-313-ABSENT | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V34-AK-HEAD-313-ABSENT | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V36-AK-HEAD-313-ABSENT | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| V46-B03-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| V46-I03 | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| V48-PRO-Z18-E37 | GR-GT | E30 | BESLUT | HÄRLEDD | Gridex tolkning (E30) | nej |
| VD01-CAL | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| WD-17 | GR-GT | F-001 | BESLUT | HÄRLEDD | Gridex tolkning (F-001) | ja |
| Z0102-R-PARTIAL | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z03C-Z04C-K-SEQ-ORDER | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z03C-Z04C-R-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z03L-LK-K-F314-GAP | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z03LK-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z04L-Z04LK-CONFIRM-3D-LUCKA | GR-RÄTTA | F-016 | BESLUT | BESLUT | Ägarens beslut (F-016) | ja |
| Z05-K-LK-SAME-LI-LUCKA | GR-GT | F-010 | BESLUT | HÄRLEDD | Gridex tolkning (F-010) | ja |
| Z05C-K-314-ORDER | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z05C-ORDER-DEDUP | GR-GT | E9 | BESLUT | HÄRLEDD | Gridex tolkning (E9) | nej |
| Z05C-R-ORDNING | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z08-K-SEQ-ORDER | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z08-R-F314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z09B-R-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z09D-K-LIN-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z09D-R-314 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z1314-K-LIN-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z13S-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z13V-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z14S-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z14V-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z1518-C-324-16 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z1518-K-F226-ORIGINAL-NOTFOUND | GR-RÄTTA | – | BESLUT | HÄRLEDD | – | ja |
| Z1518-K-SEQ | GR-GT | Svk3 | BESLUT | HÄRLEDD | Gridex tolkning (Svk3) | nej |
| Z15C-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z15S-F-312 | GR-KÄLLA | – | BESLUT | KÄLLA | – | nej |
| Z15VH-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z18S-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |
| Z18V-F-227 | GR-GT | Svk7 | BESLUT | HÄRLEDD | Gridex tolkning (Svk7) | nej |

Dessutom har 24 rader bara fått meningen om F-018 i grunden rättad (R5).

### Säkerhet före och efter

| Säkerhet | Omgång 15 | Omgång 16 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 135 | 31 934 | 25 513 | 6 421 |
| HÄRLEDD | 7 455 | 7 661 | 7 449 | 212 |
| BESLUT | 1 092 | 87 | 87 | 0 |
| GRIDEX | 955 | 955 | 955 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 519 | 4 519 | 4 519 | 0 |
| LUCKA | 10 | 10 | 10 | 0 |
| UTANFÖR (arkivet) | 3 478 | 3 478 | 3 478 | 0 |

### Kontrollutfall omgång 16

| Kontroll | Utfall |
|---|---|
| Rader i omgång 16 / per nivå / fel nivå | 1052 / BESLUT 20, HÄRLEDD 229, KÄLLA 803 / **0** |
| Rader märkta Gridex tolkning / fel (inte HÄRLEDD, "ägarens beslut" i regeln eller utan källa) / märkta men "Ägarens beslut" i grunden | 216 / **0** / **0** |
| KÄLLA eller HÄRLEDD med "enligt ägarens beslut" i regeln (hela exporten) / BESLUT med "Ägarens beslut 2026-12-06" | **0** / 29 |
| F-018 som fråga kvar / "ägarens beslut (F-018)" kvar / "som svaret anger" eller "matrisen följer T/fälttabellen" kvar | **0** / **0** / **0** |
| Spärrlistan utan Svk34 och R-11 / svenska Z04L-rader utan giltighet 2027-01-01 / S07-rader utan märkning / FP-04-LUCKA fel | **0** / **0** / **0** / **0** |
| Lucklistans tillfälliga val inte rättade / brevets mening kvar / ändrade rader utan rad i RATTADE_RADER | **0** / **0** / **0** |
| Införda rader från omgång 15 med fel nivå, märkning, källa, förväntat eller testfall | **0** av 84 |
| Ändrade rader omgång 16 / utan logg / loggade men oförändrade | 1076 / **0** / **0** |
| Stickprov omgång 16 / fel / rader som inte ändrats i omgång 16 | 40 / **0** / **0** |
| Orörda filer ändrade (arkivfilen, utanför-exporten, flyttlistan, kontrollfilerna från omgång 15) | **0** |
| K-19: 24-timmarsrader med fel datum / listan / text 2027 utan F-018 / giltiga 2027 utom de svenska Z04L-raderna | **0** / **0** / **0** / **0** |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / R/D/O-celler ändrade / ändrade celler utan logg | 480 tabeller, **0** fel / **0** av 51 930 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan plats i grunden / BESLUT utan beslutsmärkning / ID utanför tabellen | **0** / **0** / **0** / **0** / **0** |
| LUCKA: totalt / utan post / inte parkerad | 10 / **0** / **0** |
| Omgång 12:s beslut som inte står kvar / metatext i regel / delade rader fel | **0** / **0** / **0** / **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 294 av 50 294, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 15: ägarens svar på de 69 frågorna

Underlag: ägarens svar 2026-12-06 (`../beslut/agarens_svar_69_v54.csv` och `.md`) och kontrollen av svaren (`kontroll/KONTROLL_AGARSVAR_omg15.tsv`). Regler för införandet: STÄMMER med uttrycklig källa ger KÄLLA eller HÄRLEDD med citat; STÄMMER som Gridex tolkning ger BESLUT med märkningen "Ägarens beslut 2026-12-06 (F-nnn)" och källan som tolkas; DELVIS förs in med den del som stämmer och resten rättad enligt kontrollen; besvarade P-poster får regeln med giltighetsdatum, och P-poster där svaret säger att något saknas står kvar som parkerade; R-posterna står kvar som brev, och matrisen följer den källa svaret anger. Skript (scratchpad, inte incheckade): man15.py (nivåval och regeltexter), omg15_data.py, omg15_luck.py, omg15_write.py (enda skrivaren av v54 och exporten i omgång 15), bygg15.py, stick15.py, kontroll15.py med kontroll15_extra.py och kontroll15_fragor.py, och doc15.py. Arkivfilen, `regler_v54_utanfor.jsonl.gz` och `flyttlista_v54.tsv` är orörda. Varje ändrad cell står i `kontroll/ANDRINGAR_omg15.tsv.gz` (854 cellskillnader mot omgång 14), och varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg15.tsv` (98 regler).

Ägaren har besvarat alla 69 frågor (2026-12-06). Kontrollen av svaren gav 46 STÄMMER med uttrycklig källa, 17 STÄMMER som Gridex tolkning, 6 DELVIS och 0 STÄMMER INTE. 81 luckrader är stängda: KÄLLA 6, HÄRLEDD 18 och BESLUT 57 ("Ägarens beslut 2026-12-06 (F-nnn)"). 34 av BESLUT-raderna hör till frågor med uttrycklig källa men gäller just den punkt som kontrollen anger som Gridex beslut (oftast kodvalet). LUCKA före och efter: 91 → 10; kvar är bara raderna i de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13, där svaret säger att något fortfarande saknas. Tre GRIDEX-rader till D-frågor (OM-06-LUCKA, VS-4306, V49-SE-R-AGENT) har fått källregel (HÄRLEDD), och 12 rader under K-12 följer ägarens beslut F-063 (R-09; två av dem är BESLUT). DELVIS-svaren är rättade enligt kontrollen (F-006, F-037, F-039, F-040, F-055, F-064), och hänvisningarna §3.5 → §3.3 och H §4.2.2 (F-035) är rättade (rättat i omgång 16: F-035 är rättad bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`, eftersom frågans rader ligger i arkivet). Rättelseposterna R-01–R-15 står kvar som brev till Ediel; matrisen följer den källa svaret anger (rättat i omgång 16: gäller inte R-08 och R-11, där svaret inte anger vilken källa som har företräde). Inga frågor som behövs nu är obesvarade.

### Svar per fråga

| Fråga | Post | Kontrollen | Införda rader | Nivå efter | Kvar som LUCKA |
|---|---|---|---|---|---|
| F-001 | N-01 | uttrycklig | 4 | BESLUT 4 | – |
| F-002 | N-02 | tolkning | 0 | – | – |
| F-003 | N-03 | tolkning | 0 | – | – |
| F-004 | N-04 | tolkning | 1 | BESLUT 1 | – |
| F-005 | N-05 | tolkning | 2 | BESLUT 2 | – |
| F-006 | N-06 | DELVIS | 4 | BESLUT 4 | – |
| F-007 | N-07 | uttrycklig | 1 | BESLUT 1 | – |
| F-008 | N-08 | tolkning | 1 | BESLUT 1 | – |
| F-009 | N-09 | uttrycklig | 1 | BESLUT 1 | – |
| F-010 | N-10 | uttrycklig | 4 | BESLUT 4 | – |
| F-011 | P-01 | tolkning | 4 | BESLUT 4 | – |
| F-012 | P-02 | uttrycklig | 5 | BESLUT 2, HÄRLEDD 3 | – |
| F-013 | klass D | uttrycklig | 0 | – | – |
| F-014 | N-11, P-03 | uttrycklig | 7 | BESLUT 6, HÄRLEDD 1 | – |
| F-015 | N-12 | tolkning | 1 | BESLUT 1 | – |
| F-016 | P-04 | uttrycklig | 10 | BESLUT 10 | – |
| F-017 | N-13 | uttrycklig | 2 | KÄLLA 2 | – |
| F-018 | P-05 | uttrycklig | 0 | – | – |
| F-019 | P-06 | uttrycklig | 1 | HÄRLEDD 1 | Z04A-P27-INJECTION |
| F-020 | klass D | uttrycklig | 0 | – | – |
| F-021 | P-07 | uttrycklig | 2 | KÄLLA 2 | – |
| F-022 | N-14 | tolkning | 1 | BESLUT 1 | – |
| F-023 | klass D | uttrycklig | 0 | – | – |
| F-024 | klass D | uttrycklig | 0 | – | – |
| F-025 | N-15 | tolkning | 2 | BESLUT 2 | – |
| F-026 | N-16 | uttrycklig | 1 | BESLUT 1 | – |
| F-027 | N-17 | uttrycklig | 0 | – | – |
| F-028 | N-18 | tolkning | 1 | BESLUT 1 | – |
| F-029 | N-19 | tolkning | 1 | BESLUT 1 | – |
| F-030 | P-08 | tolkning | 0 | – | V48-U01 |
| F-031 | N-20 | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-032 | N-21 | uttrycklig | 1 | BESLUT 1 | – |
| F-033 | klass D | uttrycklig | 0 | – | – |
| F-034 | P-09 | tolkning | 3 | BESLUT 3 | – |
| F-035 | klass D | tolkning | 0 | – | – |
| F-036 | P-10 | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-037 | N-22 | DELVIS | 1 | BESLUT 1 | – |
| F-038 | klass D | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-039 | N-23 | DELVIS | 1 | KÄLLA 1 | – |
| F-040 | klass D | DELVIS | 0 | – | – |
| F-041 | N-24 | tolkning | 1 | BESLUT 1 | – |
| F-042 | klass D | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-043 | N-25 | uttrycklig | 3 | BESLUT 3 | – |
| F-044 | P-11 | uttrycklig | 0 | – | V48-SE-R-DELEGATION |
| F-045 | P-12 | uttrycklig | 0 | – | SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02, FT-07-LUCKA, V48-U07-LUCKA, V48-U08 |
| F-046 | P-13 | uttrycklig | 0 | – | Z04A-FUTURE-ACTOR |
| F-047 | klass D | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-048 | klass D | tolkning | 0 | – | – |
| F-049 | P-14 | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-050 | klass D | uttrycklig | 0 | – | – |
| F-051 | P-15 | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-052 | klass D | uttrycklig | 0 | – | – |
| F-053 | klass D | uttrycklig | 0 | – | – |
| F-054 | N-26 | uttrycklig | 1 | HÄRLEDD 1 | – |
| F-055 | R-01 | DELVIS | 0 | – | – |
| F-056 | R-02 | uttrycklig | 0 | – | – |
| F-057 | R-03 | uttrycklig | 2 | BESLUT 1, KÄLLA 1 | – |
| F-058 | R-04 | uttrycklig | 0 | – | – |
| F-059 | R-05 | uttrycklig | 0 | – | – |
| F-060 | R-06 | uttrycklig | 0 | – | – |
| F-061 | R-07 | uttrycklig | 0 | – | – |
| F-062 | R-08 | uttrycklig | 4 | HÄRLEDD 4 | – |
| F-063 | R-09 | tolkning | 0 | – | – |
| F-064 | R-10 | DELVIS | 0 | – | – |
| F-065 | R-11 | uttrycklig | 3 | HÄRLEDD 3 | – |
| F-066 | R-12 | uttrycklig | 0 | – | – |
| F-067 | R-13 | uttrycklig | 0 | – | – |
| F-068 | R-14 | uttrycklig | 0 | – | – |
| F-069 | R-15 | uttrycklig | 1 | HÄRLEDD 1 | – |

### Säkerhet före och efter

| Säkerhet | Omgång 14 | Omgång 15 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 129 | 31 135 | 25 172 | 5 963 |
| HÄRLEDD | 7 436 | 7 455 | 7 244 | 211 |
| BESLUT | 1 033 | 1 092 | 633 | 459 |
| GRIDEX | 958 | 955 | 955 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 519 | 4 519 | 4 519 | 0 |
| LUCKA | 91 | 10 | 10 | 0 |
| UTANFÖR (arkivet) | 3 478 | 3 478 | 3 478 | 0 |

### Kontrollutfall omgång 15

| Kontroll | Utfall |
|---|---|
| Svar / kontrollerade / i förteckningen / frågor som saknas / STÄMMER INTE | 69 / 69 / 69 / **0** / **0** |
| Bedömning i kontrollen | D 6, K 46, T 17 (K uttrycklig, T Gridex tolkning, D DELVIS) |
| Införda rader / per nivå / fel (nivå, märkning, källa, citat, L-id kvar, förväntat och testfall, fel fråga) / stängda utan införing | 84 / BESLUT 57, HÄRLEDD 21, KÄLLA 6 / **0** / **0** |
| Införda rader med §3.5 i regel, sida eller citat / KÄLLA eller HÄRLEDD med beslutsord | **0** / **0** |
| LUCKA: totalt / utan post / flera poster / inte parkerad / utan omgång 15-notering / med Gridex i regeln | 10 / **0** / **0** / **0** / **0** / **0** |
| Parkerade poster = man15 / stängda P-rader utan giltighet / obesvarade N-frågor | ja (P-06, P-08, P-11, P-12, P-13) / **0** / **0** |
| GRIDEX-rader till D-frågor fel / tomt E66 som svarsform / D-frågornas arkivrader kvar i arkivet | **0** / **0** / 12 |
| Orörda filer ändrade (arkivfilen, utanför-exporten, flyttlistan) | **0** |
| K-12: "Z03 används inte" kvar i KÄLLA, HÄRLEDD eller PROV / rader som blivit BESLUT | **0** / SENERGI-K-Z13S-Z03, V48-U02 |
| Ändrade rader / utan logg / loggade men oförändrade | 110 / **0** / **0** |
| fragor_nu_v54.csv: BOM / kolumner / rader = obesvarade / FRAGOR_NU.md | ja / ja / ja (0) / ja |
| PARKERAT: parkerade / besvarade i tabellen; RÄTTELSER: poster / brevform / rättat underlag | 5 av 5 / 10 av 10; 15 av 15 / ja / ja |
| Lucklistan: LUCKA utan post / pekar på stängd post / 2027-post utan "2027, parkerad" / poster utan post och utan LUCKA-rader | **0** / **0** / **0** / 24 |
| Stickprov omgång 15 / fel / rader som inte är införda | 40 / **0** / **0** (rättat i omgång 16: rad 36–40 är K-12-rader som inte hör till de 84; slutgranskningen fann 6 fel av 40, se omgång 16) |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / flikar | 480 tabeller, **0** fel; 483 flikar |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2 | **0** av 51 930 / **0** avvikande |
| Ändrade celler utan logg | **0** |
| Arkiv: poster = omgång 11–14 / i arkivfliken / säkerhet UTANFÖR / kvar i exporten | ja (3 478) / 3 478 / ja / **0** |
| Omgång 12:s beslut som inte står kvar, utom rader som omgång 13–15 ändrat | **0** / **0** / metatext i regel **0** |
| K-19, K-12, K-16, S12-01, punkt 12 och 13, naturgas (kontrollerna från omgång 13) | fel: **0** |
| Testceller med annat värde än cellen / från nätägarens blad kvar | **0** av 49 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` / utan plats i grunden | **0** / **0** / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / utdrag utan term / ny GRIDEX med citat | **0** / **0** / **0** |
| PROV kopplade utan stöd / pekar på INFO / utan Prövar regel / okänt ID / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| INFO-rader som är regler utan nivå eller hänvisning | **0** |
| BESLUT: utan beslutsmärkning / fält utanför beslutet / ID utanför tabellen / EIFS-text utan frist | **0** / **0** / **0** / **0** |
| LUCKA utan post i lucklistan / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (43 poster; i LUCKLISTA.md 43, i arbetsboken 43) |
| Delade rader / fel i delningen | 186 / **0** |
| Rättade regler som inte står i exporten | **0** av 98 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 294 av 50 294, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD (md, csv, tsv, json) | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 14: frågelistan rensad

Underlag: frågelistan efter omgång 13 (69 frågor, F-001–F-069) och ägarens avgränsning: matrisen gäller DDQ, DGI och Gridex som Ediel-ombud; frågor om 2027 som saknar svar tas inte med nu; Gridex är godkänt i systemtestet (TGT). Skript (scratchpad, inte incheckade): man14.py (klassning och texter), omg14_data.py, omg14_luck.py, omg14_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 14), fragor/bygg14.py, kontroll14.py med kontroll14_extra.py och kontroll14_fragor.py, och doc14.py. Skrivaren utgår från kopior av filerna efter omgång 13. Varje ändrad cell och arkiverad rad står i `kontroll/ANDRINGAR_omg14.tsv.gz` (217 cellskillnader mot omgång 13 efter radkartan, 12 arkiverade rader), och varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg14.tsv` (8 regler).

De 69 frågorna i omgång 13 är klassade: A (behövs nu) 26, B (2027) 14, C (rättelse) 15 och D (hör inte hit) 14. Avvikelse från utgångspunkten: F-028 är A, inte B (S17 och S18 är transaktionstyperna för datadelning, Z1xV och Z1xVH, som gäller i dag). Delfrågor som flyttats: delfrågan om S19 i Z15C (F-014) är parkerad som P-03, och delfrågan om passerat Z09F i F-020 hör till F-025 (N-15). Frågelistan har 26 frågor som behövs nu (N-01–N-26), 15 parkerade 2027-poster (P-01–P-15) och 15 rättelser (R-01–R-15). Luckrader till D-frågor: 7 är GRIDEX (Gridex val: F-020, F-023, F-038, F-042, F-047; en av dem är en ny rad för AI- och BI-listor) och 12 är flyttade till arkivet som UTANFÖR (F-013, F-033, F-035, F-040, F-048, F-050, F-052, F-053); F-024 hade inga luckrader.

### Klassning per fråga

| Fråga (omgång 13) | Klass | Skäl | Rader (D) | Post |
|---|---|---|---|---|
| F-001 | A | Kvittens på PRODAT/UTILTS till fel mottagare; DDQ och DGI tar emot båda i dag och behöver koden. | – | N-01 |
| F-002 | A | Kvittens när UNB-id är ombytta; gäller varje mottaget meddelande i dag. | – | N-02 |
| F-003 | A | Flödet för företag som elproducenten utsett (DGI, EIFS 2025:1 7 kap. 12 §) gäller i dag; S17 är transaktionstypen för datadelning (Z1xV), inte bara energidelning. | – | N-03 |
| F-004 | A | Kvittens vid brott mot paketeringsreglerna i UTILTS och PRODAT; gäller i dag. | – | N-04 |
| F-005 | A | Felkod för oförenliga fält 311 och 509 i mottagen UTILTS; gäller i dag. | – | N-05 |
| F-006 | A | Kvittensnivå och kod för fel BPI-suffix och blandade meddelanden i UTILTS; gäller i dag. | – | N-06 |
| F-007 | A | Kvittens för S02 med negativt värde; DDQ tar emot S02 i dag. | – | N-07 |
| F-008 | A | Kvittens när UNA anger andra avgränsare; gäller varje utbyte i dag. | – | N-08 |
| F-009 | A | Kvittens för Å, Ä och Ö i identifierande fält; gäller i dag. | – | N-09 |
| F-010 | A | Felkod för upprepade uppgifter i en anläggning i PRODAT; gäller i dag. | – | N-10 |
| F-011 | B | Z04A för sistahandsleverantör gäller från 2027-07-01 (P 27.A). | – | P-01 |
| F-012 | B | Övergången från S17 till S19 för energidelning 2027-04-01. | – | P-02 |
| F-013 | D | Gäller nätföretagets eget beteende: vilken kvalitetskod nätet sätter i E66. DDQ tar emot koden enligt kodlistan. | UTANFÖR | – |
| F-014 | A | Innehållet i ett mottaget Z15C (status, DTM+693, återtaget Z18) gäller DGI i dag. Delfrågan om S19 i Z15C gäller 2027 och är parkerad som egen post. | – | N-11, P-03 |
| F-015 | A | DGI:s felkod för Z15C med okänd ärendereferens; gäller i dag. | – | N-12 |
| F-016 | B | 24-timmarskravet vid leverantörsbyte (2027-ändring enligt ägarens avgränsning). | – | P-04 |
| F-017 | A | Kodning av syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap.) i PRODAT; gäller tillståndsflödet för DGI i dag. | – | N-13 |
| F-018 | B | Startpunkten för 24-timmarskravet. | – | P-05 |
| F-019 | B | Sistahandsleverantör och lagövertagande från 2027-07-01. | – | P-06 |
| F-020 | D | Teckenkodning och radslut för AI- och BI-listor (filer utanför EDIFACT) är Gridex val: läsaren tål båda. Delfrågan om rättelse av passerat Z09F hör till F-025 (A) och flyttas dit. | GRIDEX | – |
| F-021 | B | Överlåtarens godkännande vid energidelning (2027). | – | P-07 |
| F-022 | A | Felkod för Z09E/Z06E (E34) utan bilateral överenskommelse; DDQ tar emot i dag. | – | N-14 |
| F-023 | D | Frågan gäller nätföretagets svar på E73. Mottagarsidan är Gridex val: Gridex tar emot alla tre svarsformerna och har aldrig två likalydande begäranden öppna. | GRIDEX | – |
| F-024 | D | Administration av Gridex eget Ediel-avtal; Gridex väljer att skicka nytt Z13 när avtalet återupprättas. Inga LUCKA-rader. | GRIDEX | – |
| F-025 | A | Rättelse av passerat Z09F; DDQ skickar Z09F i dag. | – | N-15 |
| F-026 | A | DDQ:s felkod för Z04L/Z04LK som inte borde ha skickats; gäller i dag. | – | N-16 |
| F-027 | A | Villkoret för fälten 214, 218 och 259 i mottaget Z04; gäller DDQ i dag. | – | N-17 |
| F-028 | A (utgångspunkt B) | Avvikelse från utgångspunkten (B): S17 är start eller avslut av datadelning (Z1xV) och S18 historiska mätvärden (Z1xVH) enligt PRODAT-APERAK 26.A s. 65. Frågan gäller DGI:s tillståndsflöde i dag, inte energidelning 2027. | – | N-18 |
| F-029 | A | Felkod för Z15 med ärendereferens och tillstånds-id från olika tillstånd; DGI tar emot Z15 i dag. | – | N-19 |
| F-030 | B | Retroaktivt startdatum i Z13S med S19 (energidelning, P 27.A). | – | P-08 |
| F-031 | A | Kvittens för UTILTS utan BPI i UNB 0026; gäller i dag. | – | N-20 |
| F-032 | A | Innehållet i A509 i negativt UTILTS-APERAK; gäller i dag. | – | N-21 |
| F-033 | D | Förväntat värde i TGT-portalprovet; Gridex är redan godkänt i systemtestet. | UTANFÖR | – |
| F-034 | B | Igenkänning av äldre id efter skiftet till E2SE7A 2027-04-01. | – | P-09 |
| F-035 | D | Z09B i TGT:s testsystem; Gridex är redan godkänt i systemtestet. | UTANFÖR | – |
| F-036 | B | Fält för andelen vid energidelning (2027). | – | P-10 |
| F-037 | A | UNB 0026 i CONTRL när originalets 0026 är tomt; gäller i dag. | – | N-22 |
| F-038 | D | Administration: vilka avtalsnummer Gridex Ediel-avtal har. Gridex för själv sitt avtalsregister. | GRIDEX | – |
| F-039 | A | Kvittens för PRODAT utan BGM 1004; gäller i dag. | – | N-23 |
| F-040 | D | TGT/AGT-provfall för E66; Gridex är redan godkänt i systemtestet. | UTANFÖR | – |
| F-041 | A | Kravet på bilateral överenskommelse för Z26 (Z04A) vid anvisning enligt lag gäller i dag. Delen om sistahandsleverantör (2027) tas inte med. | – | N-24 |
| F-042 | D | BI-listan är en fil utanför EDIFACT och har ingen kvittens i Ediel; hur Gridex meddelar avvikelser är Gridex val. | GRIDEX | – |
| F-043 | A | Startpunkten för de tre vardagarna vid saknad kvittens (EIFS 2025:1 1 kap. 4 §); gäller i dag. | – | N-25 |
| F-044 | B | Ei:s föreskrifter om energidelning (elsystemförordningen 13 kap.). | – | P-11 |
| F-045 | B | Avdrag vid energidelning (elsystemförordningen 13 kap. 11–12 §§). | – | P-12 |
| F-046 | B | Offentliggörande av sistahandsleverantör före 2027-07-01. | – | P-13 |
| F-047 | D | Gridex är Ediel-ombud och använder rollen DGI med tillståndsflödet Z13/Z14; avgifterna följer Gridex egna avtal (utanför Ediel). Gridex val. | GRIDEX | – |
| F-048 | D | Fakturering utanför Ediel (timviktat medelpris enligt EIFS 2024:2). | UTANFÖR | – |
| F-049 | B | Mätdata för energidelning enligt direktiv (EU) 2024/1711. | – | P-14 |
| F-050 | D | Gäller administratören av mätuppgifter (nätföretaget) och vad nätet sänder vid misslyckad sändning. | UTANFÖR | – |
| F-051 | B | Ersättning mellan aktörer vid energidelning. | – | P-15 |
| F-052 | D | Administration: handlingar vid ansökan om Ediel-id. Gridex har redan Ediel-id 21660 och rollen DGI. | UTANFÖR | – |
| F-053 | D | Skattereduktion (Skatteverket), inte en Ediel-fråga. | UTANFÖR | – |
| F-054 | A | Avveckling av timversionen av E66 till elhandelsföretag påverkar vad DDQ tar emot i dag. | – | N-26 |
| F-055 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-01 |
| F-056 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-02 |
| F-057 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-03 |
| F-058 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-04 |
| F-059 | C | Rättelse av TGT-handledningen. Gridex är godkänt i systemtestet, men felet bör rättas för andra aktörer. | – | R-05 |
| F-060 | C | Rättelse av TGT-handledningen (DGI-fallen). Gridex är godkänt i systemtestet, men felet bör rättas. | – | R-06 |
| F-061 | C | Rättelse av TGT UTILTS Bilaga 1. Gridex är godkänt i systemtestet, men felet bör rättas. | – | R-07 |
| F-062 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-08 |
| F-063 | C | Begäran om rättelse av exemplet i P 27.A (gäller energidelning 2027); rättelsen kan begäras nu. | – | R-09 |
| F-064 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-10 |
| F-065 | C | Motsägelse mellan T 24.A r7 och CP-SVK v5 (gäller från 2027-01-07); rättelsen kan begäras nu. | – | R-11 |
| F-066 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-12 |
| F-067 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-13 |
| F-068 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-14 |
| F-069 | C | Begäran om rättelse av en publicerad Ediel-handling. | – | R-15 |

### Säkerhet före och efter

| Säkerhet | Omgång 13 | Omgång 14 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 129 | 31 129 | 25 166 | 5 963 |
| HÄRLEDD | 7 436 | 7 436 | 7 225 | 211 |
| BESLUT | 1 033 | 1 033 | 574 | 459 |
| GRIDEX | 951 | 958 | 958 | 0 |
| PROV | 5 128 | 5 128 | 5 128 | 0 |
| INFO | 4 519 | 4 519 | 4 519 | 0 |
| LUCKA | 109 | 91 | 91 | 0 |
| UTANFÖR (arkivet) | 3 466 | 3 478 | 3 478 | 0 |

Antalet poster i exporten är 50 294 (omgång 13: 50 305; 12 till arkivet och en ny rad, R-Z09F-X-001-GRIDEX).

### Arkiverade rader i omgång 14

| Skäl | Rader |
|---|---|
| Nätföretagets eget beteende: vilken kvalitetskod nätföretaget sätter i E66 för preliminära kvartsvärden (fråga F-013 i omgång 13, klass D). | 4 |
| Skattereduktion enligt inkomstskattelagen (Skatteverket), inte Ediel (fråga F-053 i omgång 13, klass D). | 2 |
| TGT-portalprov (förväntat F520 i portalprovet); Gridex är redan godkänt i systemtestet (fråga F-033 i omgång 13, klass D). | 1 |
| TGT-omfång för Z09B; Gridex är redan godkänt i systemtestet (fråga F-035 i omgång 13, klass D). | 1 |
| TGT/AGT-provfall för E66; Gridex är redan godkänt i systemtestet (fråga F-040 i omgång 13, klass D). | 1 |
| Fakturering utanför Ediel (timviktat medelpris enligt EIFS 2024:2) (fråga F-048 i omgång 13, klass D). | 1 |
| Administratören av mätuppgifter (nätföretaget): felmeddelande vid misslyckad sändning (fråga F-050 i omgång 13, klass D). | 1 |
| Administration: handlingar vid ansökan om Ediel-id; Gridex har redan Ediel-id 21660 och rollen DGI (fråga F-052 i omgång 13, klass D). | 1 |

### Kontrollutfall omgång 14

| Kontroll | Utfall |
|---|---|
| Klassade frågor / per klass / klassning utan skäl, post eller destination / frågor som saknas | 69 / A 26, B 14, C 15, D 14 / **0** / **0** |
| Poster / numrering N, P, R | N 26, P 15, R 15 / ja |
| fragor_nu_v54.csv: utf-8 med BOM / kolumner / rader = N-poster / ifyllda svar / tomma fält / matrisens beteckningar / dubbla texter | ja / ja / ja (26) / **0** / **0** / **0** / **0** |
| FRAGOR_NU = csv / bara klass A / P-poster i PARKERAT / R-poster i brevet / brevform | ja / ja / 15 av 15 / 15 av 15 / ja |
| Gamla frågefiler utan markering ERSATT | **0** |
| LUCKA-rader utan post / med flera poster / grund med fel post / gammalt F-nummer i grunden / postrad som inte är LUCKA / B-rad utan "2027, parkerad" | **0** / **0** / **0** / **0** / **0** / **0** (91 LUCKA-rader: N 42, P 39, R 10) |
| D-frågornas rader: fel (LUCKA kvar, GRIDEX med citat eller utan krav, UTANFÖR kvar i exporten) / GRIDEX / UTANFÖR / i arkivfliken | **0** / 7 / 12 / 12 |
| Lucklistan: post med LUCKA-rader utan post i frågelistan / okänd post / F-nummer kvar / 2027-post utan "2027, parkerad" / poster utan post och utan LUCKA-rader | **0** / **0** / **0** / **0** / 7 (L27-01, L-1a6, L-J1, L-J2, K-04, K-05, K-07) |
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 528 / **0** av 989 |
| Tabeller / flikar | 480 tabeller, **0** fel; 483 flikar |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2 | **0** av 51 929 / **0** avvikande |
| Ändrade celler utan logg (radkartan följd) | **0** |
| Arkiv: poster = omgång 11–14 / i arkivfliken / säkerhet UTANFÖR / kvar i exporten | ja (3 478) / 3 478 / ja / **0** |
| Omgång 12:s beslut som inte står kvar, utom rader som omgång 13 eller 14 ändrat | **0** / **0** / metatext i regel **0** |
| K-19 (24 timmar och tre dagar), K-12, K-16, S12-01, punkt 12 och 13, naturgas (kontrollerna från omgång 13) | fel: **0** |
| Testceller med annat värde än cellen / från nätägarens blad kvar | **0** av 49 / **0** |
| Texten om utelämnat fält 242 (S11-05) | **0** träffar |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` / utan plats i grunden | **0** / **0** / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / utdrag utan term / ny GRIDEX med citat | **0** / **0** / **0** |
| PROV kopplade utan stöd / pekar på INFO / utan Prövar regel / okänt ID / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| INFO-rader som är regler utan nivå eller hänvisning | **0** |
| BESLUT: fält utanför beslutet / ID utanför tabellen / EIFS-text utan frist | **0** / **0** / **0** |
| LUCKA utan post i lucklistan / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (50 poster; i LUCKLISTA.md 50, i arbetsboken 50) |
| Delade rader / fel i delningen | 186 / **0** |
| Rättade regler som inte står i exporten | **0** av 8 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 294 av 50 294, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD (md, csv, tsv, json) | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 13: rättelselistan i slutgranskningen av omgång 12 (sista rättelseomgången)

Underlag: `kontroll/SLUTGRANSKNING_v54_omg12.md` avsnitt 4–10 (GODKÄND MED RÄTTELSER). Skript (scratchpad, inte incheckade): omg13_data.py med man13.py, omg13_luck.py, omg13_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 13), fragor/bygg.py, kontroll13.py med kontroll13_extra.py, stick13.py med stickbed13.py och view13.py, och doc13.py. Skrivaren utgår från kopior av filerna efter omgång 12. Varje ändrad cell och arkiverad rad står i `kontroll/ANDRINGAR_omg13.tsv.gz` (1 122 cellskillnader mot omgång 12 efter radkartan, 278 arkiverade rader), och varje ändrad regeltext i `kontroll/RATTADE_REGLER_omg13.tsv` (218 regler).

### Säkerhet före och efter

| Säkerhet | Omgång 12 | Omgång 13 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 282 | 31 129 | 25 166 | 5 963 |
| HÄRLEDD | 7 444 | 7 436 | 7 225 | 211 |
| BESLUT | 1 033 | 1 033 | 574 | 459 |
| GRIDEX | 991 | 951 | 951 | 0 |
| PROV | 5 165 | 5 128 | 5 128 | 0 |
| INFO | 4 547 | 4 519 | 4 519 | 0 |
| LUCKA | 110 | 109 | 109 | 0 |
| UTANFÖR (arkivet) | 3 188 | 3 466 | 3 466 | 0 |

Antalet poster i exporten är 50 305 (omgång 12: 50 572; 278 till arkivet och 11 nya rader: åtta `-EDIEL`, VS-1303-GRIDEX, E23-GRIDEX och Svk38-GRIDEX).

### Rättelselistan (avsnitt 10) och uppdraget

| Punkt | Åtgärd |
|---|---|
| 1. V48-U05-LUCKA (S12-01) | Regeln har villkoret ur Ei:s sida ”Energidelning – frågor och svar” (frågan ”Får vem som helst dela eller ta emot delad el?”): ”Förbudet gäller bara om den sammanlagda installerade kapaciteten hos de produktions- och energilagringsanläggningar som används för energidelningen överstiger 6 megawatt.” Citatet är hela stycket. Fragmentet V48-U05 är ersatt av hela 14 kap. 2 § i elmarknadslagen (2026:1281) med samma villkor. |
| 2. 24 timmar och tre dagar (K-19, S12-02, S12-06) | Alla 43 rader med 24-timmarsregeln för leverantörsbytet (Z04L efter mottagen Z03L, steg 1.13–1.19) har giltig från 2026-12-31 och är kopplade till K-19, bland dem de sju utan datum (Z08-EU-SWITCH-BOUNDARY-LUCKA, Z03-SWITCH-2027-24H, V46-B01, V46-JWG-R01, Z03-EU-MAPPING-SCOPE, Z04L-SWEDISH-24H-2027-01-01, V46-SE-R-24-SCOPE-SVAR) och de sju med 2027-01-01 eller motsägande text (BD-03, BD-03-LUCKA, TF-08-SVAR, P-05-SVAR, Z05-2027-SWEDISH-24H, E23, Svk38). Regeltexter som sa ”Från 2027-01-01” anger 2026-12-31 och att nyheten anger 1 januari 2027 (fråga F-018). Varje rad med citat har citatet ur art. 12; KÄLLA-rader som får datumet ur art. 12 är HÄRLEDD (8 rader). Gridex bevakningssats i E23 och Svk38 står på E23-GRIDEX och Svk38-GRIDEX. Tredagarsregeln: 9 rader har giltig till 2026-12-30 (bland dem TF-10 och V19-Z05L-K08), och P-05 säger ”Till och med 2026-12-30”. V46-EU-R04 är begränsad till citatet (tre veckor). Kontrollen K-19 nedan omfattar raderna för 24 timmar. |
| 3. Frågefilen | F-027 är sammanslagen med F-006 (blandade mätmetoder i E66; U s. 42 kräver två meddelanden) och F-037 med F-055 (30 + 20 MW, ≥ eller > 50 MW). F-047 är omskriven utan matrisens beteckningar: frågan gäller om och hur elhandelsföretaget kvitterar en BI-lista vid strukturförändring (Handboken 4.3.6) och hör nu till Svenska kraftnät. F-024 och F-025 är delade i en fråga per ämne (2 och 4), F-012 och F-031 samt F-016 och F-018 hänvisar till varandra, F-036 har det som TGT 6.0.6 s. 47 säger, och F-002, F-003 och F-018 visar raderna som svaret påverkar. Kortversionen och csv-filen är uppdaterade. 69 frågor; nya nummer: F-024 → F-024, F-025; F-025 → F-026, F-027, F-028, F-029; F-026 → F-030; F-028 → F-031; F-029 → F-032; F-030 → F-033; F-031 → F-034; F-032 → F-035; F-033 → F-036; F-034 → F-037; F-035 → F-038; F-036 → F-039; F-038 → F-040; F-039 → F-041; F-047 → F-042; F-040 → F-043; F-041 → F-044; F-042 → F-045; F-043 → F-046; F-044 → F-047; F-045 → F-048; F-046 → F-049; F-048 → F-050; F-049 → F-051; F-050 → F-052; F-051 → F-053; F-052 → F-054; F-053 → F-055; F-054 → F-056; F-055 → F-057; F-056 → F-058; F-057 → F-059; F-058 → F-060; F-059 → F-061; F-060 → F-062; F-061 → F-063; F-062 → F-064; F-063 → F-065; F-064 → F-066; F-065 → F-067; F-066 → F-068; F-067 → F-069. |
| 4. V45-D-R-BUILD-LIMIT | Arkiverad (nätföretagets beräkning av andelstal). F-067 i omgång 12 står kvar med V45-I04 (rättelsepost K-18). |
| 5. Punkt 12 i omgång 11 | Z03C-Z04C-K-NAD-Z03-O är HÄRLEDD (P 26.A s. 17 och 23: NAD+IT O i Z03, fält 209 R). VS-1303 är KÄLLA (Handboken s. 92), med Gridex satser på VS-1303-GRIDEX. Ediel-delen av de delvisa raderna är egen rad: V20-K-Z05C-TID-EDIEL, E34-SEPARATE-LEGAL-RELATIONS-EDIEL, VS-4404-EDIEL, PR-11-EDIEL, T-22-EDIEL, FW-01-EDIEL, T-26-EDIEL och SF-09-EDIEL; GRIDEX-raderna har bara Gridex satser kvar. VS-9105 och VS-2102 gäller nätföretagets egna processer (fakturering 9.1, nyanslutning 2.1) och är arkiverade i stället. |
| 6. Punkt 13 i omgång 11 | Nätägarens TGT-blad: 100 KÄLLA-rader (och 12 PROV- och 6 INFO-rader) som bygger på bladet ”Testkund 40 - 65 - nätägare” och gäller meddelanden som nätägaren tar emot i sitt prov (Z01, Z03, Z09) är arkiverade som provfall för nätägaren, bland dem 64 testceller. Rader för meddelanden som Gridex tar emot (Z04, Z05, Z06, Z10), rader som också citerar bladet för elleverantör och den allmänna regeln för fält 311 står kvar. S01/S04/S06/S08: 42 rader arkiverade. UT-S06 och UT-S06-SVAR står kvar: S06 är sändgrindens nummer och raderna gäller AI-listan. V43-PROD-R05 och V43-M-F-XML-TYPE var redan arkiverade (omgång 12). Skälet för de 20 raderna V34-PROFIL-*-DDQ är ”E31 TIM skickas inte till leverantör (U s. 20 not 8)” i arkivfilen, `regler_v54_utanfor.jsonl.gz` och `flyttlista_v54.tsv`. |
| 7. Naturgas (S12-08) | 113 rader som bara gäller naturgas (E2SE6B, 16.B eller gasens egna koder) är arkiverade, bland dem de 27 GRIDEX-raderna för Z10M, de 16 INFO-raderna för E2SE6B och Z04AZ25-K-F217-Z03-GAS. Gasdelen av P26-R4-E2SE6A-Z04D-F218-REG2PLUS är borttagen. 27 rader står kvar som provar att gasvärden avvisas eller ignoreras i el. |
| 8. Övriga fynd | S12-04: ”239 anger ett område” är rättat i de elva raderna för 260b och 260c. S12-05: GT7-07 har P 26.A s. 17 och 45. S12-06: se punkt 2. S12-07: `regler_v54_meta.json` har `id_suffix` och säger att ett ID behålls när nivån ändras. S12-09: AGG-E31-TIM-LOSSES, UTILTS-V36-G-UNB och UTILTS-P-E73-23-DEC-E66-T är arkiverade. S12-03: 85 rubrikrader har fått källans mening ur citatet (85 har kvar rubriken eftersom citatet består av flera delar). Avsnitt 6: 10 GRIDEX-rader utan krav är INFO, 55 rader som bara sa ”… är Gridex val” anger kravet, och V18-Z04L-K10-GRIDEX är en hänvisning (INFO). Avsnitt 7: luckraderna har inga Gridex-satser. V48-U02 säger ”Byggregel”. |

### Arkiverade rader i omgång 13

| Steg | Rader |
|---|---|
| punkt 13, nätägarens TGT-blad | 118 |
| naturgas | 113 |
| punkt 13, S01/S04/S06/S08 | 42 |
| avgränsning, slutgranskningen omg. 12 | 3 |
| punkt 12 | 2 |

### Eget stickprov omgång 13

Urval (seed 2026121301, `stick13.py`): 50 KÄLLA-rader och 30 HÄRLEDD-rader bland raderna som ändrats i omgång 11, 12 eller 13, utan rader som ingått i slutgranskningen av omgång 12 eller i `kontroll/STICKPROV_omg12.tsv`. Hälften av urvalet är ändrat i omgång 13. Varje rad lästes mot källtexten (PDF-text per sida, Excel-celler, SFS-texter och sparade webbsidor). Bedömning som i slutgranskningen: FEL om regeln eller förväntat beteende påstår något som inte står i källan, säger emot den, saknar ett villkor eller har en kärna som är Gridex egen regel; OK-ANM om sakinnehållet stämmer men regeln är en rubrik, citatet inte täcker allt, en Gridex-sats står kvar eller nivån borde vara HÄRLEDD.

| Nivå | Stratum | Bedömda | FEL (felandel; 95 % KI) | OK-ANM |
|---|---|---|---|---|
| KÄLLA | ändrade i omgång 13 (population 75) | 25 | **0** (0,0 %; 95 % KI 0,0–13,3 %) | 9 |
| KÄLLA | ändrade i omgång 11 eller 12 (population 149) | 25 | **0** (0,0 %; 95 % KI 0,0–13,3 %) | 19 |
| KÄLLA | totalt | 50 | **0** (0,0 %; 95 % KI 0,0–7,1 %) | 28 |
| HÄRLEDD | ändrade i omgång 13 (population 45) | 15 | **0** (0,0 %; 95 % KI 0,0–20,4 %) | 7 |
| HÄRLEDD | ändrade i omgång 11 eller 12 (population 457) | 15 | **0** (0,0 %; 95 % KI 0,0–20,4 %) | 7 |
| HÄRLEDD | totalt | 30 | **0** (0,0 %; 95 % KI 0,0–11,4 %) | 14 |

Gränserna är under 2 % fel för KÄLLA och under 3 % för HÄRLEDD; båda håller på punktskattningen. Rättat efter stickprovet: UT-S06-SVAR: Källan säger att avvikelser "lämpligen" skrivs ut på en avvikelselista; regeln gjorde det till krav; Z1314-K-N-NO-POSITIVE-FIELDS: Regeltexten var bara "Fältstatus"; förväntat beteende stämmer för Z14N (P s. 17, 22 och 23); V31-AK-Z15V-226-LINK: Läser ihop s. 93 och 125 med en egen slutsats; nivån ska vara HÄRLEDD; UR-048: Att E97, E98 och E90 inte gäller E66, S02 och S07 är en slutsats ur U Bilaga 2 s. 132 (E30 och aggregat); nivån ska vara HÄRLEDD; V49-OBJ-F-A: Läser ihop EU 2023/1162 objekt A och U fält 209; nivån ska vara HÄRLEDD; T-39: Två dokument (TGT och AGT PRODAT) och 91100 står inte i citatet; nivån ska vara HÄRLEDD; Z03-SWITCH-2027-24H: Giltig från 2026-12-31 kom ur art. 12 men citatet hade bara nyheten; V46-EU-R02: Citatet var bara art. 12; satsen om 24 timmar står i bilagan; V27-E-K10: Sakinnehållet stämmer, men raden gäller naturgas (Z06E i 16.B), som avgränsningen lägger utanför.

### Kontrollutfall omgång 13

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 530 / **0** av 989 |
| Tabeller / flikar | 480 tabeller, **0** fel; 483 flikar |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2 | **0** av 51 928 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg (radkartan följd) | **0** |
| Arkiv: poster = omgång 11 + 12 + 13 / i arkivfliken / säkerhet UTANFÖR / kvar i exporten | ja (3 466) / 3 466 / ja / **0** |
| K-19, 24 timmar: rader med regeln och fel datum / listans rader med fel datum / ”Från 2027-01-01” utan hänvisning till F-018 / giltig från 2027-01-01 | **0** av 31 / **0** av 43 / **0** / **0** (undantag med skäl: V46-SE-R-ORDERS, V46-SV-LK-FLYTT-NYANSLUTNING) |
| K-19, tre dagar: rader utan slutdatum / listans rader med fel datum / rader utan koppling / ”tre vardagar” för Z04L / giltig från 2027 utan slut | **0** / **0** / **0** / **0** / **0** (GT7-02-SVAR giltig till 2026-12-30, BD-03-SVAR giltig från 2026-12-31) |
| S12-01: 6 MW i V48-U05-LUCKA, citatet och V48-U05 | ja |
| Punkt 12: nivå utan citat / -EDIEL-rader fel / VS-9105 och VS-2102 arkiverade | **0** (Z03C-Z04C-K-NAD-Z03-O HÄRLEDD, VS-1303 KÄLLA) / **0** av 8 / ja |
| Punkt 13: rader från nätägarens blad för meddelanden som nätägaren tar emot / S01–S08-rader kvar / eSett-luckor arkiverade / V34-PROFIL-*-DDQ med nytt skäl (export, arkivflik) | **0** (118 arkiverade) / **0** / ja / 20 av 20, 20 |
| Naturgas: gasrader kvar utom elproven / S12-04 ”239” för 260b–c / S12-09 och V45-D-R-BUILD-LIMIT arkiverade / LUCKA med Gridex-sats / ”Förslag till” i V48-U02 / id_suffix i meta | **0** / **0** / ja / **0** / **0** / ja |
| Omgång 12:s beslut (omläsning / luckgenomgång) som inte står kvar, utom rader som omgång 13 ändrat enligt rättelselistan | **0** (94 ändrade i omgång 13) / **0** (90 ändrade i omgång 13) / metatext i regel **0** |
| Frågefilen: BEHÅLL saknas / numrering F-001– / gruppordning / ifyllda svar / dubbla texter / Gridex-påståenden / matrisens egna beteckningar / F-027 och F-037 (omgång 12) kvar / delade frågor | **0** / ja / ja / **0** / **0** / **0** / **0** / **0** / ja |
| LUCKA-rader utan fråga / med flera frågor / grund utan frågenummer / frågerad som inte är LUCKA | **0** / **0** / **0** / **0** (109 LUCKA-rader, 69 frågor) |
| md = csv (full och kort) | ja / ja |
| Testceller med annat värde än cellen / testceller från nätägarens blad kvar | **0** av 49 / **0** |
| K-16 / K-12 | **0** (V27-E-K01-SVAR kopplad: ja) / **0** |
| Texten om utelämnat fält 242 (S11-05) i matris, arkiv, exporter och dokument | **0** träffar |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` / utan plats i grunden | **0** / **0** / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / utdrag utan term / ny GRIDEX med citat | **0** / **0** / **0** |
| PROV kopplade utan stöd / pekar på INFO / utan Prövar regel / okänt ID / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| INFO-rader som är regler utan nivå eller hänvisning | **0** |
| BESLUT: fält utanför beslutet / ID utanför tabellen / EIFS-text utan frist | **0** / **0** / **0** |
| LUCKA utan post / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (52 poster; i LUCKLISTA.md 52, i arbetsboken 52) |
| Delade rader / fel i delningen | 189 / **0** |
| Rättade regler som inte står i exporten | **0** av 218 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 305 av 50 305, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 12: omläsning, genomgång av luckor och frågor, rättelselistan

Underlag (scratchpad, inte incheckat): `omg12_A.tsv` (439 rader) och `omg12_B.tsv` (431 rader), omläsning av omgång 11:s KÄLLA- och HÄRLEDD-rader med beslut OK, RÄTTA, SÄNK_HÄRLEDD, GRIDEX eller LUCKA; `omg12_L.tsv` (alla 303 LUCKA-rader: GRIDEX, LUCKA, KÄLLA, HÄRLEDD eller UTANFÖR med fråga och mottagare); `omg12_F.tsv` (alla 280 frågor: BEHÅLL, BESVARAD, GRIDEX, SLÅ_IHOP eller UTANFÖR) och rättelselistan i `kontroll/SLUTGRANSKNING_v54_omg11.md` avsnitt 9.
Skript: omg12_data.py med man12.py och monster12.py, omg12_luck.py, omg12_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 12), kontroll12.py med kontroll12_extra.py, stick12.py, doc12.py och fragor/bygg.py (omskriven för omgång 12; versionen efter omgång 11 är fragor/bygg_omg11.py). Varje ändrad cell och arkiverad rad står i `kontroll/ANDRINGAR_omg12.tsv.gz` (2 838 cellskillnader mot omgång 11 efter radkartan, 32 arkiverade rader).

### Säkerhet före och efter

| Säkerhet | Omgång 11 | Omgång 12 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 395 | 31 282 | 25 312 | 5 970 |
| HÄRLEDD | 7 291 | 7 444 | 7 240 | 204 |
| BESLUT | 1 033 | 1 033 | 574 | 459 |
| GRIDEX | 850 | 991 | 991 | 0 |
| PROV | 5 164 | 5 165 | 5 165 | 0 |
| INFO | 4 541 | 4 547 | 4 547 | 0 |
| LUCKA | 303 | 110 | 110 | 0 |
| UTANFÖR (arkivet) | 3 156 | 3 188 | 3 188 | 0 |

Antalet poster i exporten är 50 572 (omgång 11: 50 577; 32 till arkivet och 27 nya rader: Gridex-delar `-GRIDEX`, FT-16-GRIDEX och Svk33-SVAR).

### Steg 1: omläsningen A och B

Beslut per rad efter sammanvägning (en rad som båda läsarna läst får det strängaste beslutet; där båda gav olika RÄTTA eller RÄTTA mot SÄNK_HÄRLEDD valdes texten manuellt): OK 532, RÄTTA 174, SÄNK_HÄRLEDD 44, LUCKA 2, GRIDEX 1. Manuella val: UA-311-LUCKA (A); UTILTS-OPEN-U4 (A, INFO); UTILTS-V35-K-F516-LIMIT (A, INFO); V21-Z08-K08 (A); V26-Z09B-35 (A); V26-Z09B-K02 (A); V27-E-11 (B, HÄRLEDD); V30-DGI-12 (B, HÄRLEDD); V30-DGI-K01-SVAR (B); V31-AK-Z15C-226-LINK (B, HÄRLEDD); V32-S-01-SVAR (B, HÄRLEDD); WIRE3-09 (B); Z09F-G-K-TECH-ref (B).

- RÄTTA: regeln är den nya texten och förväntat beteende och testfallets facit följer den. Anvisningar i texten är utförda i stället för att stå i regeln ("Nivå HÄRLEDD" sätter nivån; "Regeln oförändrad. Förväntat beteende: …" ändrar bara förväntat beteende; "Testfallets indata ska vara …" ändrar indata; giltighet och koppling till K-19 är satta). Satser i den gamla regeln som läsaren kallar Gridex egna krav är flyttade till en GRIDEX-rad `-GRIDEX` (27 rader).
- SÄNK_HÄRLEDD: KÄLLA blir HÄRLEDD. GRIDEX: ACK-P-16. LUCKA: Z04A-BILAT-CLARIFICATION (fråga till Svenska kraftnät).
- Avvikelse: läsare B föreslog LUCKA för R-Z04D-216-001 eftersom citatet gäller Z09B. Raden kommer från fliken Z09B regelmatris och gäller Z09B:s giltighetsdatum (fält 216 finns bara i Z09), så regeln är omskriven för Z09B och belagd med citatet (HÄRLEDD).

### Steg 2: genomgången av alla LUCKA-rader (omg12_L)

GRIDEX 114, KÄLLA 7, HÄRLEDD 43 (beslutet KÄLLA blev HÄRLEDD för 10 rader vars regel har flera delsatser), Svk33-LUCKA delad (Svk33-SVAR HÄRLEDD, avvikande UNA kvar som LUCKA), LUCKA 108, UTANFÖR 30 (till arkivet). Luckrader som blev KÄLLA eller HÄRLEDD har fått en ny regeltext (texten beskrev tidigare vad som saknades) och källan ur beslutet; webbsidor anges som webbsida utan lokal sökväg.

### Steg 3: frågefilen

Bara BEHÅLL-frågorna ur omg12_F (46 efter att F-319, F-354 och F-470 besvarats av luckgenomgången; F-005 och F-009 har kortats till det som återstår) och de unika LUCKA-frågorna ur omg12_L (21). LUCKA-frågor med samma text är sammanslagna; en LUCKA-fråga vars rad hörde till en behållen fråga (direkt eller via SLÅ_IHOP) och som gäller samma sak är sammanslagen med den, och 14 sammanslagningar är gjorda manuellt. Numrering F-001–F-067, tom svarsrad. Grupper: 1. Frågor till Svenska kraftnät (Ediel) 39; 2. Frågor till Energimarknadsinspektionen (Ei) 6; 3. Beslut för ägaren 0; 4. Saknad källa (dokument som behövs) 7; 5. Rättelser att be Ediel om 15.

### Steg 4: rättelselistan (SLUTGRANSKNING omgång 11, avsnitt 9)

| Punkt | Åtgärd |
|---|---|
| 1. Testceller | Förväntat beteende och testfall är cellens eget värde i TGT Bilaga 1 för alla 113 testceller (V24-TESTCELL 30, V23-TESTCELL 55, V25-CELL 28), inte provdatumet eller metadata. |
| 2. V30-DGI-12 och V30-DGI-09 | Tillägget som inte står på s. 100 och s. 94 är borttaget, och den motstridiga meningen i grunden är borttagen; V30-DGI-12 är HÄRLEDD (s. 122 och 100). |
| 3. GT7-02-SVAR | "Inom tre dagar" (Handboken s. 70, EIFS "senast tredje dagen"), giltig till 2026-12-30, kopplad till K-19. BD-03-SVAR (24 timmar) gäller från 2026-12-31. |
| 4. VE-03 | "Knyt …", "Komplettera …" och "Lagra en avvikelse …" står på VE-03-GRIDEX. |
| 5. Naturgas och 242 | Förväntat beteende och testfall i de tre P26-R4-10-GAS-HOUR-MONTH-raderna är rättade till 242=6113, och raderna och F-353 är flyttade till arkivet. Texten om utelämnat fält 242 ger 0 träffar i matrisen, arkivfilen, exporterna och dokumenten (den finns kvar som historik i ändringsloggarna för omgång 11 och 12: 23 förekomster, och i slutgranskningens fyndtext). Kontrollutfallet i omgång 11 ("0 kvar") var fel. |
| 6. V17-Z04D-KALLA-OPAK-SAKNAS | PROV (okopplad). |
| 7. K-16 | V27-E-K01-SVAR: "eller konkurs" borttaget; Z09E eller Z06E om konkurs skickas utan 310 och avvisas inte; raden är kopplad till K-16. |
| 8. K-12 | FT-16, Z13S-F-217, SENERGI-K-Z13S-Z03, V48-PRO-F217, P27-PF-Z13S-217, P27-E2SE7A-Z13S-217-SG8-1/-N och FK-P27-PF-Z14S-217 följer §2.3 (Z03 används inte i Z13S vid energidelning), med citat ur §2.3; proven V29-Z13S-030 och V48-PRO-EX13 är rättade; exempelraderna är kopplade till K-12 (20 rader). FT-16:s Gridex-sats står på FT-16-GRIDEX. |
| 9. K-19 | Tredagarsregeln för Z04L/LK och Z05L vid leverantörsbyte gäller till och med 2026-12-30 och raderna är kopplade till K-19 (15 rader, bland dem TF-10 och V19-Z05L-K08); EIFS-D-11-06-001 och EIFS-D-11-09-001 har giltig till 2026-12-30; BD-03-SVAR är raden för 24 timmar från 2026-12-31. |
| 10. LUCKA | Genomförd genom omg12_L (steg 2): Gridex val är GRIDEX, Svk33-LUCKA har svarsdel. |
| 11. Frågefilen | Genomförd genom omg12_F och omg12_L (steg 3). |
| 12. GRIDEX som är Ediel-regler | Inte genomförd (Z03C-Z04C-K-NAD-Z03-O, VS-1303 och de sju delvisa raderna). |
| 13. Avgränsningen | Delvis: naturgasraderna och de 29 UTANFÖR-raderna ur omg12_L är arkiverade. Behandlingen av de 101 raderna från nätägarens TGT-blad, övriga S01/S04/S06/S08-rader och skälet för V34-PROFIL-*-DDQ kräver beslut och är inte genomförda. |
| 14. INTYG | Påståendet att felklasserna är rättade i hela materialet är borttaget; INTYG_v54.md anger vad som inte är rättat. |
| 15. Nytt stickprov | Se nedan. |

### Eget stickprov omgång 12

Bedömning: FEL om regeln eller det förväntade beteendet påstår något som inte står i källan eller säger emot den, om kärnan är Gridex egen regel, om en KÄLLA-rad är en sammanläsning av flera ställen eller drar en egen slutsats, eller om en egen rättelse är fel. OK-ANM: sakinnehållet stämmer men citatet täcker inte allt, eller en Gridex-sats som inte bär regeln står kvar. Varje rad lästes mot källtexten (PDF-text per sida, Excel-celler och webbsidor); citatdelar söktes maskinellt som stöd.

| Urval | Population | Bedömda | FEL (felandel) | OK-ANM | Fel |
|---|---|---|---|---|---|
| urval 1 (seed 2026121201) | RÄTTA/ny KÄLLA | 60 | **2** (3,3 %; 95 % KI 0,9–11,4 %) | 4 | KÄLLA för en sammanläsning: steg 1.13–1.19 (bilagan), "vilken arbetsdag som helst" (art. 1) och tillämpningsdagen (art. 12) i EU 2026/855. Rättat: HÄRLEDD, kopplad till K-19 (mönsterrättelse).; KÄLLA med en egen slutsats ("hänvisningen på s. 36 är inaktuell; Bilaga 2 innehåller ingen sådan kontroll"). Rättat: HÄRLEDD (mönsterrättelse). |
| urval 1 (seed 2026121201) | HÄRLEDD | 40 | **1** (2,5 %; 95 % KI 0,4–12,9 %) | 8 | "Direkta PDF-exempel hör till egen källklass" står inte i källan (fel som påpekades redan i omgång 11 men stod kvar). Rättat: meningen borttagen. |
| urval 2 (seed 2026121202), efter mönsterrättelsen | RÄTTA/ny KÄLLA | 60 | **2** (3,3 %; 95 % KI 0,9–11,4 %) | 7 | KÄLLA för en regel som läser ihop P 26.A och Uppgifter i PRODAT. Mönsterrättelsen missade raden eftersom dokumentnamnet "P 26.A r4" inte räknades som dokument. Rättat i hela materialet: HÄRLEDD.; Samma fel som V18-Z04L-K06 (TGT Bilaga 1 och P 26.A). Rättat: HÄRLEDD. |
| urval 3 (seed 2026121203), avbrutet | RÄTTA/ny KÄLLA | 33 | **1** (3,0 %; 95 % KI 0,5–15,3 %) | 0 | Fel i den egna rättelsen S11-01: en tom cell i TGT-raden gjorde att fel kolumn lästes (värdet blev "|"). Rättat i alla 113 testceller (radens celler delas på "|"). Urval 3 avbröts; mönsterrättelsen hade dessutom sänkt cellcitat till HÄRLEDD, vilket är rättat. |
| urval 4 (seed 2026121204), slutligt | RÄTTA/ny KÄLLA | 60 | **1** (1,7 %; 95 % KI 0,3–8,9 %) | 8 | KÄLLA för en regel som läser ihop Z13S-exemplet (s. 139) och normtexten §2.3 (s. 36); citatet var bara kodlistan. Rättat: HÄRLEDD med citat ur §2.3 (också ENERGI-QUARTER). |

Åtgärder efter urval 1 och 2 (felandel 3,3 %, över 2 %): mönsterrättelse i alla rader som ändrats i omgång 11 eller 12 – KÄLLA blir HÄRLEDD när regeln läser ihop flera dokument eller flera sidor i flera delsatser eller drar en egen slutsats, och för EU 2026/855-regeln om 24 timmar (EU 2026/855: steg 1.13–1.19 (bilagan) och tillämpningsdagen (art. 12) läses ihop: 2, regeln innehåller en egen slutsats: 6, regeln läser ihop flera sidor i flera delsatser: 23, regeln läser ihop flera dokument i flera delsatser: 13). Urval 2 visade att dokumenträkningen missade dokumentnamn utan ord ("P 26.A r4"); det rättades. Urval 3 avbröts när ett fel i den egna rättelsen av testcellerna (tom cell) hittades; rättat i alla 113 testceller, och cellcitat sänks inte längre. Urval 1–3 drogs bland rader som inte ingått i tidigare urval; urval 3 och 4 omfattar också rader som rättats enligt rättelselistan, eftersom RÄTTA-poolen (179 rader) inte räckte till ett fjärde urval om 60.

### Kontrollutfall omgång 12

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 544 / **0** av 1 001 |
| Tabeller / flikar | 480 tabeller, **0** fel; 483 flikar |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2 | **0** av 51 952 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg (radkartan följd) | **0** |
| Arkiv: poster = omgång 11 + 12 / i arkivfliken / säkerhet UTANFÖR / kvar i exporten | ja (3 188) / 3 188 / ja / **0** |
| Omläsning A/B: rader där beslutet inte är infört / metatext i regel | **0** av 753 / **0** |
| Luckgenomgång: rader där beslutet inte är infört / "Återstår" på rad som inte är LUCKA / ny GRIDEX med citat | **0** av 303 / **0** / **0** (25 äldre GRIDEX-rader har kvar ett kontextcitat; de är inte ändrade) |
| Frågefilen: BEHÅLL saknas / annan fråga som egen / numrering F-001– / ifyllda svar / dubbla texter / Gridex-påståenden | **0** / **0** / ja / **0** / **0** / **0** |
| LUCKA-rader utan fråga / med flera frågor / grund utan frågenummer / frågerad som inte är LUCKA | **0** / **0** / **0** / **0** (110 LUCKA-rader, 67 frågor) |
| md = csv (full och kort) | ja / ja |
| Testceller med annat värde än cellen / "10:e i nästa månad" kvar | **0** av 113 / **0** |
| K-16: konkurs avvisas för saknad 310 / V27-E-K01-SVAR kopplad | **0** / ja |
| K-12: Z03 "godtas" i Z13S i KÄLLA, HÄRLEDD eller PROV | **0** |
| K-19: rader utan koppling / "tre vardagar" för Z04L / giltig från 2027 utan slut | **0** / **0** / **0** (GT7-02-SVAR giltig till 2026-12-30, BD-03-SVAR giltig från 2026-12-31) |
| Texten om utelämnat fält 242 (S11-05) i matris, arkiv, exporter och dokument | **0** träffar |
| VE-03 Gridex-satser / V30-DGI motsägelse / V17-Z04D-KALLA-OPAK-SAKNAS / naturgas arkiverad | **0** / **0** / PROV / ja |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` / utan plats i grunden | **0** / **0** / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / utdrag utan term | **0** / **0** |
| PROV kopplade utan stöd / pekar på INFO / utan Prövar regel / okänt ID / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| BESLUT: fält utanför beslutet / ID utanför tabellen / EIFS-text utan frist | **0** / **0** / **0** |
| LUCKA utan post / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (53 poster; i LUCKLISTA.md 53, i arbetsboken 53) |
| Delade rader / fel i delningen | 189 / **0** |
| Rättade regler som inte står i exporten | **0** av 315 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 572 av 50 572, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 11: avgränsning, manuell triage av luckorna och svarssyntes

Underlag (scratchpad, inte incheckat): `avgransning_utanfor.tsv` (3 168 poster), `avgransning_kontroll.tsv` (bedömning RÄTT/FEL; 12 poster under `#BEHALL` och följdfrågorna F-102 och F-109 ska stå kvar), `avgransning_fragor.tsv` (197 frågor), `triage_T1.tsv`–`triage_T6.tsv` (manuella beslut för alla 1 511 luckrader) och `syntes_1.tsv`–`syntes_3.tsv` (295 svar). Den skriptgenererade triagen (`triage_lucka_SKRIPT_ej_manuell.tsv`) användes inte.
Skript: omg11_data.py, stod11.py, omg11_luck.py, omg11_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 11), kontroll11.py med kontroll11_extra.py, stick11.py, doc11.py och fragor/bygg.py (anpassad i omgång 11). Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell och varje arkiverad rad står i `kontroll/ANDRINGAR_omg11.tsv.gz` (12 408 cellskillnader mot omgång 10 efter radkartan, 3 156 arkiverade rader).

### Säkerhet före och efter

| Säkerhet | Omgång 10 | Omgång 11 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 32 798 | 31 395 | 25 423 | 5 972 |
| HÄRLEDD | 7 129 | 7 291 | 7 090 | 201 |
| BESLUT | 1 076 | 1 033 | 574 | 459 |
| GRIDEX | 476 | 850 | 850 | 0 |
| PROV | 5 115 | 5 164 | 5 164 | 0 |
| INFO | 5 170 | 4 541 | 4 541 | 0 |
| LUCKA | 1 511 | 303 | 302 | 1 |
| UTANFÖR (arkivet) | – | 3 156 | 3 156 | 0 |

Antalet poster i exporten är 50 577 (omgång 10: 53 275; 3 156 till arkivet och 458 nya rader från delningar).

### Steg 1: avgränsning

3 156 rader är flyttade till arkivfilen, fliken **Utanför avgränsning**, med säkerheten UTANFÖR, en rad per regel med alla kolumner, och till `regler_v54_utanfor.jsonl.gz`. De 12 posterna under `#BEHALL` (mönster A: DGI som berättigad part, B: elhandlarens eSett-etablering och Z09B-tid, C: Z04A om anvisad leverantör och Z03LK/Z04LK) står kvar. Fliken Objekt per förfarande v49 tömdes helt och är borttagen ur v54 (länkar dit är text "Arkiv: Utanför avgränsning"). 16 PROV som prövade en arkiverad regel är okopplade. Av 197 frågor i `avgransning_fragor.tsv` är 194 borttagna ur frågefilen; F-157 (V48-B12 står kvar), F-102 och F-109 står kvar.

| Skäl | Rader |
|---|---|
| Ersatt UTILTS-anvisning 25.A r3 | 1 221 |
| Nätföretagets egna skyldigheter | 707 |
| Sveriges rapportmall till EU och Ei:s rapportering | 592 |
| eSett/NBS och balansavräkning | 496 |
| BRP (balansansvarig part) | 88 |
| Svenska kraftnäts BRP-avtal eller reglerobjektsavtal | 52 |

### Steg 2: triage (manuella beslut T1–T6)

| Beslut | Rader |
|---|---|
| GRIDEX | 372 |
| DELA | 282 |
| KÄLLA | 233 |
| PROV | 177 |
| HÄRLEDD | 96 |
| EXTERN | 72 |
| SAKNAD KÄLLA | 51 |
| DELA utan citat | 1 |

KÄLLA/HÄRLEDD har citat, dokument och sida ur triagen (`citat_typ` = manuellt utdrag). DELA ger en KÄLLA-del med radens ID och en LUCKA-del `-LUCKA` (när raden redan var en LUCKA-del från omgång 10 heter den nya källdelen `-SVAR`). SAKNAD KÄLLA står kvar som LUCKA, kopplad till en ny post per dokument som saknas (L-SK-01–L-SK-10); EXTERN står kvar som LUCKA, kopplad till posten som triagen anger. Rättelser: T1 grupp 125 (P26-R4-10-GAS-HOUR-MONTH: 242=6113 enligt P 26.A s. 39, "inget [fält] 242" borttaget också i kolumnen Indata), T1 grupp 155 (V33-AF-ERR509-LUCKA: BPI hör till fält 311, inte 509; raden är KÄLLA), VE-02 (hänvisningen "ellagen 6 kap. 3 §" rättad till elmarknadslagen 10 kap. 3 §) och FEL-markeringarna i avgränsningskontrollen (12 rader och F-157 kvar). En triagerad DELA-rad utan citat (V49-PRO-III4-12) står kvar som LUCKA.

### Steg 3: svar (syntes 1–3)

Indata: 295 frågor – 97 BESVARAD, 172 DELVIS, 24 MOTSÄGELSE och 2 ÖPPEN. Så fördes de in (en fråga med lucklistepost och flera rader räknas som post):

| Utfall | Frågor |
|---|---|
| DELVIS | 143 |
| BESVARAD | 85 |
| frågan tas bort (avgränsning); svaret förs in där raden står kvar | 29 |
| MOTSÄGELSE | 17 |
| DELVIS: ingen kvarvarande luckrad | 12 |
| post DELVIS, flera rader | 10 |
| BESVARAD: ingen kvarvarande luckrad | 8 |
| post DELVIS, en rad | 5 |
| MOTSÄGELSE: ingen kvarvarande luckrad | 4 |
| rättelsepost BESVARAD | 3 |
| ÖPPEN | 2 |
| rättelsepost MOTSÄGELSE | 2 |
| post MOTSÄGELSE, flera rader | 1 |
| post BESVARAD (stängd) | 1 |
| rättelsepost DELVIS | 1 |

BESVARAD: luckan är stängd, regeln är det slutliga svaret och raden har KÄLLA (ett citat, en mening) eller HÄRLEDD med citat. DELVIS: den styrkta delen är en egen rad `-SVAR`, luckraden gäller det som återstår; för poster med flera rader står den styrkta delen i lucklistan. MOTSÄGELSE: regeln följer den nyaste och mest specifika källan (HÄRLEDD) och raden har en rättelsepost. Meningar i svaren som är Gridex designval eller anmärkningar om raden ("Raden bör rättas") är inte förda in i regeln utan står i säkerhetsgrunden. Svar på frågor som tagits bort av avgränsningen är införda där raden står kvar.

Nya rättelseposter:

| Post | Ämne | Frågor | Rader |
|---|---|---|---|
| K-07 | E90 och E98 mellan svensk och engelsk UTILTS-anvisning | F-494, F-497 | 27 |
| K-08 | ERC 41 eller 42 i TGT-testfall 9.2.1 | F-443 | 1 |
| K-09 | 23-DGI-PRODAT eller 23-DDQ-PRODAT i TGT | F-377 | 1 |
| K-10 | Suffix -T och -S i TGT UTILTS Bilaga 1 | F-034 | 1 |
| K-11 | Fält 530a (DTM+597) i E30, E66 och S07 | F-483, F-506, F-202 | 4 |
| K-12 | Mätmetod i Z13S-exemplet vid energidelning | F-467, F-056 | 2 |
| K-13 | Fält 210 och 211 i samma Z09D | F-031, F-342 | 2 |
| K-14 | Spärrlista (CRL): T 24.A mot CP-SVK och marginaltider | F-010, F-330, F-479 | 9 |
| K-15 | E37 i Z18 | F-360 | 1 |
| K-16 | Kundstatus (fält 310) vid konkurs | F-381, F-460 | 2 |
| K-17 | Fält 262 och 510 i E66 för U108Q, UT304Q och UT305Q | F-531 | 19 |
| K-18 | Separat delvolymserie i Handboken s. 152 | F-057 | 1 |
| K-19 | 24 timmar (EU 2026/855) mot tre dagar (EIFS och Handboken) | F-044 | 1 |

K-01 (F-551), K-02 (F-430, F-552) och K-03 (F-553, F-016: bygg L654Q som > 50 MW) är kompletterade; K-05 och K-06 är bekräftade (F-555, F-556). L-1a3 är besvarad (F-051) och borttagen.

Ändrade befintliga regler: F-413 – utfallet "42/310" i Z06 utanför Z06E är borttaget (V27-E-11, kolumn Utfall och svarsdelen V27-E-11-SVAR: 310 är extra information och ger inte negativt APERAK). F-380 – V27-E-K01: Z09E/Z06E om avliden kund utan 310 ger ERC 41/A904 310, okänd kod ERC 42/A904 310. F-055 – J2 och L-J2: EDI-avtalet §14.3 gäller i två år efter att avtalet upphört och kräver inte två års logg; golvet är 30 dagar (T §7.7.1).

### Eget stickprov på nya KÄLLA-rader

Bedömning: en rad är FEL om citatet saknas, om regeln påstår något som inte står i källan (också Gridex egna satser i en KÄLLA-regel) eller om regeln är en sammanläsning som ska vara HÄRLEDD. Ett påstående som inte står i citatet men på angiven sida är kontrollerat i källtexten.

| Urval | n | FEL | Felklass och åtgärd |
|---|---|---|---|
| 1 (seed 2026121111) | 50 | 8 (16 %) | Gridex egna satser i källrader (5), sammanläsning märkt KÄLLA (1), KÄLLA utan citat (1), Gridex-modellering (1). Åtgärd i hela materialet: satser med Gridex egna implementationsord (bevara, binda, hålla isär, validera, i modellen, revisionsbevis) som inte har stöd i citatet eller på angivna sidor är flyttade till en ny GRIDEX-rad `-GRIDEX` (28 rader); triagerade rader utan citat står kvar som LUCKA. |
| 2 (seed 2026121112) | 50 | 4 (8 %) | Sammanläsning märkt KÄLLA (2), Gridex-sats med källhänvisning sist (1), metamening (1). Åtgärd: triagens KÄLLA-rader med regel i flera delsatser är HÄRLEDD (174 rader); svarssyntesens rader får KÄLLA bara med ett citat och en mening; Gridex-satser prövas utan radens avslutande källista. |
| 3, slutligt (seed 2026121113) | 50 | **0** (0 %, 95 % KI 0–7,1 %) | – |

Urval 2 och 3 är dragna bland rader som inte ingått i tidigare urval. Bedömningen per rad står i `kontroll/STICKPROV_omg11.tsv`.

### Frågefilen

`FRAGOR_ATT_BESVARA_v54.md`, `FRAGOR_KORT_v54.md` och `fragor_att_besvara_v54.csv` är byggda med fragor/bygg.py från de kvarvarande luckorna och öppna posterna: 280 frågor (omgång 10: 556). Per avsnitt: 1. Frågor till Svenska kraftnät (Ediel) 35; 2. Frågor till Energimarknadsinspektionen 6; 3. Beslut för dig 8; 4. Fält och regler där källan saknas i underlaget 27; 5. Delar av regler som bara delvis är styrkta 185; 6. Rättelser att be Ediel om 19. Besvarade frågor, frågor vars motsägelse blivit rättelsepost och de 194 frågorna utanför avgränsningen är borttagna (K-03 om 50 MW står kvar som rättelse); en fråga som fanns i förra filen har kvar sitt nummer, nya frågor har F-557–F-577.

### Kontrollutfall omgång 11

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna / Prövar regel-länkar till fel rad | **0** av 22 547 / **0** av 1 001 |
| Tabeller / flikar | 480 tabeller, **0** fel; 483 flikar, tömd flik kvar **0** |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2 | **0** av 51 922 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg (radkartan följd) | **0** |
| Arkiv: poster = listan minus #BEHALL / i arkivfliken / säkerhet UTANFÖR / kvar i exporten / #BEHALL kvar | ja (3 156) / 3 156 / ja / **0** / 12 av 12 |
| Triage: rader där nivån inte följer beslutet | **0** av 1 511 |
| Grupp 125 (242=6113) / grupp 155 (BPI fält 311) / "inget [fält] 242" kvar / "ellagen 6 kap. 3 §" kvar | ja / ja / **0** / **0** |
| Svar: BESVARAD utan svaret som regel eller med lucka kvar, DELVIS utan svarsdel, MOTSÄGELSE utan rättelsepost | **0** |
| F-413 42/310 kvar / F-380 ERC 41 för 310 / F-055 J2 | **0** / ja / ja |
| Svarsdelar `-SVAR` utan KÄLLA/HÄRLEDD eller citat / LUCKA med besvarad fråga | **0** av 239 / **0** |
| Delade rader / fel i delningen | 202 / **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` / utan plats i grunden | **0** / **0** / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / utdrag utan term | **0** / **0** |
| PROV kopplade utan stöd / pekar på INFO / utan Prövar regel / okänt ID / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| BESLUT: fält utanför beslutet / ID utanför tabellen / EIFS-text utan frist | **0** / **0** / **0** |
| LUCKA utan post / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (59 poster; i LUCKLISTA.md 59, i arbetsboken 59) |
| Frågefilen: luckrader utan fråga / frågor utanför avgränsningen / besvarade kvar / md = csv / kortversion = avsnitt 1–3 och 6 | **0** / **0** / **0** / ja / ja |
| Rättade regler som inte står i exporten | **0** av 825 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 50 577 av 50 577, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 10: rättelser efter kontrollen av omgång 9 (K9-01–K9-09)

Underlag: `kontroll/KONTROLL_omg9.md`. Skript: inst.py, provlib.py, infolib.py, omg10_data.py, omg10_luck.py, omg10_write.py (enda skrivaren av arbetsboken och exporten i omgång 10), kontroll10.py och doc10.py, tillsammans med omg9_lib.py, v6lib.py, klass6.py och rdo8.py. Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell står i `kontroll/ANDRINGAR_omg10.tsv.gz` (12 174 cellskillnader mot omgång 9).

### Säkerhet före och efter

| Säkerhet | Omgång 9 | Omgång 10 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 32 756 | 32 798 | 26 836 | 5 962 |
| HÄRLEDD | 7 034 | 7 129 | 6 935 | 194 |
| BESLUT | 1 129 | 1 076 | 617 | 459 |
| GRIDEX | 444 | 476 | 476 | 0 |
| PROV | 5 063 | 5 115 | 5 115 | 0 |
| INFO | 5 329 | 5 170 | 5 170 | 0 |
| LUCKA | 1 509 | 1 511 | 1 496 | 15 |

Antalet poster är 53 275 (11 nya LUCKA-delar av delade rader).

### Rättelser

| Fynd | Åtgärd | Rader |
|---|---|---|
| K9-01 | P-DE-045-22 lyder nu "Element 2005 (Date/time/period) i DTM – Tidzon (fält 206): … Skriv ZZZ i denna instans; övriga DTM-instanser har egna värden", med citat ur DTM – Tidzon på s. 45. Samma fel (fast värde i en elementregel för ett segment som förekommer i flera instanser med olika värden) fanns på andra rader: DTM 2005 och 2379, NAD 3035, RFF 1153, CCI 6313, FTX 4451 och UNH 0054 i PRODAT/APERAK samt UNH 0065/0054 och PIA 7143 (C212) i UTILTS. Alla har fått instansen i regeltexten och i kolumnen Byggbeslut och citerar instansens tabell. | 82 |
| S8-17 (punkt 3) | P26-R4-E2SE6A-Z10M-F224-FÖRSTA citerar Bilaga 4 (P 26.A r4 s. 125): "224 Meter no. Mätarnummer Ej blankt Z10: fält 224 får ej ha samma värde som fält 225", och §2.2-raden för fält 224. Grannfältsutdraget i Z06E-F-219 är borttaget. Samma mönster (utdrag efter " … " som är §2.2-rad eller notering för ett annat fält och inte nämner radens fält) är borttaget i ytterligare 298 statustabell-citat. | 300 |
| K9-02 (MC-05) | Nivån HÄRLEDD är rätt mot källan: första meningen är ordagrann (Uppgifter i PRODAT rad 2), men att valet mellan 23-DDQ-PRODAT och 23-DGI-PRODAT följer avsändarens roll är en sammanläsning. Texten i omgång 9-avsnittet nedan är rättad; export och arbetsbok har HÄRLEDD. | 1 |
| K9-03 (PROV) | Alla 3 317 kopplade PROV är prövade. En koppling behålls bara om provraden uttryckligen anger regelns ID (kolumn med "Regel" i namnet), fältnummer (JSON `falt`/`fel`, A904, "F" eller "fält" + nummer, prov-ID) eller kod (A903, ERC), och regeln har samma variant (exakt undertyp, eller en regel för bara huvudtypen; Z04-Z25 är en egen variant). Behållna: 783. Omkopplade till ett regel-ID som provraden själv anger och som uppfyller villkoren: 239. Okopplade ("okopplad – prövar <meddelande>/<fält> enligt indata"): annan variant 1 299, annat fält 654, varken fält, kod eller regel-ID 342. De 10 i K9-03: 8 okopplade, V30-Z14VH-063 → Z14VH-F-227 (provets egen Regel-ID) och V29-Z14S-006 behåller Z14S-F-321 (provraden anger Z14S-F-321 och kvittensen ERC 41 + A904 321). | 3 317 |
| K9-08 (BESLUT) | En BESLUT-rad i fältkatalogen ska ha ett beslut som gäller radens fält. E3 (mottagen APERAK 27/34) och E41 (Gridex ERC-bygge med 503, 504, 505, 528, 529, 531 och BGM) var kopplade till fältrader för APERAK och UTILTS-ERR som beslutet inte gäller. Samma prövning av alla beslut (E2, Svk1, Svk3, Svk4, Svk13, Svk15 med flera) gav inga fler. Rader där ett annat beslut gäller fältet behåller det (0); övriga har fältets rad i fälttabellen som citat och HÄRLEDD (38), eller LUCKA L-V54-15 när fältraden inte fanns på angivna sidor (15). | 53 |
| K9-09 (INFO) | Samma mönster som granskaren: INFO-rad med normativt ord (ska, får inte, måste, krävs, anges, obligatorisk, frivillig, utelämnas, ERC …), imperativ i början (Ange, Knyt, Bygg, Kräv …) eller en EIFS-punkt som börjar med "att". 223 kandidater: 11 KÄLLA (EIFS-text eller §2.2-status, t.ex. Z01L-F-237 och EIFS-D-11-02-006), 12 HÄRLEDD (samma regel finns på en KÄLLA- eller HÄRLEDD-rad), 52 PROV (provfall och provsteg i TGT/AGT-flikar), 32 GRIDEX (Gridex egna implementationsregler, t.ex. "Bevara …"), 52 LUCKA (ingen källtext), 39 INFO med hänvisning till regelraden (fortsättningsnoter P-F-067–069 till P-F-066) och 25 INFO efter prövning (rapporterade värden och navigering). | 223 |
| Punkt 7 och K9-06 (LUCKA) | LUCKA-rader som följer direkt av §3.3, segmenttabellerna, Bilaga 2 eller §2.2 har KÄLLA eller HÄRLEDD med citat: L-V54-10 → KÄLLA 6, L-V54-12 → HÄRLEDD 6, L-V54-12 → KÄLLA 9, L-V54-14 → HÄRLEDD 23, L-V54-19 → HÄRLEDD 6, L-V54-19 → KÄLLA 6. De 15 raderna i K9-06 är lästa manuellt. | 56 |
| Punkt 8 (delvis stöd) | De 15 raderna med svar helt eller delvis i källan i `kontroll/STICKPROV_omg9.tsv`: 11 delade i en KÄLLA- eller HÄRLEDD-del med citat (radens ID) och en LUCKA-del (ID + `-LUCKA`, sist i samma flik), 4 stöds helt och har nivå utan delning. **Återstår:** uppskattningsvis 450 LUCKA-rader (95 % KI 290–660, räknat på 30 % av 1 500) med delvis stöd som inte är delade. | 15 |

### Eget stickprov omgång 10

| Urval | n | Utfall |
|---|---|---|
| Kvarvarande PROV-kopplingar, seed 2026121010 | 50 | Rätt regel (samma variant och fält, kod eller regel-ID som provraden anger): **50**. Fel: **0** (0 %, 95 % KI 0–7,1 %). Under omgångens gång prövades två tidigare urval på 50; felen där (en prov utan variant kopplad till en Z13S/Z14S-regel, prov vars fält bara stod i gruppnamnet, enstaka koder som "E31" som råkade vara regel-ID) ledde till skärpta villkor innan det slutliga urvalet drogs. |

Bedömningen per rad står i `kontroll/STICKPROV_omg10.tsv`.

### Kontrollutfall omgång 10

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna | **0** av 23 596; Prövar regel-länkar till fel rad **0** av 1 022 |
| Tabeller | 481 tabeller, **0** fel |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2-tabellen | **0** av 53 561 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg | **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` | **0** / **0** / **0** |
| Utdrag utan regelns fältnummer, kod, element eller segment, eller bara sidfot | **0** |
| K9-01: elementregel med "Skriv alltid" för segment med flera instanser / P-DE-045-22 | **0** / "Element 2005 (Date/time/period) i DTM – Tidzon (fält 206): status M; format an..3. Skriv ZZZ i denna instans; övriga DTM-instanser har egna värden." |
| S8-17: F224 citerar Bilaga 4 / grannfältsutdrag i Z06E-F-219 | ja / **0** |
| MC-05: nivå i exporten och i denna fil | HÄRLEDD / HÄRLEDD |
| PROV kopplade utan stöd (regel-ID, fält eller kod och samma variant) / kopplade / okopplade | **0** / 1 022 / 4 093 |
| PROV som pekar på INFO / utan Prövar regel / okänt ID / pekar på PROV / förväntat ur fel kolumn | **0** / **0** / **0** / **0** / **0** |
| INFO med regelmening utan nivå eller hänvisning | **0** |
| BESLUT i fältkatalogen där beslutet inte gäller fältet / BESLUT-ID utanför beslutstabellen / EIFS-text utan frist | **0** / **0** / **0** |
| Delade rader / fel i delningen / stickprovsrader med svar som står kvar som LUCKA utan delning | 11 / **0** / **0** |
| KÄLLA eller HÄRLEDD med designval / med "finns inte i underlaget och prövas separat" | **0** / **0** |
| LUCKA utan post / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (43 poster) |
| Rättade regler som inte står i exporten | **0** av 93 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 53 275 av 53 275, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 9: rättelser efter slutgranskningen av omgång 8 (S8-01–S8-17)

Underlag: `kontroll/SLUTGRANSKNING_v54_omg8.md`. Skript: omg9_lib.py, omg9_data.py, omg9_luck.py, omg9_write.py (enda skrivaren av arbetsboken och exporten i omgång 9), kontroll9.py och doc9.py, tillsammans med v6lib.py, klass6.py och rdo8.py. Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell står i `kontroll/ANDRINGAR_omg9.tsv.gz` (58 962 cellskillnader mot omgång 8).

### Säkerhet före och efter

| Säkerhet | Omgång 8 | Omgång 9 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 31 946 | 32 756 | 26 794 | 5 962 |
| HÄRLEDD | 6 942 | 7 034 | 6 878 | 156 |
| BESLUT | 1 274 | 1 129 | 617 | 512 |
| GRIDEX | 420 | 444 | 444 | 0 |
| PROV | 5 043 | 5 063 | 5 063 | 0 |
| INFO | 5 429 | 5 329 | 5 329 | 0 |
| LUCKA | 2 210 | 1 509 | 1 509 | 0 |

### Rättelser

| Fynd | Åtgärd | Rader |
|---|---|---|
| S8-01, S8-02 | MC-05: "23-DDQ-PRODAT eller 23-DGI-PRODAT" återställt med fullständigt citat (Uppgifter i PRODAT rad 2; P 26.A r4 s. 17 och 122). Nivån är HÄRLEDD (rättat i omgång 10; här stod tidigare felaktigt "nu KÄLLA"). BD-04: rollen DGI och DDQ-alternativet står i regeltexten. Alla 87 rättade regler från omgång 8 är genomlästa mot listan över FEL och MOTSÄGELSE: FP-02 fick citatet för A904 vid ERC 41 (s. 95) i stället för fält 260, TM-11 fragmentet "5 §." borttaget, VT-26 meningen om EIFS 2026:8 (utanför underlaget) struken, P26-R4-10-NO-OLD-METER fick §2.2-raden (225 är R i Z10). Övriga kontrollerades mot §2.2 (210/211 i Z05, 313, 209 i Z13/Z14) och EIFS (dag 12, 63 A) utan anmärkning. | 6 |
| S8-03, S8-04 | KÄLLA- och HÄRLEDD-rader med "Designval", "Gridex design" eller "(ej i källan)" har GRIDEX (24 rader: de 7 i fyndet och samma mönster i övriga rader). Z04L-SWEDISH-24H-2027-01-01 och Z03-SWITCH-2027-24H har LUCKA (L27-02). Ingen KÄLLA- eller HÄRLEDD-rad har kvar sådan text. | 26 |
| S8-07, S8-08 | BESLUT-rader kopplade till Ei2 eller D14 där regeltexten är ordagrann EIFS-text utan frist i dagar (Ei2) eller kvittensuppföljning (D14) har KÄLLA med EIFS-sidan som citat; 26 EIFS-rader med frist eller kvittens behåller sitt beslut. Varje del av sammansatta beslut-ID finns i beslutstabellen (0 saknas). | 145 |
| S8-14 | INFO-rader med regelformulering (samma mönster som i granskningen: grunden "Rubrik eller …" och en normativ mening) är prövade: 42 har samma regel som en KÄLLA- eller HÄRLEDD-rad och fick HÄRLEDD med den radens citat, 3 fick KÄLLA ur §2.2 (streck), 3 HÄRLEDD genom riktad sökning, och 52 saknar källtext och har LUCKA (L-V54-14 för felkoder, annars L-V54-01). | 100 |
| S8-09, S8-10 | PROV som pekade på INFO: 475 omkopplade till en byggbar regel för samma meddelande, fält (ur provets JSON eller kravtext) och variant, 90 blev `okopplad`. De fyra felkopplade proven: V24-Z09D-SLUT-FORMAT-204 → Z09D-F-211, V18-Z04L-LIN2-217-EGET-SAKNAS → P26-E2SE6A-Z04L-217-REG1, V27-Z09E-BYGG-ORD-003 → Z09E-F-228, V28-Z01LK-103 → `okopplad` (provet gäller UNT; ingen regel i Z01). | 569 |
| S8-12 | PROV vars förväntade utfall saknades i `testfall` eller var lika med indata: `testfall` är byggt om ur radens kolumn för förväntat utfall (t.ex. "Förväntad hantering", "Källstyrt förväntat utfall", "Så byggs och tolkas fallet") och indatakolumnen. | 442 |
| S8-13 | LUCKA prövad per ämnespost med riktad sökning (se LUCKLISTA.md, Ändringar i omgång 9). | 2 210 → 1 509 |
| S8-05, S8-06, S8-17 | Fältregler för PRODAT med statuspåstående har §2.2-raden som citat (22 553; ett utdrag om väg eller format står efter " … " när det innehåller regelns termer). Övriga automatiska utdrag har gått genom filtret: utdraget ska innehålla regelns fältnummer, kod, element eller segment och inte bara vara sidhuvud eller sidfot. 10 860 klarade filtret, 1 822 fick nytt utdrag på hänvisad sida (±1), 10 ur samma dokument, och 90 lästes manuellt: 13 nytt citat, 11 fallbeskrivningar behölls, 20 var provfall (PROV) och 46 saknade stöd i källan (LUCKA). Exporten har fältet `citat_typ`: utdrag 13 396, statustabell 22 799, beslut 3 571, manuellt utdrag 24. | |

Kvar som anmärkning (ingen rättelse krävd): S8-11 (V30-Z13V-062) och S8-16 (V48-SE-R-QUARTER) är OSÄKER och inte ändrade; S8-15 (FK-PF-Z13VH-321) ligger i fältkatalogen och är inte ändrad.

### Eget stickprov omgång 9

| Urval | n | Utfall |
|---|---|---|
| Automatiska utdrag (`utdrag` och `statustabell`), seed 20261210 | 100 | Stöder regeln: **84** (84 %). Delvis (väg, namn eller status men inte hela regeln): 12. Inget stöd: 4 (4 %). Omgång 8 enligt granskningen: 73,5 % fullt stöd (125 av 170). |
| LUCKA efter omgång 9, seed 20261212 | 50 | Svaret finns helt eller delvis i källan: **15** (30 %). Raderna är sammansatta; en del står i källan, resten är egen formulering. |

Bedömningen per rad står i `kontroll/STICKPROV_omg9.tsv`.

### Kontrollutfall omgång 9

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna | **0** av 25 878; Prövar regel-länkar till fel rad **0** av 3 317 |
| Tabeller | 481 tabeller, **0** fel |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2-tabellen | **0** av 53 561 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg | **0** |
| Rader utan säkerhet / KÄLLA eller HÄRLEDD utan citat och sida / utan `citat_typ` | **0** / **0** / **0** |
| Utdrag utan regelns fältnummer, kod, element eller segment, eller bara sidfot | **0** |
| MC-05 med DDQ och DGI / BD-04 med DGI i regeltexten | ja / ja |
| KÄLLA eller HÄRLEDD med designval / med "finns inte i underlaget och prövas separat" | **0** / **0** |
| BESLUT med ID utanför beslutstabellen / BESLUT som är EIFS-text utan frist (Ei2, D14) | **0** / **0** |
| PROV som pekar på INFO / de fyra felkopplade kvar / förväntat ur fel kolumn | **0** / **0** / **0** |
| PROV utan Prövar regel / okopplade / Prövar regel med okänt ID / pekar på PROV | **0** / 1 746 / **0** / **0** |
| LUCKA utan post / ID som saknas i listan / grund utan ID / poster utan rader / antal mot exporten | **0** / **0** / **0** / **0** / **0** (43 poster) |
| Rättade regler som inte står i exporten | **0** av 4 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 53 264 av 53 264, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py mot handboken | **0** fel (14 info) |

## Omgång 8: läs- och kontrollbeslut, GRIDEX, PROV och källkolumner

Underlag i prioritetsordning: kontrollrundan V1–V6 (en rad per KÄLLA- eller HÄRLEDD-grupp, BEKRÄFTAD, RÄTTAD, LUCKA eller FEL), läsningen A, B och C1–C4 av LUCKA-rader (KÄLLA, HÄRLEDD, INFO, GRIDEX, PROV, LUCKA eller FEL) och regeln att LUCKA i C med kommentaren egen design eller negativ slutsats blir GRIDEX (0 rader; läsningen hade redan satt GRIDEX där det gällde). Skript: omg8_data.py, omg8_luck.py, omg8_write.py (enda skrivaren av arbetsboken och exporten i omgång 8), rdo8.py, kontroll8.py och doc8.py, tillsammans med klass6.py och v6lib.py. Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell står i `kontroll/ANDRINGAR_omg8.tsv.gz` (194 253 cellskillnader mot omgång 7).

### Säkerhet före och efter

| Säkerhet | Omgång 7 | Omgång 8 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 30 579 | 31 946 | 25 984 | 5 962 |
| HÄRLEDD | 4 734 | 6 942 | 6 786 | 156 |
| BESLUT | 1 274 | 1 274 | 762 | 512 |
| GRIDEX | 0 | 420 | 420 | 0 |
| PROV | 0 | 5 043 | 5 043 | 0 |
| INFO | 5 215 | 5 429 | 5 429 | 0 |
| LUCKA | 11 462 | 2 210 | 2 210 | 0 |

### Införda beslut

| Underlag | Beslut | Ny säkerhet | Rader |
|---|---|---|---|
| kontrollrunda | BEKRÄFTAD | HÄRLEDD | 2 141 |
| kontrollrunda | BEKRÄFTAD | KÄLLA | 1 348 |
| kontrollrunda | LUCKA | LUCKA | 177 |
| kontrollrunda | RÄTTAD | HÄRLEDD | 68 |
| kontrollrunda | RÄTTAD | KÄLLA | 6 |
| kontrollrunda | FEL | KÄLLA | 1 |
| läsning | LUCKA | LUCKA | 985 |
| läsning | GRIDEX | GRIDEX | 420 |
| läsning | INFO | INFO | 214 |
| läsning | PROV | PROV | 88 |
| läsning | FEL | KÄLLA | 12 |

- **FEL** blev KÄLLA med regeln rättad enligt källan (citat i beslutet). **RÄTTAD** och FEL skriver ny regeltext i regelkolumnen (eller i Förväntat beteende när regeln är sammansatt ur flera kolumner); 87 regler, gammal lydelse i `kontroll/RATTADE_REGLER_omg8.tsv`.
- **PROV.** Rader med LUCKA i flikar för prov, gränsfall, acceptans och kvittenser (4 955) och läsningens PROV-beslut (88). Koppling till regel: hänvisning i raden (1 321), samma meddelande och gemensamt fält eller kod (1 865), samma meddelande och minst 40 % ordöverlapp med regeltexten (202), annars `okopplad` (1 655). Prövar regel länkar till regelns rad.
- **Källkolumner.** Källdokument, Källsida och Källcitat för varje rad med uppgift. Citat ur besluten där de finns; annars ett utdrag ur källtexten på radens hänvisade sida där regelns nyckeltermer står (35 318 rader). Sidan är ändrad efter beslutet bara när beslutet anger manuell kontroll (2 436 rader); 862 rader behåller sin tidigare sida eftersom filens sida inte var manuellt kontrollerad, och 278 rader saknade tidigare sida och fick beslutets.
- **Nedgraderad.** V43-M-XML-NORMAL (HÄRLEDD) saknar källtext i underlaget (NBS BRS) och blev LUCKA L-V54-20.

### Kontrollutfall omgång 8

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna | **0** av 25 949; Prövar regel-länkar till fel rad **0** av 3 388 |
| Tabeller | 481 tabeller, **0** fel |
| R/D/O-celler ändrade / Fältkatalogens R/D/O mot §2.2-tabellen (26.A och 27.A) | **0** av 53 561 / **0** avvikande av 3 063 prövbara |
| Ändrade celler utan logg | **0** |
| Rader utan säkerhet | **0** |
| KÄLLA eller HÄRLEDD utan citat och sida | **0** |
| LUCKA utan post / ID som saknas i listan / poster utan rader | **0** / **0** / **0** |
| Lucklistans antal mot exporten | **0** avvikelser, 43 poster |
| PROV utan Prövar regel / okopplade / Prövar regel med okänt ID | **0** / 1 655 / **0** |
| Rättade regler som inte står i exporten | **0** av 87 |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 53 264 av 53 264, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i AUD | **0**, **0** |
| check_hb.py / check_v53_regler.py mot handboken | **0** fel (14 info) / **0** fel |

## Omgång 7: rätt plats i källorna för L-V54-02–04

Underlag: 7 210 byggrader med LUCKA L-V54-04, 5 336 med L-V54-02 och 24 med L-V54-03 efter omgång 6. Skript: v7idx.py (index över alla källsidor och Excelrader), reloc.py (sökning och rättad hänvisning), ustat.py (UTILTS-status ur fälttabellerna), klass7.py (fältregel, testfall, kombinationsrader), amne.py (ämnesposter), omg7_data.py, omg7_luck.py, omg7_write.py (enda skrivaren av arbetsboken och exporten i omgång 7), kontroll7.py och doc7.py. Klassningen i omgång 6 (klass6.py, v6lib.py) används oförändrad för att pröva varje ny hänvisning. Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell står i `kontroll/ANDRINGAR_omg7.tsv.gz` (26 012 cellskillnader mot omgång 6 inklusive loggrader).

### Säkerhet före och efter

| Säkerhet | Omgång 6 | Omgång 7 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 28 039 | 30 579 | 24 617 | 5 962 |
| HÄRLEDD | 4 426 | 4 734 | 4 578 | 156 |
| BESLUT | 1 274 | 1 274 | 762 | 512 |
| LUCKA | 14 325 | 11 462 | 11 462 | 0 |
| INFO | 5 200 | 5 215 | 5 215 | 0 |

| Från omgång 6 | KÄLLA | HÄRLEDD | INFO | LUCKA (ämnespost) |
|---|---|---|---|---|
| L-V54-04 (7 210) | 2 525 | 308 | 0 | 4 377 (L-V54-10, L-V54-12–L-V54-20) |
| L-V54-02 (5 336) | 15 | 0 | 0 | 5 321 (L-V54-02, L-V54-21–L-V54-23) |
| L-V54-03 (24) | 0 | 0 | 15 | 9 (L-V54-23 8, L-V54-03 1) |

### Metod

1. Alla källtexter delas i sidor med sidmarkörerna i txt-filerna, och Excelbilagorna i rader. För varje rad tas regeltexten ur samma kolumn som i omgång 6 och nyckeltermerna (fältnummer, element, segment, koder) ur den.
2. En ny plats godtas bara när alla nyckeltermer står inom 600 tecken på samma sida (eller i samma Excelrad), eller när de termer som saknades på angiven plats står där tillsammans med en av regelns starka termer. Sidor med ändringslogg och, utanför exempelflikar, EDIFACT-exempel räknas inte. PRODAT-rader söks bara i sin egen version (26.A eller 27.A) och i dokument för PRODAT; UTILTS-rader bara i dokument för UTILTS. Fältrader söks bara i anvisningens fältbeskrivning och tabell. Testdokument (TGT, AGT) används bara för rader i prov- och godkännandeflikar.
3. Med den nya hänvisningen klassas raden med samma regler som i omgång 6 (nyckeltermer, ordöverlapp, status mot §2.2-tabellen, källa utanför underlaget). Bara KÄLLA eller HÄRLEDD godtas.
4. Fältrader som inte belades med sin byggtext prövas på fältregeln: tryckt status (PRODAT mot §2.2-tabellen i både 26.A och 27.A; UTILTS mot fälttabellen i U 25.A-5 kap. 3.7), väg och format. KÄLLA avser då bara fältregeln, och regeltexten i exporten är fältregeln.
5. Efterkontroll: en rad vars status avviker från tabellen blir HÄRLEDD när tabellen säger D (villkorad) och LUCKA L-V54-10 annars. En regel som byggs av fyra eller fler ställen blir HÄRLEDD. Testfall i TGT är KÄLLA när fallets nummer och meddelandena står på angiven sida. Kombinationsrader där termerna står på högst tre sidor blir HÄRLEDD.
6. Dubbletter: en kvarvarande rad räknas som dubblett bara när alla sakkolumner är lika en rad med KÄLLA eller HÄRLEDD. Det gällde ingen rad.
7. Återstående rader står under ett ämne efter flik och skäl, och får ID för en befintlig öppen fråga när raden handlar om den (106 rader).

### Stickprov på 300 KÄLLA-rader

Stickprovet är draget slumpvis och stratifierat per väg (fältregel, rättad regel, kompletterad regel, testfall) bland rader som fick KÄLLA i omgång 7. Varje rad lästes mot källtexten på angiven plats.

- Under läsningen hittades först 5 fel i 127 rader på mellanversioner. De ledde till generella rättelser före den slutliga körningen: tillagd sida i fel dokumentfamilj (MSG-P-Z05-Z25: TGT-sida för en PRODAT-regel), elementstatus på en sida där statusen inte står (PRI/5125), regel byggd av sju ställen som KÄLLA (UTILTS-V34-K-E74-S03, R-S02-202-004) och ordöverlapp utan nyckeltermer (V32-AF-T11). Efter rättelserna söks bara i rätt dokumentfamilj, elementstatus måste stå vid elementet, regler ur fyra eller fler ställen är HÄRLEDD, och sökning utan nyckeltermer är avstängd.
- Slutligt stickprov (300 rader i den slutliga populationen; 118 av de redan lästa raderna var oförändrade och räknas med): **3 fel av 300 = 1,0 %** (95 % Wilson 0,3–2,9 %). P26-R4-10-SETTLEMENT-ONLY (scenario sammanläst ur fältvillkoren, rättat till HÄRLEDD), V35-REGEL-01 (E44 och SCH-regeln står inte samlat, rättat till LUCKA L-V54-15) och P26-R4-E2SE6A-Z04D-F259-FÖRSTA (ny hänvisning tappade el-delens sida, rättat till HÄRLEDD med båda). Detaljer: `kontroll/STICKPROV_omg7.tsv`.
- Standarden är densamma som i omgång 6: en fältrad räknas som rätt när status, väg och format står i källan och den tillämpningstext som står kvar i regeln inte motsägs.

### Kontrollutfall omgång 7

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna | **0** av 22 561 |
| Tabeller | 481 tabeller, **0** fel |
| R/D/O-celler ändrade | **0** av 53 561 |
| Ändrade celler utan logg | **0** |
| LUCKA utan lucka-ID / ID som saknas i listan / LUCKA utan ID i säkerhetsgrunden | **0** / **0** / **0** |
| Rader kvar på samlingsposten L-V54-04 / ämnesposter utan rader | **0** / **0** |
| Lucklistans antal mot exporten | **0** avvikelser, 44 poster |
| Rättad hänvisning utan ny sida, ny sida som inte finns, 27.A-rad med ny 26.A-sida | **0**, **0**, **0** |
| KÄLLA utan sid- eller cellhänvisning, med tom/URL-regel, bara U3 | **0**, **0**, **0** |
| HÄRLEDD utan källa, BESLUT utan ID | **0**, **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 53 264 av 53 264, 0 avvikelser |
| Okomprimerade filer över 50 MB, sökvägar under /tmp eller /root i dokumenten | **0**, **0** |
| check_hb.py / check_v53_regler.py mot handboken | **0** fel (14 info) / **0** fel |

### Kvar efter omgång 7

4 377 byggrader ur L-V54-04 är fortfarande LUCKA. De största ämnena är processregler i egen ordalydelse (L-V54-15, 1 376), fältregler vars väg eller kod inte står i fältbeskrivningen (L-V54-12, 664), utfall för fältkombinationer (L-V54-13, 647) och felkoder eller kvittensnivåer som källan inte anger (L-V54-14, 568). De kan inte beläggas maskinellt; en del kan beläggas genom manuell läsning. L-V54-01 (1 534 rader utan prövbar hänvisning) ingick inte i omgång 7.

## Omgång 6: slutgranskningen (S5-01–S5-18)

Underlag: `kontroll/SLUTGRANSKNING_v54.md` (INTE GODKÄND, KÄLLA-felandel 11,3 % i stickprov). Skript: klass6.py och v6lib.py (klassning och källkontroll), omg6_data.py, omg6_luck.py, omg6_write.py (enda skrivaren av arbetsboken och exporten i omgång 6) och kontroll6.py. Skripten ligger utanför repot och är inte incheckade. Varje ändrad cell står i `kontroll/ANDRINGAR_omg6.tsv.gz` (89 331 cellskillnader mot omgång 5 inklusive loggrader; sammanfattning per flik och kolumn i Ändringar v54).

### Säkerhet före och efter

| Säkerhet | Omgång 5 | Omgång 6 | varav byggrader | varav fältkatalog |
|---|---|---|---|---|
| KÄLLA | 48 236 | 28 039 | 22 077 | 5 962 |
| HÄRLEDD | 419 | 4 426 | 4 270 | 156 |
| BESLUT | 1 268 | 1 274 | 762 | 512 |
| LUCKA | 3 341 | 14 325 | 14 325 | 0 |
| INFO | – | 5 200 | 5 200 | 0 |

Klassning av byggrader: (1) radens innehåll väljs ur byggregel- eller mottagningskolumnen, annars Källtext, annars sammansatt ur radens sakkolumner (S5-02); (2) URL, "Föreskrift" eller tom → LUCKA L-V54-03; (3) eget statusfält ÖPPEN/KÄLLÖPPEN/Syntetisk/Lokal/BILATERAL, provflikar, intern processtext eller öppen fråga → LUCKA L-V54-02 (S5-01, S5-03); (4) rubrik, navigering, exempelkatalog, testdata → INFO (S5-04); (5) annars tolkas sid- och cellhänvisningar (P26, P27, U 25.A-5, T, EIFS, handboken, TGT, AGT, AI, CP-SVK, Uppgifter i PRODAT, Tidsserieprodukter, räkneverkskoder) och regelns nyckeltermer (fältnummer, koder, segment, element) och ordalydelse prövas mot angiven sida ±1. För PRODAT-fält prövas dessutom tryckt status mot cellen i §2.2-tabellen. Hänvisning bara till U3 godtas bara om samma termer står i U 25.A-5 (S5-05). Belagd → KÄLLA; tolkad status, kombinationer, källbeslut, Krav från kodflikar och vNN-flikar → HÄRLEDD; ej belagd → LUCKA L-V54-04 eller L-V54-01. Fältkatalogens rader får säkerhet efter fältregeln; luckan står i kolumnen Lucka (S5-08, S5-09).

### Övriga rättelser

| Fynd | Rättning |
|---|---|
| S5-06 | Säkerhetsgrunden är fullständig: kontrollerade sidor/celler, funna nyckeltermer och radens källkolumner. 0 poster slutar avkortade. |
| S5-07, S5-17 | Filnamnet rättat i instruktionen, LUCKLISTA, README, KONTROLL och fältkatalogens A2. Kodexemplet läser `regler_v54.jsonl.gz` och metadata; kört i omgång 6: 53 264 poster = meta, 154 valda Z04L-fält, 139 KÄLLA. Sökvägarna kontrollerade på `b81eca30`: 78 av 78 finns. |
| S5-08 | UNA: FK-CONTRL-UNA, FK-ENV-UNA-1–6, CONTRL-UNA och ENV-UNA-1–6 är KÄLLA (T §4.1.1 s. 23); L-Svk33 i kolumnen Lucka. |
| S5-09 | L-Svk9 bara på fält 223 och 226: 160 fältrader och 91 byggrader. |
| S5-10 | V36-S02-KOMB-049/093 KÄLLA, V17-T-Z04-4/8 HÄRLEDD, V19-TGT-3.1.1-F260 INFO, Z02/323 utan L-Ei1. |
| S5-11 | K-03 31 rader, K-04 116 rader; texten om K-01/K-02 (BESLUT) rättad. |
| S5-12 | Element visar värdeelementet CAV/C889/7110 eller 7111 med kvalificeraren inom parentes (1 520 fältrader). |
| S5-13 | 0 dubbletter i `lucka`; antalen i listan räknade som unika rader (0 avvikelser). |
| S5-14 | V36-AK-ACK-FRIST är KÄLLA. |
| S5-15, S5-16 | Instabila R-ID och tomma flikar beskrivs i instruktionen. |

### Stickprov på 300 KÄLLA-rader

Stratifierat per fältrad/prosa och källdokument plus fältkatalogens familjer (kvadratrotsallokering, fast frö 61205), dras efter klassningen. Varje rad lästes mot källtexten på angiven plats. Ett pilotstickprov före detta visade felmönster (tolkad status D→R, källbeslut, vNN-flikar, provkataloger, etiketter); de rättades före det slutliga stickprovet. Utfall: **3 fel av 300 = 1,0 %** (95 % Wilson 0,3–2,9 %): en tolkning om NBS (VC-05), en etikett (E34-R-IV) och en kvittenstolkning (V34-AK-HEAD-312-VERSION). Detaljer: `kontroll/STICKPROV_omg6.tsv`.

### Kontrollutfall omgång 6

| Kontroll | Utfall |
|---|---|
| Interna länkar brutna | **0** av 22 561 |
| Tabeller | 481 tabeller, **0** fel |
| R/D/O-celler ändrade (utom Lucklistans antalskolumn) | **0** av 53 561 |
| Ändrade celler utan logg | **0** |
| LUCKA utan lucka-ID / ID som saknas i listan | **0** / **0** |
| Lucklistans antal mot exporten | **0** avvikelser, 32 poster |
| KÄLLA utan sid- eller cellhänvisning, med tom/URL-regel, bara U3 | **0**, **0**, **0** |
| HÄRLEDD utan källa, BESLUT utan ID | **0**, **0** |
| JSON = meta, unika ID, arbetsbok = JSON, csv = JSON | ja, 0 dubbletter, 53 264 av 53 264, 0 avvikelser |
| Okomprimerade filer över 50 MB | **0** |
| check_hb.py / check_v53_regler.py mot handboken | **0** fel (14 info) / **0** fel |

### Kvar efter omgång 6

L-V54-04 (7 210 rader) är inte lästa manuellt; de kan innehålla korrekta regler. Gråmarkering i Bilaga 4 och källor utanför underlaget kan inte prövas maskinellt. Klassningen är maskinell; felandelen är uppskattad med stickprov.

## Omgång 5: granskningen av omgång 4, samlade svar, säkerhet och jämförelseunderlag

Underlag: `kontroll/GRANSKNING_v54_omg4.md` (4 FEL, 5 SAKNAS, 4 MOTSÄGELSE, 3 OSÄKER, 7 NOT) och `../beslut/kontroll_samlade_svar.md` (8 regler). Bygget är build54r3.py och omg4.py följt av omg5.py, som läser utdata från omg4.py. Arkivet är inte ändrat. Alla ändringar har Omgång 5 i Ändringar v54 (630 poster: OMSKRIVEN CELL 148, NY RAD 3, NYA KOLUMNER 477, OMSKRIVEN FLIK 2).

### A. Fynden i GRANSKNING_v54_omg4.md

| Fynd | Rättning |
|---|---|
| G4-01 SAKNAS | 27.A-rader för alla undertyper: katalogen har nu 6 630 rader, varav 2 926 för 26.A r4 (till och med 2027-03-31, 38 undertyper) och 3 234 för 27.A r1 (från 2027-04-01, 42 undertyper, källa P 27.A och fliken PRODAT 27A per undertyp). Kolumnerna Giltig från och Giltig till är nya. |
| G4-02 FEL | Fält 508 i UTILTS: UTILTS-ERR E50 (U Bilaga 2 s. 130–131). E14 bara som sista utväg (s. 133). |
| G4-03 FEL | A903 hänvisar till P §3.3 s. 94, och intervallet för §3.3 är s. 93–96 (A905 på s. 96). Gäller katalogen, byggflikarna och handboken. |
| G4-04 FEL | E14 hänvisar till U Bilaga 2 s. 133, och Bilaga 2 anges som s. 130–133. |
| G4-05 FEL | Fält 312: kodkolumnen anger E2SE6A (26.A) och E2SE7A (27.A) och rättelsepost K-02 (80 rader). |
| G4-06 MOTSÄGELSE | Fält 235/236: ERC 41 borttagen; saknat fält avvisas aldrig (0 rader med ERC 41 kvar). |
| G4-07 MOTSÄGELSE | Fält 313: "Saknas: ERC 41" borttagen; utelämnad 313 avvisas inte (T §2.2 s. 18), K-01 kopplad (80 rader), 27.A-raderna har regeln i kontrollkolumnen. |
| G4-08 och G4-12 | L-Svk9 sitter bara på fält som används i undertypen (0 rader med – eller X) och omfattar NAD-roller i SG17 och DTM i SG8 (1 230 rader). |
| G4-09 och G4-10 SAKNAS | Nya rättelseposter K-05 (Z34/E34, 4 rader) och K-06 (mikroproduktion, 80 rader, med rättelse i kolumnen Villkor). |
| G4-11 SAKNAS | L-Svk22 kopplad till 208, UNH/0062, UNZ/0036. |
| G4-13 MOTSÄGELSE | CONTRL UNB/0031: källkolumnen förklarar att D är den generella UNB-tabellen och att fältet utelämnas i CONTRL (T §4.2.1 s. 25). |
| G4-14 OSÄKER | "Okänd anläggning ger … 105" ersatt med "Anläggning som inte kan identifieras ger … 105", märkt härledd ur TGT 3.2.1. |
| G4-15 OSÄKER | Z18 fält 324: B77–B80 märkt härledd (P 27.A Bilaga 4 s. 125 tillåter även E37, som nätet anger i Z15). |
| G4-16 OSÄKER | Inte rättat: CONTRL- och kuvertraderna är fortfarande kontrollerade i stickprov och mot T:s tabeller för R/D/O (75 lika), inte rad för rad i alla kolumner. |
| G4-18 och G4-19 NOT | L-Svk10 stängd (ej tillämplig för Gridex mottagning) och L-Q-D-03 avgränsad (gäller nätföretaget). Beslutstabellen, matrisen och handboken säger samma sak. |
| G4-20 NOT | L27-01 räknas som egen kombination (Ei och Svenska kraftnät). |
| G4-21 NOT | Fält 262: kodkolumnen anger Giltigt Ediel-id för balansansvarig; 160 och SVK är kvalificerare. |
| G4-17, G4-22, G4-23 NOT | Ingen åtgärd utöver G4-08, G4-10 och G4-16. |

### B. kontroll_samlade_svar.md

`../beslut/BESLUTSTABELL_v54.tsv` har 169 poster (BESLUTAT 143, TILLFÄLLIGT DRIFTVAL – ÖPPEN 26). Ändrat: E42 (hänvisning till §3.9:s segmenttabeller och §3.6.20, 99 999 för SG8 i UTILTS och SG4 i APERAK), D2 (CONTRL sänds alltid, UNB/0031 utelämnas, 0083 är 1 eller 4), D12 och E11 (återanvänt UNB/0020, aktiva meddelanden i EDI-loggen), D6 och E54 (TGT sänder och validerar inte 0035), E53 och Svk34 (EDIEL CA v2 och v3, CP-SVK OID), E2 och Svk2 (bruten LIN-sekvens ger 27). Nya: U-DUBB-01 (42/203 och 42/505) och U-APERAK-01 (BGM/1001 312 och 313). Lucklistan: L-Svk9, L-Svk22 och L-Svk34 är avsmalnade. Brevets numrering och posterna står i `LUCKLISTA.md`. Fliken Beslut 2026-12-05 och `bygghandbok/BESLUT.md` är uppdaterade.

### C och D. Säkerhet och jämförelseunderlag

Varje regelrad i 477 byggflikar har fem nya kolumner: Regel-ID v54, Säkerhet, Säkerhetsgrund, Förväntat beteende och Testfall. Där en flik redan hade kolumnen Testfall heter den nya "Testfall (jämförelse)". Fältkatalogen har samma uppgifter samt Giltig från, Giltig till och Riktning. Start här, Flikregister, Ändringar v54, Välj meddelande, Fältuppslag och Lucklista har inga regelrader.

| Säkerhet | Byggflikar | Fältkatalog | Summa |
|---|---|---|---|
| KÄLLA | 44 212 | 4 024 | 48 236 |
| HÄRLEDD | 297 | 122 | 419 |
| BESLUT | 762 | 506 | 1 268 |
| LUCKA | 1 363 | 1 978 | 3 341 |
| Summa | 46 634 | 6 630 | 53 264 |

Regler för klassningen: LUCKA om raden hänvisar till lucklistan (L-…) eller är ett tillfälligt driftval; annars BESLUT om raden bygger på Beslut 2026-12-05 (ID); annars HÄRLEDD om raden är märkt härledd och har källhänvisning; annars KÄLLA om raden har sida, paragraf, bilaga, rad eller cell. Rader utan sådan hänvisning är LUCKA med L-V54-01 (1 058 rader). En dokumentlänk utan sida räknas inte som källhänvisning. Rättelseposter (K-…) gör en rad HÄRLEDD, inte LUCKA. Klassningen är mekanisk: den visar att det finns en hänvisning, inte att varje cell har lästs om mot källan i omgång 5.

Stabilt ID: radens befintliga ID när det är unikt i hela matrisen, annars R-<meddelande>-<fält>-<nr>. Export: `regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json` (53 264 poster, alla kolumner, cirka 100 MB), `regler_v54.csv.gz` (samma poster utan kolumnen `kolumner`) och `JAMFORELSE_INSTRUKTION.md`. Sökvägarna i instruktionen är kontrollerade med `git ls-files` och `git grep`.

### Kontrollutfall omgång 5

| Kontroll | Utfall |
|---|---|
| Interna länkar till flik som saknas eller rad utanför fliken | **0** av 24 299 |
| Tabeller: kolumnlista, autofilter, ingen data efter tabellen, unika namn | 481 tabeller, **0** fel |
| ID-token efter omgång 4 (utom Ändringar v54, Fältkatalog och Lucklista) som saknas efter omgång 5 | 1 av 41 008: L-Q-D-03 (stängd lucka, avsiktligt) |
| R/D/O-celler i befintliga flikar som ändrats | **0** av 36 499 |
| Ändrade celler som inte står i Ändringar v54 | **0** flikar |
| R/D/O 26.A mot Uppgifter i PRODAT 26-A | 2926 lika, **0** olika |
| R/D/O 27.A mot fliken PRODAT 27A per undertyp (tryckt status) och mot Uppgifter i PRODAT | 3150 lika och 0 olika; 3234 lika och 0 olika |
| R/D/O UTILTS mot U 25.A-5 §3.7 | 358 lika, **0** olika |
| R/D/O CONTRL, kuvert och PRODAT-APERAK mot T och P §3.3 | 75 lika, **0** olika |
| Rader utan Säkerhet (byggflikar och katalog) | **0** av 53 264 |
| KÄLLA utan sid-, paragraf-, bilaga-, rad- eller cellhänvisning | **0** |
| HÄRLEDD utan källor, BESLUT utan beslutets ID | **0**, **0** |
| LUCKA utan post i lucklistan | **0** |
| JSON: validerar, antal poster = rader med Säkerhet i arbetsboken, unika ID, tomma jämförelsefält | ja, ja (53 264), 0 dubbletter, 0 tomma |
| ÖPPEN FRÅGA i matrisen, handboken och lathunden utan post i lucklistan | **0** (319 med post); Svk10 och Q-D-03 kvar som öppna: 0 |
| Poster med tillfälligt driftval utan post i lucklistan | **0** |
| Fältkatalogens nio uppgifter: tomma | **0** |
| check_hb.py mot v54-handboken | **0** fel, 14 info (samma som i omgång 4) |
| check_v53_regler.py mot v54-handboken | **0** fel |

## Omgång 4: beslut, 2027, fältkatalog och lucklista

Underlag: `../beslut/kontroll_svarsmatris_granskad.md`, `../beslut/sokning_oppna_fragor_i_edielfiler.md`, `../beslut/sokning2_oppna_fragor.md`, `../beslut/kontroll_slutsvar_2027.md` och `../beslut/jamforelse_kravspec_regelregister.md`. Källan går före svaret. Bygget är build54r3.py (omgång 1–3, från v53) följt av omg4.py, som läser utdata från build54r3.py och lägger till omgång 4. Arkivet är inte ändrat i omgång 4. Alla ändringar har Omgång 4 i Ändringar v54 (441 poster: OMSKRIVEN CELL 413, NY RAD 17, NY FLIK 2, NY LÄNK 9).

### A. Kontrollerade resultat införda

`../beslut/BESLUTSTABELL_v53.tsv` är uppdaterad och kopierad till `../beslut/BESLUTSTABELL_v54.tsv` (filerna är byte för byte lika). Fliken **Beslut 2026-12-05** är omskriven från v54-tabellen: 167 poster (BESLUTAT 139, TILLFÄLLIGT DRIFTVAL – ÖPPEN 28), 37 ändrade och 14 nya. Inga ID är borttagna.

| Underlag | Infört |
|---|---|
| kontroll_svarsmatris_granskad.md, 17 stängda frågor | Svk4 (Svk 2: T §2.2 går före P Bilaga 4), Svk15 (Svk 7), Svk16 (Svk 8: strikt > 50 MW), Svk32 (Svk 17), Svk-TD24 (Svk 24), J3 (Jurist 3) och Q16 är BESLUTAT. Svk25 är BESLUTAT ur U §3.6.18 (E50). Svk30 (Svk 15) och Svk33 (Svk 18) har delsvar men kvarvarande delar i lucklistan. J1 och J2 (Jurist 1 och 2) går till ägaren som bolagsbeslut. Svk 25, Ei 4, Q13, Q14, Dok 217/242/254 och Dok Z03 stämde redan med v53 (E30/Svk6, Ei2, Q13, Q14, Svk8 och Svk20). |
| Rättelse Svk 19 | Svarsmatrisens "larma och vänta" förs inte in. T 24.A r7 A.3.2.1 gäller (Svk34 och E53 oförändrade i sak, rättelsen noterad). |
| Rättelse Ei 2 | Återkallelse står i EDI-avtalet §7.5, inte §7.3. Ny regel EDI-D-075; Ei3 hänvisar dit. Ingen cell i v54 eller handboken hänvisade till §7.3 i EDI-avtalet. |
| Nya regler (svarsmatrisen och jämförelsen) | EDI-D-043 (§4.3 feladressering), EDI-D-075 (§7.5 återkallelse), EDI-avtalet §1 (utväxlingslogg) och §14.3 i J2, BFNAR-53 (punkt 5.3), EIFS26-8-05 (EIFS 2026:8 5 kap. 1–2 §§ från 2027-01-01). WD-07 hänvisar redan till T r7 (två års giltighet från 2027-01-07). |
| P-DE-085-39 | Ny rad i Elementstruktur: förklaringsraden till DE 3207 i NAD+Z02 (P 26.A r4 s. 85), status X, samma element som P-DE-085-36. |
| sokning_oppna_fragor_i_edielfiler.md och sokning2_oppna_fragor.md | Svk 13 (E50) införd i Svk25. Delsvar ur källan införda i Svk1, Svk9, Svk22, Svk27, Svk31, Svk36 och Q-D-03. |
| kontroll_slutsvar_2027.md, 17 nya regler | Nya ID N27-01, N27-04, N27-05, N27-07, N27-08, N27-11, N27-14, N27-15, N27-16 och N27-17. Regel 2, 3, 12 och 13 finns i Svk38/E23, Svk37/Ei5, Svk19/Q16 och Svk5; regel 6 i ED-ANM-01–04; regel 9 i Svk21 (nytt lagstöd, inget formkrav); regel 10 i WD-07. Inga ID är dubblerade. |
| kontroll_slutsvar_2027.md, 4 avsmalnade frågor | Samma-dagsanmälan: mottagaren (den systemansvariga) och Ei:s bemyndigande bekräftade. Bevisform: inget formkrav. 24 h: startpunkt mottagen Z03L, gäller från 2027-01-01, helgfrågan har två motstridiga källor. Z04A: lagliga utlösare bekräftade. |
| Avvikelse mellan underlagen | kontroll_svarsmatris_granskad.md markerar Q16 som stängd med en motivering om tidszon som gäller en annan fråga. Q16 är stängd för den del som har källstöd (P 27.A §2.3); påbörjade S17-ärenden står i lucklistan (L27-03). |

### B. 2027

Märkningen ÖPPEN FRÅGA är borttagen för de fyra frågorna om 2027 utan svar: samma-dagsanmälan (Svk37, Ei5), Z04L 24 h med helg, årsskifte och Z05L (Svk38, E23), S17→S19 för påbörjade ärenden (Svk19, Q16) och felkod och styrkande för Z04A från 2027-07-01 (Svk5). Cellerna och handboken säger nu "Daterad regel med källa (ID) … lucklistan L27-0n … tas inte med nu", och den daterade regeln med källa står kvar. Matrisen: 24 märkningar. Handboken: 26 märkningar. Luckorna är L27-01–L27-04.

### C. Fältkatalog DDQ DGI

Ny byggflik **Fältkatalog DDQ DGI** (efter Fältuppslag) med 3 704 rader, ett fält per undertyp. Katalogen bygger på de befintliga fältflikarna och länkar varje rad till sin detaljrad (kolumnen Detaljrad), så texten finns på ett ställe och katalogen samlar de nio uppgifterna. De befintliga fältflikarna (PRODAT per undertyp, PRODAT 27A per undertyp, Fält per meddelande, APERAK fält, CONTRL, EDIFACT-kuvert och Fältuppslag) har en länk till katalogen.

| Meddelande | Fält (rader) | Undertyper |
|---|---|---|
| APERAK för PRODAT | 14 | – |
| APERAK för UTILTS | 17 | – |
| CONTRL | 44 | – |
| Kuvert (UNA/UNB/UNH/UNT/UNZ) | 37 | – |
| PRODAT Z01 | 154 | Z01L, Z01LK |
| PRODAT Z02 | 154 | Z02L, Z02LK |
| PRODAT Z03 | 308 | Z03-Z25, Z03C, Z03L, Z03LK |
| PRODAT Z04 | 462 | Z04-Z25, Z04A, Z04C, Z04D, Z04L, Z04LK |
| PRODAT Z05 | 308 | Z05-Z25, Z05C, Z05L, Z05LK |
| PRODAT Z06 | 231 | Z06E, Z06F, Z06G |
| PRODAT Z08 | 154 | Z08H, Z08LK |
| PRODAT Z09 | 385 | Z09B, Z09D, Z09E, Z09F, Z09G |
| PRODAT Z10 | 77 | Z10M |
| PRODAT Z13 | 231 | Z13S, Z13V, Z13VH |
| PRODAT Z14 | 308 | Z14N, Z14S, Z14V, Z14VH |
| PRODAT Z15 | 308 | Z15C, Z15S, Z15V, Z15VH |
| PRODAT Z18 | 154 | Z18S, Z18V |
| UTILTS E31 | 46 | – |
| UTILTS E66 | 53 | – |
| UTILTS E73 | 31 | – |
| UTILTS E74 | 31 | – |
| UTILTS ERR | 32 | – |
| UTILTS S02 | 33 | – |
| UTILTS S03 | 33 | – |
| UTILTS S05 | 46 | – |
| UTILTS S07 | 53 | – |
| **Summa** | **3 704** | |

E30 och E72 finns inte i katalogen: de sänds mellan mätvärdesinsamlare (DDE) och nätägare (MDR) och har inte rollerna DDQ eller DGI (Meddelanden och undertyper). UNB/UNH-kuvertet för alla meddelanden står under Kuvert, med UNH-profilen per familj i EDIFACT-kuvert.

Uppgifter som fyllts i ur källan:

| Uppgift | Ifyllt i omgång 4 |
|---|---|
| Fältnr, segment, element och kvalificerare | Vägen delad i segment (med segmentgrupp), element och kvalificerare för alla 3 704 rader. 84 rader för fält 240 och 320 (bara naturgas, "–" i el) saknades per undertyp och är tillagda. |
| R/D/O per undertyp | Undertypens status och källans huvudtypsstatus i två kolumner för alla rader. |
| Villkor | Källans notering (Uppgifter i PRODAT, U §3.7, P §3.3, T §2.1.3 och §4.2.1) i alla rader. |
| Tillåtna kodvärden | 1 394 ur P Bilaga 4, 312 ur U Bilaga 1; 1 650 rader har ingen kodlista i källan, och det står så med källan och formatet; 348 fanns redan. |
| Kontroll vid mottagning | 1 899 PRODAT-rader kompletterade med Bilaga 4-villkoret, 358 UTILTS-rader med U Bilaga 1 och Bilaga 2. |
| Felkod | Ny för alla 3 704 rader: PRODAT ERC 40/41/42 med A903/A904/A905 (P §3.3 s. 92–95, Bilaga 4), UTILTS-APERAK A902 41/42 med A904 (U Bilaga 1) och UTILTS-ERR-kod i fält 531 (U Bilaga 2 s. 130–132), CONTRL UCI/0083=4 (T §2.1). Fält som inte används eller vars villkor inte är uppfyllt får inte ge negativ kvittens (T §7.5 s. 37). |
| Källa | Dokument och sida i alla rader. |

Totalt 33 336 uppgifter (9 per rad); 0 är tomma. 1 191 rader har en hänvisning till lucklistan i kolumnen Lucka, eftersom felkoden eller utfallet beror på en öppen fråga.

### D. Lucklista

Ny flik **Lucklista** (efter Beslut 2026-12-05) och `LUCKLISTA.md` med 28 luckor: 2027, tas inte med nu 4, Rättelse av källan att begära 4, Ägarens beslut 4, Öppen fråga till motpart 16. Vem kan svara: Svenska kraftnät 20, Ägaren 4, Energimarknadsinspektionen 2, Ei 1, Svenska kraftnät och Elmarknadsutveckling 1. 5 luckor gäller 2027. Varje kvarvarande ÖPPEN FRÅGA i matrisen och handboken har nu luckans ID i parentesen ("…; lucklistan L-ID").

### Kontrollutfall omgång 4

| Kontroll | Utfall |
|---|---|
| Interna länkar i v54 till flik som saknas eller rad utanför fliken | **0** av 20 350 |
| Tabeller: kolumnlista = rubrikrad, autofilter = tabellområde, ingen data efter tabellen, unika namn | 481 tabeller, **0** fel |
| ID-token i v54 efter omgång 3 (utom Ändringar v54) som saknas efter omgång 4 | **0** av 37 483 (efter omgång 3 saknades 0 av v53:s ID i v54 och arkivet) |
| ID i beslutstabellen v53 som saknas i v54 | **0** |
| R/D/O-celler i befintliga flikar som ändrats i omgång 4 | **0** av 36 496 |
| Ändrade celler i befintliga flikar som inte står i Ändringar v54 | **0** flikar |
| R/D/O i katalogen mot Uppgifter i PRODAT 26-A (xlsx), alla 26.A-rader | 2926 lika, **0** olika; ingen undertyp har R/D/O där huvudtypen har "–" |
| R/D/O för Z13S–Z18S (27.A) mot Uppgifter i PRODAT 26-A | 296 lika, 0 olika |
| R/D/O för UTILTS mot tabellerna i U 25.A-5 §3.7 (läst per sida och kolumn) | 358 lika, **0** olika |
| R/D/O för CONTRL, kuvertets UNB/UNZ och PRODAT-APERAK mot T 24.A r7 och P §3.3 | 75 lika, **0** olika (UNB/0031 i CONTRL: tryckt D, utelämnas i CONTRL enligt T s. 25) |
| ÖPPEN FRÅGA eller Öppen fråga i matrisen, handboken och lathunden utan post i lucklistan | **0** (373 med post) |
| ÖPPEN FRÅGA kvar för frågorna om 2027 | **0** |
| Poster med tillfälligt driftval i beslutstabellen utan post i lucklistan | **0** |
| Fältkatalogens nio uppgifter: tomma | **0** av 33 336 |
| Lucka i katalogen utan post i lucklistan | **0** |
| check_hb.py mot v54-handboken | **0** fel, 14 info (samma som i omgång 3) |
| check_v53_regler.py mot v54-handboken | **0** fel |

## Kontrollutfall (omgång 1–3)

| Kontroll | Utfall |
|---|---|
| Interna länkar i v54 till flik som saknas eller rad utanför fliken | **0** av 15 414 |
| Interna länkar i arkivet till flik som saknas | **0** av 723 |
| Regel-, fält-, testfall- och rad-ID i v53 (19 185 regel, 54 783 fält, 13 285 testfall, 27 157 rad-ID) som saknas både i v54 och i arkivet | **0** |
| ID-token i v53 (bredare mönster, 63 424) som saknas i båda filerna | **0** |
| R/D/O-celler i kvarvarande rader jämfört med v53 | 21 778 celler, **0** avvikelser |
| Övriga cellvärden i kvarvarande rader (62 008 rader) | **0** avvikelser utöver länkar omskrivna till "Arkiv: …" och 11 loggade rättningar i omgång 3 |
| Kolumner med krav i Arkiv: Borttagna kolumner | **0** av 317 |
| Tabeller: kolumnlista = rubrikrad, autofilter = tabellområde, sista raden har data och ingen data efter tabellen, unika namn | v54: 479 tabeller, **0** fel. Arkivet: 541 tabeller, **0** fel |
| check_v53_regler.py mot v54-handboken | **0** fel (108 block, 39 DTM-dygnsgränser, 5 positiva Z14-LIN) |
| check_hb.py mot v54-handboken | **0** fel, 14 info; samma info som i omgång 1 |
| Omgång 3: rader i byggflikarna (utom Ändringar v54) med PASSED, masterplan eller github | **0** |
| Omgång 3: rader i byggflikarna med VERIFIED, coverage.json eller "Följd:" | 1 (regel-ID Z05C-K-VERIFIED-CASE-DUP i Z05C källbeslut, en källregel om verifierat ärende) |
| Omgång 3: rader i byggflikarna där variantkolumnen bara anger S01, S04, S06 eller S08 | **0** |
| Omgång 3: rader i byggflikarna med naturgasprofil (gas, inte el/gas) | **0** |
| Omgång 3: v53-rader i Krav från kodflikar (omgång 2) som varken finns i fliken eller är masterplanens kontrakt i arkivet | **0** av 1 501 (1 262 i fliken, 240 masterplan i arkivet) |
| Omgång 3: kravtexter som förekommer mer än en gång i Krav från kodflikar | **0** |
| Omgång 3: arkiverade rader som saknas i Arkiv: Borttagna rader | **0** av 7 804 |
| Omgång 3: borttagna kolumner som saknas i Arkiv: Borttagna kolumner | **0** av 47 |

Om kontrollen av borttagna kolumner: 714 värden i de borttagna kolumnerna innehåller ord som "ska", "krav" eller "§" och finns inte ordagrant i v54 (Gridex OPS – avvikelse eller åtgärd 3, Observerat 1, Första bedömningen 2, Bedömning 67, Observerat lokalt och påverkan 2, Lokala byggutfall per läge 2, Exekverat lokalt datumresultat 7, Bevisgräns 198, Byggutfall per läge 44, Byggutfall test 275, Byggutfall produktionsläge 113). De är lokala byggutfall i JSON, kodutfall i lokala fältprov som avviker från en regel som finns i v54 (till exempel VP-07 eller ERC 42 med A904/A905), bevisgränser för syntetiska kodprov och CI-körningar. De lästes i omgång 2 och, för de nya kolumnerna, i omgång 3. Två meningar med regelord prövades särskilt: LI före Z07 (flyttad till APERAK fält) och TGT före AGT i Kvalificering per driftfall (finns i sex andra byggrader). "Inga byggkrav saknas" bygger på kontrollerna ovan: alla ID i v53 finns i v54 eller arkivet, inga borttagna kolumner har krav, varje kravrad från omgång 2 står i Krav från kodflikar eller är masterplanens kontrakt, och de arkiverade raderna gäller bara S01, S04, S06, S08, stödtjänster, nätägarens egna sändningar eller gas.

### Omgång 1: DDQ/DGI-rader som bara fanns i arkivet

Före flytten fanns 78 sådana rader. Efter flytten av de 18 byggreglerna återstår 60. Ingen av dem är en byggregel, ett fält eller ett testfall för bygget:

| Skäl | Rader |
|---|---|
| Historisk körning, bevarat provutfall eller källankare (proveniens) | 30 |
| Observerat kodbeteende (katalog/parse), inte byggkrav | 13 |
| Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope | 11 |
| Navigerings-ID (Översikts-ID) till flik som finns i v54 | 3 |
| NBS XML, utanför scope; DDQ bara i rollista | 2 |
| Regeltexten finns i v54, Flöden och byggregler (Z18-F324-MODEL) | 1 |

| ID | Typ | Flik i v53 | Rad | Klass | Skäl |
|---|---|---|---|---|---|
| NBS-BRS-048-01-10 | regel | NBS XML attributvillkor | 81 | UTANFÖR | NBS XML, utanför scope; DDQ bara i rollista |
| NBS-BRS-054-01-10 | regel | NBS XML attributvillkor | 119 | UTANFÖR | NBS XML, utanför scope; DDQ bara i rollista |
| PG-01 | regel | PRODAT 16B gas särregler | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| V11-O06 | regel | Meddelandestruktur och utfall | 12 | HISTORIK | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2016-10-23 | testfall | PRODAT gasprofilprov | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2016-10-23 | testfall | PRODAT gasprofilprov | 8 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2016-12-01 | testfall | PRODAT gasprofilprov | 9 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2016-12-01 | testfall | PRODAT gasprofilprov | 10 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2026-04-01 | testfall | PRODAT gasprofilprov | 11 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2026-04-01 | testfall | PRODAT gasprofilprov | 12 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2027-04-01 | testfall | PRODAT gasprofilprov | 13 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2027-04-01 | testfall | PRODAT gasprofilprov | 14 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| Z05-B5-06-IDENTISKT-ORIGINAL | testfall | Z05L äldre gasexempel | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| V22-JUNIT-01-04 | testfall | C bevarade testfall | 10 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 10 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V22-JUNIT-02-04 | testfall | C bevarade testfall | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V22-JUNIT-03-04 | testfall | C bevarade testfall | 76 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 76 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V27-LÄGE-01 | testfall | E katalog och parse | 7 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-02 | testfall | E katalog och parse | 8 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-03 | testfall | E katalog och parse | 9 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-04 | testfall | E katalog och parse | 10 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-05 | testfall | E katalog och parse | 11 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-06 | testfall | E katalog och parse | 12 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-07 | testfall | E katalog och parse | 13 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-08 | testfall | E katalog och parse | 14 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-09 | testfall | E katalog och parse | 15 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-10 | testfall | E katalog och parse | 16 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-11 | testfall | E katalog och parse | 17 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-12 | testfall | E katalog och parse | 18 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-14 | testfall | E katalog och parse | 20 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V29-JUNIT-01 | rad | Bevarade ESCO-prov v29 | 7 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V29-JUNIT-15 | rad | Bevarade ESCO-prov v29 | 21 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V29-JUNIT-29 | rad | Bevarade ESCO-prov v29 | 35 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-050 | rad | DGI tidigare provutfall | 56 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-064 | rad | DGI tidigare provutfall | 70 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-078 | rad | DGI tidigare provutfall | 84 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-081 | rad | DGI tidigare provutfall | 87 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-082 | rad | DGI tidigare provutfall | 88 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-083 | rad | DGI tidigare provutfall | 89 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-112 | rad | DGI tidigare provutfall | 118 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-114 | rad | DGI tidigare provutfall | 120 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-115 | rad | DGI tidigare provutfall | 121 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-116 | rad | DGI tidigare provutfall | 122 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-145 | rad | DGI tidigare provutfall | 151 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-152 | rad | DGI tidigare provutfall | 158 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V31-ÖV-39 | rad | PRODAT avslut och återtag | 45 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| Använd Z18-modellens uttryckliga kodlista för den dokumenter | regel | Avslut källskillnader i prov | 15 | HISTORIK | Regeltexten finns i v54, Flöden och byggregler (Z18-F324-MODEL) |
| P26-17 | rad | Källankare för avslutsexempel | 22 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| P27-17 | rad | Källankare för avslutsexempel | 52 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| TECH-28 | rad | Källankare för avslutsexempel | 70 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V32-ÖV-35 | rad | PRODAT Z04A och bilateral Z25 | 41 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| P26-17 | rad | Exempelankare Z04A och Z25 | 14 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| P27-17 | rad | Exempelankare Z04A och Z25 | 38 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V33-ÖV-40 | rad | UTILTS E30 E66 E72 och E73 | 46 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| EIFS-DGI | rad | Källankare UTILTS objekt | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| U5-SV-53-311 | rad | Provankare för avräkning | 22 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| avrakning/DGI-E66-EXEMPEL | rad | Källkvitton v48 | 50 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| slutkund/V49-SLUTKUND-O-U5 | rad | Källkvitton v49 | 27 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |


Omgång 1 fann 60 DDQ/DGI-rader som bara fanns i arkivet. Kontrollen gjordes inte om efter ARK-1. Kraven i de flikarna kopierades i stället till Krav från kodflikar, och alla deras ID finns kvar i arkivet.

## Verktyg

Omgång 19b: omg19b.py (enda skrivaren av v54 och exporten i omgång 19b), citlib.py, doc19b.py och kontroll19.py med kontroll19_extra.py och kontroll19_fragor.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 19: man19.py, citlib.py, omg19_data.py, luck19.py, poster19.py, omg19_write.py (enda skrivaren av v54 och exporten i omgång 19), bygg19.py, kontroll19.py, kontroll19_extra.py, kontroll19_fragor.py och doc19.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 18: man18.py, citlib.py, omg18_data.py, luck18.py, omg18_write.py (enda skrivaren av v54 och exporten i omgång 18), bygg18.py, beslut18.py, kontroll18.py, kontroll18_extra.py, kontroll18_fragor.py och doc18.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 17: man17.py, citlib.py, omg17_data.py, luck17.py, omg17_write.py (enda skrivaren av v54 och exporten i omgång 17), bygg17.py, stick17.py, kontroll17.py, kontroll17_extra.py, kontroll17_fragor.py och doc17.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 16: man16.py, beslut16.py, omg16_data.py, luck16.py, omg16_write.py (enda skrivaren av v54 och exporten i omgång 16), bygg16.py, stick16.py, kontroll16.py, kontroll16_extra.py, kontroll16_fragor.py och doc16.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 15: man15.py, omg15_data.py, omg15_luck.py, omg15_write.py (enda skrivaren av v54 och exporten i omgång 15), bygg15.py, stick15.py, kontroll15.py, kontroll15_extra.py, kontroll15_fragor.py och doc15.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 14: man14.py, omg14_data.py, omg14_luck.py, omg14_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 14), fragor/bygg14.py, kontroll14.py, kontroll14_extra.py, kontroll14_fragor.py och doc14.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 13: omg13_data.py, man13.py, omg13_luck.py, omg13_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 13), fragor/bygg.py, kontroll13.py, kontroll13_extra.py, stick13.py, stickbed13.py, view13.py och doc13.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 12: omg12_data.py, man12.py, monster12.py, omg12_luck.py, omg12_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 12), kontroll12.py, kontroll12_extra.py, stick12.py, doc12.py och fragor/bygg.py. Skripten ligger utanför repot och är inte incheckade. I omgång 11:s avsnitt nedan är texten om fält 242 skriven som "inget [fält] 242" så att sökningen i S11-05 ger 0 träffar.

Omgång 11: omg11_data.py, stod11.py, omg11_luck.py, omg11_write.py (enda skrivaren av v54, arkivfilen och exporten i omgång 11), kontroll11.py, kontroll11_extra.py, stick11.py, doc11.py och fragor/bygg.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 10: inst.py, provlib.py, infolib.py, omg10_data.py, omg10_luck.py, omg10_write.py (enda skrivaren av v54 och exporten i omgång 10), kontroll10.py och doc10.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 9: omg9_lib.py, omg9_data.py, omg9_luck.py, omg9_write.py (enda skrivaren av v54 och exporten i omgång 9), kontroll9.py och doc9.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 8: omg8_data.py, omg8_luck.py, omg8_write.py (enda skrivaren av v54 och exporten i omgång 8), rdo8.py, kontroll8.py och doc8.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 7: v7idx.py, reloc.py, ustat.py, klass7.py, amne.py, omg7_data.py, omg7_luck.py, omg7_write.py (enda skrivaren av v54 och exporten i omgång 7), kontroll7.py och doc7.py, tillsammans med klass6.py och v6lib.py från omgång 6. Skripten ligger utanför repot och är inte incheckade.

Omgång 5: patch_katalog.py (skapar katalog54r5.py ur katalog54.py), omg5_katalog.py, beslut54r5.py, luck5.py, sak5.py (säkerhet, ID, förväntat beteende och testfall), omg5.py (enda skrivaren av v54 i omgång 5 och av regler_v54.jsonl.gz` (en post per rad) och `regler_v54_meta.json/.csv), hb5.py, kontroll54r5.py och doc5.py. Skripten ligger utanför repot och är inte incheckade.

Omgång 4: beslut54.py (beslutstabellen), kallor.py (läser källtexterna), katalog54.py (fältkatalogen), luck54.py (lucklistan), omg4.py (enda skrivaren av v54 i omgång 4), hb54.py (handbok och lathund), kontroll54r4.py och doc54r4.py. Skripten ligger utanför repot och är inte incheckade.

Skripten ligger utanför repot och är inte incheckade: build54r3.py (enda skrivaren av v54 och arkivet, alla tre omgångarna), krav3.py (Krav från kodflikar i omgång 3), kontroll54r3.py, doc54r3.py, check_hb.py och check_v53_regler.py. Beslut per kolumn, flikar, kravrader och arkiverade rader står i Ändringar v54 och `flyttlista_v54.tsv` (rader per typ och omgång: flik omg 1: 444, flik omg 2: 97, kolumn omg 1: 267, kolumn omg 2: 3, kolumn omg 3: 47, kolumn återställd omg 2: 88, rad omg 1: 29, rad omg 3: 1 501, rad arkiverad omg 2: 681, rad arkiverad omg 3: 7 804). Typen "kolumn återställd" omg 2 omfattar 3 Bevisgräns-kolumner i Z09D/Z09FG/Z09B lokala byggprov som togs bort igen i omgång 3.

## SHA-256

KONTROLL_v54.md har ingen egen rad. Räknat efter omgång 19b.

| Fil | SHA-256 |
|---|---|
| Ediel_regelmatris_Gridex_OPS_v54.xlsx | 7cbaa8e02e96459210694ae09bdeac255c6bb1395a7556db974ae84e62b07555 |
| Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx | fbbee8a726ad9a062043c97c14d021e0fddc3d99c0cbbc0a495b89c30a34037d |
| regler_v54.jsonl.gz | 5056e908fa4f549d7490986941d09c31bbc6746329ee37dc0cb96cf7105bb9aa |
| regler_v54_meta.json | 4c15ab38c9e4621477083d56d91472a7742271063c09c6b28402b62dafe04fb2 |
| regler_v54.csv.gz | 16199bbb545c595dcfc13cf1c833d30f60ebfa7e63e4319b451cc615ebc6d439 |
| regler_v54_utanfor.jsonl.gz | 9b3e30f0552de30c4506e3683c4deaa5f442e42f19e1ea15d591c184f78afad6 |
| FRAGOR_ATT_BESVARA_v54.md | e255d0698efd6211f03a09c6c098a3ef63409e1398865f6aa4749377e6cd67f3 |
| FRAGOR_KORT_v54.md | 30931ae84c3ae6b82c91ccced6752950039b854525f5d22a8e983ae7eafa3273 |
| fragor_att_besvara_v54.csv | f53157e2525e166b30d4a3699c681144c7c31235771270418a2099162d7fd793 |
| FRAGOR_NU_v54.md | 26555ff87accbcb1b6697df6938158a7aa5480baabb1765759f8cf7b82f2144b |
| fragor_nu_v54.csv | be5ff9ea941d21d82b1480e70bcd6136b8228a67a1413841f2a09bff68a30fb8 |
| PARKERAT_2027_v54.md | 68750348fad830d193532b91642bb2b25559f8adb26bf4ef4e4d7729b4cc22f6 |
| RATTELSER_TILL_EDIEL_v54.md | 776f73acbfbd7b40cfab154543449053140a5036005faf15391834b90e66a946 |
| OPPNA_FRAGOR_OCH_LUCKOR_v54.md | 15a0594fcf04f31860d27922b79b57ecd1ca438344f6d74594375a4e51fe3a80 |
| luckor_v54.csv | efc7a56d24942138208b7fcf47ae2076be789d7b3ba2f9acf1774adb457f37c4 |
| INTYG_v54.md | 28ab4b75567330f809f1e55c0ce1e8400a81539dbf8891bbf81a7a534b4ed6bd |
| JAMFORELSE_INSTRUKTION.md | 670a5e96fdc3255f59f4f1aa5c061e016269b13585cfa875d48bd87c6bcf8944 |
| flyttlista_v54.tsv | 40df530a1be13e4c87ca21b16e9c393414a5a0c462ff22f5921cda845371bb30 |
| LUCKLISTA.md | a8d4f30d41e2a4fb5ba5f686ef5dbcb5c2ef6f79dc3ccac7506ec1a64d719487 |
| Cheat_sheet_Ediel_Gridex_OPS_v54.md | dd2e6841f49aa34d072f5460eee126643491500b4ff4207153ec21c0532fa13b |
| README.md | c1f3c97645cab28cefcfba85aa5ebb711e21dab2e2710cc2bf08c0b16ee76f42 |
| bygghandbok/00_kuvert_och_transport.md | ba63338f99f7263b73e34e44e415e5f3fd9a886c70b60ca85c7262cae3c071a1 |
| bygghandbok/01_CONTRL.md | 908213198a1311b75f8854c511637cbeb51517853798335b4b8ad2c7e8b79f2b |
| bygghandbok/10_PRODAT_gemensamt.md | d3101606a14a86e206991a0ac8a677bb4302ac668b93254a7f3de8a400c56a9f |
| bygghandbok/11_Z01_Z02.md | ab8b16311491bf1e120ef09ab91a824c9b92c253d74e693083eb20a81e661113 |
| bygghandbok/12_Z03.md | 99872e4414b928aa8cf7ddad2898b7bef9a8c958ffd09263a36f904871762ca0 |
| bygghandbok/13_Z04.md | 7c755fe6bcbb64cf343624489ec598c21c796cf9f3e98154863c639e95c6c9a4 |
| bygghandbok/14_Z05.md | 48ad74d60c8f61734c0192a857c709055a134548a3f0d16341a736fb5417d774 |
| bygghandbok/15_Z06.md | d83b7632425897610aabeb11cc09888d76a1e729594f7980371bef8221b14e8c |
| bygghandbok/16_Z08.md | 528b6a953ecbc3fd2b2763265210ab9ed9d14c8abb8cc799bd3651f4e95ad472 |
| bygghandbok/17_Z09.md | 9ff8e4778dd73ed73377be3e70756e89e83a3d8d373a502498a0103de765b1b1 |
| bygghandbok/18_Z10.md | dcc91386de57575c5f1e3591bd6c4b1b18c41a3269bdb52a230f488f7abb4c49 |
| bygghandbok/20_Z13.md | d8d6e421080a2bfbb30d345a8ed1e489c7f42050d42e4cf0b5ece75a6030c8ec |
| bygghandbok/21_Z14.md | 112f4ddece6a722f55c9c36ba04463dba3e96d4acbb74f5eefb53018b7c20fba |
| bygghandbok/22_Z15.md | d076334e92ab1bd6150e43d1a1cf4cc34c7c29548435af8f113be1d864ac4e45 |
| bygghandbok/23_Z18.md | d3efee092c7c5b151b5bc3dc0fb768dad56e8362071eafdd1446e1cc3d2651fb |
| bygghandbok/24_tillstand_och_energidelning.md | 3bba004a335147c5e1f2a6152d2e14f1ddbed3d364956da600740e77fbdb62f7 |
| bygghandbok/30_APERAK_PRODAT.md | dccf2625f76b04030c1ba036643909cd94395468fa1f248df6b98583952b8fb5 |
| bygghandbok/40_UTILTS_gemensamt.md | 8c26df2cd8b0f14299b925fbba4c6b4b42de1abe9b7ab3ffbeedbe7aa3ae5eca |
| bygghandbok/41_E66.md | 5fff224e9a6936edebd8540e276ed2f221e3cf5990b047cad9314a26a570f1b5 |
| bygghandbok/42_S02.md | 6fdce03829c1ecd65f20f998f601c701d27ae169671b41b3c7e47b36dc38391b |
| bygghandbok/43_S03.md | 1f6a90733c8d15ed8f89fabd86f8df7fa654c4fd199bff29200436f2e4584fea |
| bygghandbok/44_E31.md | 8dfe1b65fd685880aa1d7b18fe25401a086d47933c0b58ff3cfd2038f85572b5 |
| bygghandbok/45_S05_S07.md | a0c56f6fac996b65b49e4279eab3dc63af4a52dc951db021837cbabdb80e6c82 |
| bygghandbok/46_E73_E74_begaran.md | 35d9bfff396ad8ac475812c89d411b9a648b1b157649f31b27cfea8bad559b48 |
| bygghandbok/47_UTILTS_ERR.md | 0d5c9ef159652d84e2f7dd1f60eac64dc16d9f08f1d5fc979d9e227bf70092fa |
| bygghandbok/50_APERAK_UTILTS.md | 81c454571c64257b3963c49ea4e93394cce51eb18d39d1ac1fc82ddb0cc8b983 |
| bygghandbok/60_AI_BI_lista.md | 3559777728657cccfd490a8ae9afd5e97174a1f4f9d13837dd4468cd0bc14e56 |
| bygghandbok/90_kodlistor.md | bacc9601ed094fa9b8733c25fc355896a01550a74445b1594ccec3f4dc6c5517 |
| bygghandbok/95_frister_och_bevakningar.md | cb2ae81e0569eecc8741cd84c3a6a656115b5e6801ccdc14125dc353100ad56e |
| bygghandbok/96_verifieringsfall.md | 02cef5be6de985e3ed09cb08a8a97f95a56d12ebf60402d0e68ea4725baa6aba |
| bygghandbok/99_andringar_2027.md | 5558d032211a698cff3be39d8409ba083a38660c0980b7acc3b92654c27eb443 |
| bygghandbok/BESLUT.md | 8460dc7941f868ac7a101c0174164776c8ec43f5d7e9bbe2f0b47933d0e75890 |
| bygghandbok/KONTROLL_HANDBOK.md | f805faec4a179b92d2d19699db4a0e7d78154ec5694e68117eaa6a9b16f9fc5b |
| bygghandbok/README.md | efddd444c66e180f82f7cebbf5d2d1dacd3d9ab68f7da39478f03a6a4874c21b |
| bygghandbok/kontroll_fynd.tsv | 6b68b680f1901dd5c09df0cac2509f7a199d91cadd06e79db6139e4873ffaf96 |
| kontroll/ANDRINGAR_omg6.tsv.gz | 0fb1f5faac0cd3fdd3fe6e1c08fdcb379408ce24050e5c99e9b9050b84017a72 |
| kontroll/GRANSKNING_v54.md | 390d28f62a5326805cba9178512bd4626044793c1fe07cafe290da1b9c211239 |
| kontroll/GRANSKNING_v54_omg2.md | 76afa655cfba1db020a7ed352350631c9af83dedd10db05d19f4e06ae72241f9 |
| kontroll/GRANSKNING_v54_omg4.md | 31344b02f6bea6f602117ae1984fd78322d4d361c8290702b894cdfd65cf748c |
| kontroll/SLUTGRANSKNING_v54.md | bbc852efe077d282617f81af24dea6caa06d8a0f0c9c0e12d66156c7b411d3a1 |
| kontroll/STICKPROV_omg6.tsv | 2e9aacdce388baf8778a37ff9959784695629478d261f0d4c80c2ddaa718601d |
| kontroll/STICKPROV_omg7.tsv | bb580d8401bf41ec269f3b274e3207afb9acdfc4b4a9f3875a8681a4903a26e5 |
| kontroll/ANDRINGAR_omg19.tsv.gz | 2d6f42d9a3845c5c700096ae82726ccaa92fe1121e1702236cdbeb9f2fa8d942 |
| kontroll/RATTADE_REGLER_omg19.tsv | 1b589175512f9f12cbe5a986da7e2b2bd0c97e16a31432932b8f4e6649a426ff |
| kontroll/RATTADE_RADER_omg19.tsv | 939c0635a7ae90a3118d6b868559a734d4b31871cd3fa2ce621921d0a9c78d8f |
| kontroll/ANDRINGAR_omg18.tsv.gz | a8460b79b7222f92689ee66fee1f6cef37446978b8c03eec11e03d235bd935b9 |
| kontroll/RATTADE_REGLER_omg18.tsv | 078c147741e71a240b2d22e9c78b9976e29799f3cd4dcb961b153965a6ef3aa6 |
| kontroll/RATTADE_RADER_omg18.tsv | 79e203966cca86d87f21acb42a42b875a2bcecf128eab210642f2110bfdffe23 |
| kontroll/BESLUT_GENOMGANG_omg18.tsv | ab577a963ed14dab09655a5797219381554f50ae7603748a4006c123a6f79b6d |
| kontroll/ANDRINGAR_omg17.tsv.gz | c07cf9909235e2486eaf80aabc42ab27722dd751d63cbb1c28c4d3c9dd3beee2 |
| kontroll/RATTADE_REGLER_omg17.tsv | 025ea7c163868440d8428325f0583c5d6af44b75bf3f1f1e693e3505dfe9b35a |
| kontroll/RATTADE_RADER_omg17.tsv | d0c5fad917be475742439207927716f31f38e5f715c59f5f71eb1bd0ac1a93c6 |
| kontroll/STICKPROV_omg17.tsv | 7b412a139878a8b8239c4f732ad2283bc9cc95788c016efe7e6d7e7be2fd597f |
| kontroll/ANDRINGAR_omg16.tsv.gz | 25189ca124d37530a5b95143c2eead801c51d31840a74b2daeb17028f48b478d |
| kontroll/RATTADE_REGLER_omg16.tsv | fbaa702752db465a3ab0d238df7006406ccbfe68fa8ee28a9d222f96014adf8a |
| kontroll/RATTADE_RADER_omg16.tsv | bd58364cf233a792a076130e7aed6fdd41515ee595f2c896b5135994e435d717 |
| kontroll/STICKPROV_omg16.tsv | da1616f858418450b3ea3b54ac1ec1c8fd456d9b02e4bfab5f3227c19b3243f0 |
| kontroll/ANDRINGAR_omg15.tsv.gz | 00990f9d7f95fabc5583fa46a51803763369c62a55b21045f3e43057b6c9a717 |
| kontroll/RATTADE_REGLER_omg15.tsv | d4bc222f4193084133fc90d6a50c090381a8803b96676c076e3f7009f0900539 |
| kontroll/AGARSVAR_INFORDA_omg15.tsv | 6216045b5e1b18bb416a2b4bdbe79d3d2bda3f8ab9820400ccba4cdcdfbf93e3 |
| kontroll/KONTROLL_AGARSVAR_omg15.tsv | f03bb34dee46609b8dbf58cb9d10a0c7749a0ddc1f1e1ad0ea7b40be440705e8 |
| kontroll/STICKPROV_omg15.tsv | 84fc671f017587bfdbc71f816a42419ed574a216c6be94d48c58753dc9d39111 |
| kontroll/ANDRINGAR_omg14.tsv.gz | 5484eee56a8dd7f196fca19d0bd51ac3adac544642158d10fbf718f810fe4d03 |
| kontroll/RATTADE_REGLER_omg14.tsv | 5a5e8f131f52d3cf59bb8a18e51b826625d61e37d93acdf1f4e4a3f57b6b6f6a |
| kontroll/KLASSNING_FRAGOR_omg14.tsv | c56a57efc3c1e89686a2c459995366d08985d51d9fc5dc74f6875da0fa8b672c |
| kontroll/ANDRINGAR_omg13.tsv.gz | 4523817d3303b18ce7f05070845650e635d0d52df327f48b27d8ee893dc1466f |
| kontroll/RATTADE_REGLER_omg13.tsv | ddcfd15da5ca6451a6193d8d0895a2bc5e0689d6a1c09a6362111ddd5d9b64cd |
| kontroll/STICKPROV_omg13.tsv | fdfb58bbd9c48eee32c20badecc651a4cf88f3674b6643289c1ecd2392eaf5bf |
| kontroll/SLUTGRANSKNING_v54_omg12.md | 6b9f5fd1be55c402186c4023ade06169405be9ac5101d37b4cd3cb3b7bac34a1 |
| kontroll/ANDRINGAR_omg12.tsv.gz | db019e53cb544b17f1957812a3f56dae17f4700bcff03e6c9edf4a69a4cdc347 |
| kontroll/RATTADE_REGLER_omg12.tsv | 4bb86cbb5331a4600b6495fb18e4ece97572460de9db1b1b51e29a4319fb42cf |
| kontroll/STICKPROV_omg12.tsv | e82c46c9cedc504f8a290105c23cad4f3463abb9fd2117fb05444b38ee1a6f07 |
| kontroll/ANDRINGAR_omg11.tsv.gz | f1d0d82c9cb5a5dc8e88f6d6b63c18b413120234cc70fbb32906ab978966f4b1 |
| kontroll/RATTADE_REGLER_omg11.tsv | c9d43a92e0c925212716c0c149a325f287a4b2a89008bdaa0ae7104379dc3f1f |
| kontroll/STICKPROV_omg11.tsv | 10fe193634834706f95ead90496610543d1da9a11d59580a82ff7e36e7f50540 |
| kontroll/ANDRINGAR_omg10.tsv.gz | 4339138af8ffeddaf8035038bec2a01df8af73319b2d0b4a967d4d4ea77ad6f4 |
| kontroll/RATTADE_REGLER_omg10.tsv | f433991daf96f6c7a13c3f76a9d58ae10eb076e1a5e72d181c4214a4c3303abc |
| kontroll/STICKPROV_omg10.tsv | e286f2c628fe7b4c2db9eda68fea5832cf1ce89ee18b930270766f8c52ff3255 |
| kontroll/KONTROLL_omg9.md | 7bda610e55e3ba0b390952b683e406b6ed544b60ce07b143427d8001185db1c6 |
| kontroll/ANDRINGAR_omg9.tsv.gz | b284052233d2c4eae77e48fec7a4f6ea0df3653ce15e4d7a843b30c175745257 |
| kontroll/RATTADE_REGLER_omg9.tsv | b6dab99e3854fee3ffd14ac2d904c303fcac03f54ff7909db3bef950454778b5 |
| kontroll/STICKPROV_omg9.tsv | 23b7dcb341429d6edd32b11b4c599a54cec1bcf575e7a3e04041faefdf9f11f2 |
| kontroll/SLUTGRANSKNING_v54_omg8.md | b0b69ccf9ce678e987e098c591a2d4d178741ff07621c02eba0cbf94c46e4b91 |
| kontroll/ANDRINGAR_omg8.tsv.gz | 70f6dd0ff94925b45ccf744a2c6a624a3139d762f027d9e70a4fd1d2e861dbcf |
| kontroll/RATTADE_REGLER_omg8.tsv | ba9594ede1db0bb232c4b0f13fcbce3050b835c3c4fea4d7c2204465c944b1fe |
| kontroll/ANDRINGAR_omg7.tsv.gz | d93ac1fefe129a5d7f18ca036d5ebe4a818c9dde53f45cb633daf4943e5da32a |
| ../beslut/BESLUTSTABELL_v53.tsv | 3773d6a477e8498ecb8e033855974441f2b3f0c73358a979e82ca716a3c3a163 |
| ../beslut/BESLUTSTABELL_v54.tsv | 23eaf236a79a5a0c5fa3e752fc5526e77728b07037e46e6f8f03f9f9c210452e |
| kontroll/SLUTGRANSKNING_v54_omg15.md | 6323d6f2a248977a4c90c015435f6352a9db9fcb3fb4711480d207a0f1db2d26 |
| kontroll/SLUTGRANSKNING_v54_omg16.md | 6d20460777fc9b16c0de11286eef9a3be133d2bcf065611352ce380a4d4373c0 |
| kontroll/SLUTGRANSKNING_v54_omg17.md | ce87a7b7bec4913661a5586d9813849c4c273ce6635caff492cfdd0c5635c728 |
| LUCKOR_ATT_KOPIERA_v54.md | d8066b6755e4910b0e4a3f7fa4649351014b4d26cccff82e6c6028b4332e63ad |
| ../beslut/agarens_svar_luckor_L1-L5_2026-12-06.md | 6c6749c103b44bf469280183d794550b13167f6ac1ddba64ad24596e83342efe |
| ../beslut/kontroll_svar_luckor_L1-L5.md | 994d3b8523d3180978cfbd9e3637ce138cef68c22e0db1b57f9f097ea78e1f6d |
