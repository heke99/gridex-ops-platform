# Kontroll v54

Källa: `../regelmatris-v53/Ediel_regelmatris_Gridex_OPS_v53.xlsx` (oförändrad, SHA-256 51822f9be14fabf8290ad57ff45325cb8ed5bb1e705ca270cc41b228b7622aaf).

v54 är byggd i tre omgångar från v53. Omgång 1 rensade v53 till byggflikar. Omgång 2 rättar fynden i `kontroll/GRANSKNING_v54.md`. Omgång 3 rättar fynden i `kontroll/GRANSKNING_v54_omg2.md`. Båda filerna byggs om från v53 med samma skript (build54r3.py), så alla tre omgångarna ligger i samma resultat. Fliken **Ändringar v54** har kolumnen Omgång (14 778 poster, varav 1 169 i omgång 2 och 7 869 i omgång 3).

## Flikar före och efter

| Fil | Antal flikar |
|---|---|
| v53 | 1 019 |
| v54 | 482 (481 byggflikar, varav den nya Krav från kodflikar, och Ändringar v54) |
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

## Kontrollutfall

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

Skripten ligger utanför repot och är inte incheckade: build54r3.py (enda skrivaren av v54 och arkivet, alla tre omgångarna), krav3.py (Krav från kodflikar i omgång 3), kontroll54r3.py, doc54r3.py, check_hb.py och check_v53_regler.py. Beslut per kolumn, flikar, kravrader och arkiverade rader står i Ändringar v54 och `flyttlista_v54.tsv` (rader per typ och omgång: flik omg 1: 444, flik omg 2: 97, kolumn omg 1: 267, kolumn omg 2: 3, kolumn omg 3: 47, kolumn återställd omg 2: 88, rad omg 1: 29, rad omg 3: 1 501, rad arkiverad omg 2: 681, rad arkiverad omg 3: 7 804). Typen "kolumn återställd" omg 2 omfattar 3 Bevisgräns-kolumner i Z09D/Z09FG/Z09B lokala byggprov som togs bort igen i omgång 3.

## SHA-256

| Fil | SHA-256 |
|---|---|
| Ediel_regelmatris_Gridex_OPS_v54.xlsx | 5b661c1118a29b04cc7ccb557d4921875aee967acbb8e743349b8ebd088f787b |
| Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx | bf0cc02ba00cf8f1048acb6451acca9e288a494b5c00ec817e5e841f9b189ff7 |
| flyttlista_v54.tsv | 3b022aefe7b7fb2ad517c5a5784b65aaa03ca5e943590402c910bdd003f3104b |
| Cheat_sheet_Ediel_Gridex_OPS_v54.md | 273b01a55cb735009de072b01f0752c146b89061d21650f1fb0b3500b2c354aa |
| README.md | af53c47d04763ad58d7e1890e93ad9e8c1ea981b3b3ec6dacb3ee0129e19319a |
| bygghandbok/00_kuvert_och_transport.md | 891c395b42f446451a6eec68c2a630fa5a307a7ebc74fdc143c3e0c28fe217c5 |
| bygghandbok/01_CONTRL.md | 3dca42e637a7687b3c4ee4e02125420694647967a1283c1196d971cf6326772a |
| bygghandbok/10_PRODAT_gemensamt.md | 397da0ac697dc7901505488b55b7e5817cdf9db9bc33b81621b67f80979a1c30 |
| bygghandbok/11_Z01_Z02.md | ab8b16311491bf1e120ef09ab91a824c9b92c253d74e693083eb20a81e661113 |
| bygghandbok/12_Z03.md | 628b1dcc974cd37380f35be06a6a77d71a6d38b6fc987db11d02276ef9079d0a |
| bygghandbok/13_Z04.md | ea771c4937dc8462680d81086458a69aa10dce9e9d86716e72e85307adfe609d |
| bygghandbok/14_Z05.md | f8867149b7f75c1014273fd6d4087a03470efff6d0251ab99fe695f4566e4bbd |
| bygghandbok/15_Z06.md | d83b7632425897610aabeb11cc09888d76a1e729594f7980371bef8221b14e8c |
| bygghandbok/16_Z08.md | 86b862a4d0240e019fb13f657cdf7b6bf0dbd4a241d5de7df8a2dd2ea9b63f82 |
| bygghandbok/17_Z09.md | aab91789fbaed395c2a26ea567c8f6e33523cfa54a27275d3fad59530b3bd0e9 |
| bygghandbok/18_Z10.md | dcc91386de57575c5f1e3591bd6c4b1b18c41a3269bdb52a230f488f7abb4c49 |
| bygghandbok/20_Z13.md | 1d0a9d9d0e26daa24ec080dc46b816f226abcb4e8f215fcf88dc4f577ee51b10 |
| bygghandbok/21_Z14.md | 40e6f065bc0383b9793aad8a2aa0974bbfe32230561f9a77da1e29411ac0a8d0 |
| bygghandbok/22_Z15.md | 73faf7469e6cbeb0d3f26b4b526199cc3c68c7953a5210012db10a63e49c0f3e |
| bygghandbok/23_Z18.md | b2a8726bffd91ed58121a4d78747b1372781b32b99f0ecc845d0b084254d6e39 |
| bygghandbok/24_tillstand_och_energidelning.md | 2828dddaa302233a065314e48d08cd204ed4d0117f70866c626a1c52564b68f2 |
| bygghandbok/30_APERAK_PRODAT.md | 8144669d8ecdf1c237c1a1db9dd12506a293d0eda7c2102f17d588e6563a6a93 |
| bygghandbok/40_UTILTS_gemensamt.md | 89adf7d33d43958c918b63701e873304c607b9da99ca2b79119d6233cb3b0b5b |
| bygghandbok/41_E66.md | 53bf5112fcebab92f34d9d3148a7be5ae472a2b5cd309bb9e2d113de6536079c |
| bygghandbok/42_S02.md | 6e2bbaaf812b83cd3d53e96a8d06b2523096918e836e300e203f4c68e5e05042 |
| bygghandbok/43_S03.md | 1f6a90733c8d15ed8f89fabd86f8df7fa654c4fd199bff29200436f2e4584fea |
| bygghandbok/44_E31.md | 8dfe1b65fd685880aa1d7b18fe25401a086d47933c0b58ff3cfd2038f85572b5 |
| bygghandbok/45_S05_S07.md | a0c56f6fac996b65b49e4279eab3dc63af4a52dc951db021837cbabdb80e6c82 |
| bygghandbok/46_E73_E74_begaran.md | 35d9bfff396ad8ac475812c89d411b9a648b1b157649f31b27cfea8bad559b48 |
| bygghandbok/47_UTILTS_ERR.md | 0d5c9ef159652d84e2f7dd1f60eac64dc16d9f08f1d5fc979d9e227bf70092fa |
| bygghandbok/50_APERAK_UTILTS.md | 563de4327892f4091953979cb08c83c11d01d4007c1859f3c34887f47c0efacf |
| bygghandbok/60_AI_BI_lista.md | 3559777728657cccfd490a8ae9afd5e97174a1f4f9d13837dd4468cd0bc14e56 |
| bygghandbok/90_kodlistor.md | 481d20e0aaffffcefdccb94939dd6e773b66eb373a680b8d1ed7b81ee7bacc20 |
| bygghandbok/95_frister_och_bevakningar.md | 8b9d971a965539fcb0698f87b370b9b33ab372ceb95a3383cadc61b3f40f9687 |
| bygghandbok/96_verifieringsfall.md | 174828a612c98f7ea079558f6f0cd20b9c8b118a415145592f90533562462a3e |
| bygghandbok/99_andringar_2027.md | c1a6dc5e847573d43bfa2ad4342a137efb27a915159a69b5052c9ea9ba56b1e7 |
| bygghandbok/BESLUT.md | f833af44fce42352ea2eb86e35ece9d5a17665226e93f16f8f3a8bb6b660f22f |
| bygghandbok/KONTROLL_HANDBOK.md | 32b6180a096fd3936a76de677a7e3514082c961adee579b4f1d40e4a9da871b9 |
| bygghandbok/README.md | 02f88ee1935e7027f8e7f263d4a8f9a5bdb3ce364d10b1eefd23319d4f6779d9 |
| bygghandbok/kontroll_fynd.tsv | 6b68b680f1901dd5c09df0cac2509f7a199d91cadd06e79db6139e4873ffaf96 |
| kontroll/GRANSKNING_v54.md | 390d28f62a5326805cba9178512bd4626044793c1fe07cafe290da1b9c211239 |
| kontroll/GRANSKNING_v54_omg2.md | 76afa655cfba1db020a7ed352350631c9af83dedd10db05d19f4e06ae72241f9 |
