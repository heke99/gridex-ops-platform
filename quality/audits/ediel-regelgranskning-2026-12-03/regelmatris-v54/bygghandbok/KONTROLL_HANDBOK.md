Källa: kontrollens fynd `hbkontroll/fynd.tsv` (111 rader) och `hbkontroll/rapport.md`; regelmatris v52 (v52d); P 26.A rev 4, P 27.A rev 1, U 25.A rev 5, EIFS 2025:1, Elmarknadshandboken 26B, tidsserieproduktlistan 2026-09-28. Läge 2026-12-05.

# Kontroll av bygghandboken

## 0. Omgång 7 (2026-12-05): svaren på de 38 frågorna

### 0.1 Vad som ändrats

Underlag: `../../beslut/kontroll_svar_38.tsv`, `../../beslut/granskning_svar_38.md`, `../../beslut/kontroll_svar_v4_38v2.md`, svaren `../../beslut/svar_38_fragor_2026-12-05_v2.md` och `../../beslut/svar_2026-12-05_v4.md`, och de slutliga frågorna i `../../beslut/BREV_slutliga_fragor.md`. Beslutstabellen har nu 152 poster: 111 beslutade och 41 tillfälliga driftval med öppen fråga. Ingen post har längre statusen "uppgift saknas".

* **Stängt genom härledning (status Beslutat, märkt "härlett"):** Svk3 och D10 (314: BGM 27 med 42/314 vid lucka, fel ordning eller annat startvärde än 1, och 41/314 när värdet saknas), Svk7 och E28 (42/227 i samma form som TGT 4.3.5, utom Z03LK vid inflytt), Svk8 och E27 (42/242), Svk13 och R2-VERSION (BGM 27 med 42/312; `E2SE6A` godtas 2027-04-01–14), Svk18 (tre veckor till samma veckodag enligt lag 1930:173 1 §; ny Z13 först efter fristen, även efter Z14N A13), Svk20 (Z04 i Z13S, Z04 och 15:806 krävs i Z14S, Z03 tillåten i mottagen begäran), Svk35 (ett certifikat för ombudets adress; certifikat från 2027-01-07 gäller två år) och Ei2 (lag 1930:173 2 § gäller EIFS-frister).
* **Stängt eller smalare genom svaren:** E17 (exakt APERAK för S03 med fel skede), Svk33 och E43 (saknad UNA med Ediels tecken ger 0083=4), Svk22 (CONTRL-nivån), Svk24 (A509 från originalet), Svk4 (Z01 utan 313 avvisas inte), Svk1 (PRODAT-koden härledd, frågan gäller bara UTILTS), Ei6 (EIFS 2025:1 gäller oförändrad) och Q-D-03 (Online Service för 11 kap. 17 §, frågan gäller 14–16 §§).
* **Kapitel:** 00, 01, 10–13, 15, 20, 21, 24, 30, 40, 43, 50, 90, 95, 96 och 99. I 95 är kolumnen Helg nu `ja (Ei2)` för de 24 dagfristerna; Gridex planerar ändå egna sändningar till den oflyttade dagen.
* **96:** nya VF-12 (S03 med fel skede), VF-13 (UNA saknas) och VF-14 (löpnummer 314). GF-04 och GF-08 följer de härledda reglerna. Slutdagen i 21-dagarsgränsen räknas nu hela dagen, och en slutdag på lördag flyttas till måndag.
* **BESLUT.md** är genererad från tabellen. Status "Beslutat (härlett ur källan 2026-12-05)" visar de åtta härledda posterna, och öppna frågor anger brevfrågans nummer.

### 0.2 Kontroll

| Kontroll | Verktyg | Utfall |
|---|---|---|
| EDIFACT-exemplen (UNT/UNZ, referenser, kontrollsiffror, identiteter, sändordning) | `v52work/hbfix/check_hb.py` | 108 utbyten, 3 197 segment; 0 fel före och efter |
| Segmentavslut, UNT/UNZ och v53-regler (E19, E29, E30, E48) | `check_v53_regler.py` | 108 block; 0 fel |
| "Öppen fråga (ID" för en post med status Beslutat, eller för ett ID som saknas i `../oppna_fragor_v53.csv` | sökning i kapitlen | 0 |

Nya exempel i 43 och 96 står som segmentfragment i löptext och tabeller, inte som fullständiga utbyten, och påverkar därför inte räkningarna.

## 0b. Version v53 (2026-12-05): ändringar och kontroll (omgång 6)

### 0.1 Vad som ändrats i v53

Underlag: den slutliga beslutstabellen `../../beslut/BESLUTSTABELL_v53.tsv` (149 poster: 96 beslutade, 52 tillfälliga driftval med öppen fråga, 1 där uppgift saknas), `../oppna_fragor_v53.csv` och svaren version 2 (ED-ANM-01–04, VF-01–VF-11).

* **BESLUT.md ersätter EGNA_BESLUT.md.** En rad per post med ID, gamla nummer, status, regel, källa och testkrav. D14 och E39 respektive D11 och E12 har gemensamt krav-id. `EGNA_BESLUT.md` är borttagen med `git rm`, och alla länkar pekar nu på BESLUT.md. Avsnittet "Öppna frågor och egna beslut" i varje kapitel heter nu "Öppna frågor och beslut" och anger ID per rad. Ingen text "eget beslut" finns kvar utan ID; öppna frågor skrivs "Öppen fråga (<ID>, till …). Tills vidare: …" och stängda "Beslut 2026-12-05 (<ID>)" eller "Enligt källa (<ID>)". Från omgång 4 (v54) har varje kvarvarande öppen fråga en post i lucklistan (`../LUCKLISTA.md` och fliken Lucklista), skriven "Öppen fråga (<ID>, till …; lucklistan L-<ID>)". Frågor om 2027 som saknar svar skrivs "Daterad regel med källa (<ID>)" med lucka L27-01–L27-04 och tas inte med nu.
* **Nytt kapitel [96_verifieringsfall.md](96_verifieringsfall.md):** VF-01–VF-11 och gränsfallen GF-01–GF-15 (L654Q 49,999/50,000/50,001 MW; SG8 999/1 000/99 999/100 000 och SG5 999/1 000; DTM+164 sommar och vinter; 21-dagarsgränsen; Z04L 24 h runt årsskiftet, helg och tidsomställning; 30 minuter; UNB-dubblett dag 29–31; versionsövergången; avdrag vid energidelning; 14 dagar för rättelse; tre vardagar; Z03-marginal; dygnets längd; Z04A 2027-07-01; uppsägning samma dag).
* **Ändrade regler per kapitel (urval):**
  * 00: klartext över TLS och föregående CRL med larm (E53/Svk34, öppen); D12 omsändning; E43/Svk33 UNA; E47 30 dagar; E48 filnamn utan siffror (exemplens filnamn ändrade); 1a2/Svk35 och T Bilaga A.1.4; Svk36 Å/Ä/Ö; Svk15 gasprofil; D6/E54 testväg.
  * 01: D2 CONTRL bara med fastställbar returväg; Svk11 fel grupp; Svk32 testflagga speglas; Svk33 UNA; E11 BGM vid omsändning.
  * 10–18: E1, E2/Svk2 (27 bara när ingen anläggning kan läsas in), E9 korrelationskö och 42/226, E10, D12, Svk3/D10, Svk4, Svk7/E28, Svk8/E27, Svk9, Svk13, Svk5 (Z04A t.o.m. 2027-06-30), E23/Svk38, E46, E49, Svk10, Svk12, Svk40, 1a4, 1a5.
  * 20–24: D11/E12/Svk18 (21 dagar från att Z13 inkom, Z14N A13, F326 avgör), E18–E22, E19 (DTM+164 0000 i normaltid; exemplen i 22 och 23 rättade från `202704302300` till `202705010000`, och DTM+90 i 20 och 21 från `202704112300` till `202704120000`), E29/Svk17 (ERC 41 vid saknad NAD+UD/IT), E30/Svk6, E50 (födelsedatum i Z18), Svk19 (Z24 avslutar inte tillstånd), Svk20, Svk21, nytt avsnitt 24 §5.6 med ED-ANM-01–04 och räkneexemplet.
  * 30: E2–E6, E24 (först sända gäller), D10/Svk3, Svk4, Svk1.
  * 40–47, 50: E7, E8, E13–E17, E33–E38, E40–E42, E44, Svk22–Svk31, SG5 999 / SG8 99 999, 530a i E30/E66/S07, E50/E87 båda godtas, S02 alltid månad och inga negativa värden, 264 sänds och 264a godtas, E36 (E73/E74 till Gridex är fel mottagare, ingen E14).
  * 60: Svk39 (AI-listan kvitteras inte).
  * 90: koder och öppna frågor med ID.
  * 95: Ei2–Ei4, E23, E44, E45, E46, Svk37, J2; nya rader 86–90 för interna bevakningar.
  * 99: Svk37/Ei5, Svk38, Ei6, Svk5, 1a3, 1a4, ED-ANM; datumen 2026-12-31, 2027-01-01, 2027-01-07, 2027-04-01 och 2027-07-01.
  * README: version v53, länkar till BESLUT.md och 96, nya ID-serier i §2.4.

### 0.2 Exempelkontroll v53

| Kontroll | Verktyg | Omfång | Utfall |
|---|---|---|---|
| UNT-räknare, UNZ-räknare, referenser UNH/UNT och UNB/UNZ, UNA, UNOC:3, släpptecken, kontrollsiffror, identiteter, roll och riktning, sändordning SG14/16/17, DTM+178 | `v52work/hbfix/check_hb.py` (samma skript som i v52) | 108 utbyten, 108 meddelanden, 3 197 segment, 102 GSRN, 41 pnr/orgnr, 470 Ediel-id | 0 fel (före ändringarna också 0 fel) |
| Segmentavslut per rad, UNT- och UNZ-räkning (oberoende omräkning) samt v53-regler: dygnsgräns i DTM+164/90/91/92/93 aldrig `2300` (E19, D3), NAD+UD och NAD+IT per LIN i positivt Z14 (E29), ingen E37 i Z18 (E30), filnamn utan siffror (E48) | ny kontroll `check_v53_regler.py` i arbetsytan | 108 block, 39 DTM vid dygnsgräns, 5 positiva Z14-LIN | 0 fel. Mot kopian före ändringarna gav den 6 träffar (2 filnamn, 4 DTM med `2300`), alltså just de exempel som rättats |

Kapitel 96 innehåller bara segmentfragment i tabeller, inga fullständiga utbyten, och påverkar därför inte räkningarna.

### 0.3 Kvar att avgöra

* U §3.8 figur 24 visar SG8 med 999 och SG5 med 99 999 repetitioner enligt EDIFACT-standarden, medan den svenska profilen i §3.9 har det omvända. Beslutet (E42/Svk26) följer den svenska profilen; om en konverterare som kontrollerar mot UNSM-standarden ger negativt CONTRL vid 1 000 SG8 avgörs i systemtestet (96 VF-05, GF-02). Kvittensnivån vid 100 000 SG8 anges inte i källan.
* Dygnsgräns i andra DTM än F327: beslutstabellen avgör uttryckligen bara DTM+164 (E19). Handboken tillämpar samma skrivsätt på DTM+90 (D3: lokala datum behålls som datum); det står som tolkning i 20 §4.1.
* Dag 21 i 21-dagarsgränsen är avgjord i omgång 7 (Svk18, härlett): fristen löper ut samma veckodag tre veckor efter mottagningsdagen, och slutdagen räknas hela dagen.

---

## 1. Exempelkontroll v52 (historik)

Skript: `v52work/hbfix/check_hb.py` (läser alla `hb/*.md`). Det använder `order.py` för sändordningen. Kommando: `python3 check_hb.py ../hb`. Utfallet sparas i `hbfix/check_out.json`.

| Kontroll | Omfång | Utfall |
|---|---|---|
| UNT-räknare (UNH t.o.m. UNT) och UNT/0062 = UNH/0062 | 108 meddelanden | 0 fel |
| UNZ-räknare och UNZ/0020 = UNB/0020 | 108 utbyten | 0 fel |
| UNA = `UNA:+.? '` | 108 utbyten | 0 fel |
| UNOC:3: UNB/S001 = `UNOC:3`, inga tecken utanför ISO 8859-1, släpptecknet `?` bara före `: + ' ?` | 3 197 segment | 0 fel |
| Kontrollsiffror: GSRN (GS1 mod 10, syntetiskt prefix 735999), person- och organisationsnummer (Luhn), RFF+XA | 102 GSRN, 41 pnr/orgnr | 0 fel |
| Ediel-id finns i README-tabellen (11111, 22222, 33333, 44444, 55555, testmotparter 91100/91109/92xxx) | 470 förekomster | 0 fel |
| Rollkontroll: UNB-paret stämmer med BPI (DDQ = 11111+22222, DGI = 33333+22222, S05/S07 = 11111+44444); NAD+FR/DO, NAD+MS/MR och UCI ingår i UNB-paret; NAD+Z02/DDK = 44444/55555 | alla utbyten | 0 fel |
| Riktning: Z02, Z04, Z05, Z06, Z10, Z14, Z15, E66, S02, S03 och E31 sänds av nätet 22222. Z01, Z03, Z08, Z09, Z13, Z18, E73, E74 och S07 sänds av Gridex 11111/33333. S05 sänds av BRP 44444 | alla meddelanden | 0 fel |
| Sändordning i PRODAT SG8 enligt 10 §7 (SG14, SG16, SG17, gruppordning LIN-DTM-FTX-QTY-SG14-SG16-SG17) | alla PRODAT-exempel i 00, 01, 10–24, 30, 99 | 0 avvikelser |
| DTM+178 i PRODAT-APERAK som Gridex sänder | 12 APERAK (13, 14, 15, 18, 21 ×2, 22 ×2, 30 ×4) | alla har DTM+178 |
| Referenser mellan exempel (information) | RFF+ACW mot BGM, UCI mot UNB | 14 hänvisningar till originalmeddelanden som inte finns som eget exempel (16, 17, 18, 21 §7.6, 22 §7.6, 30 ×3, 99, 01 ×5). Avsiktligt; inget fel |

Kontroll av själva skriptet:
* Körd mot handboken före rättelserna (`hbfix/hb_orig_backup`) gav skriptet 86 träffar: 59 id-roll, 15 id-riktning (UTILTS och DGI), 8 sändordning och 4 DTM+178. Det är just de motsägelser som kontrollen rapporterade.
* Mutationstest på en kopia av 21_Z14: ändrad UNT-räknare, UNZ-räknare, GSRN-kontrollsiffra och UNOA i stället för UNOC. Alla fyra fångades.

Övriga maskinella kontroller (kontrollens egna verktyg, oförändrade):
* `hbkontroll/tools/eifspg.py` (EIFS-sidor mot sidbrytningarna i EIFS 2025:1, 95 paragrafer): 0 avvikelser (före rättelsen 3, alla i 41_E66).
* `hbkontroll/tools/ids2.py` (v52-ID mot alla 1 018 flikar): ENV-UNA/UNB/UNZ och V34-DATUM är borta från listan. Inga nya saknade ID har tillkommit. Kvar finns bara prefixformer som fanns redan före rättelsen och som kontrollen inte rapporterade: `U-F-054-1-04` m.fl. utan `/meddelande`, `EIFS-D-11-05`, `S07-S`. Alla ENV-ID i handboken finns i v52, eller står som uttryckligt jokertecken (`ENV-UNB-*`, `ENV-UNB-S001-*`).

## 2. Hur varje fynd hanterades

### 2.1 FEL, MOTSÄGELSE och OSÄKER (21 rader)

| fynd.tsv-rad | Typ | Fynd | Hantering |
|---|---|---|---|
| 2 | FEL | 40: ENV-UNA/UNB/UNZ finns inte som ID | Rättat: `ENV-UNA-1…6`, `ENV-UNB-*` (fält 311 = `ENV-UNB-0026`), `ENV-UNZ-0036, ENV-UNZ-0020`. Dessutom `ENV-UNB-S004` på rad 277 → `ENV-UNB-S004-0017, ENV-UNB-S004-0019`. |
| 3 | OSÄKER | 43/44: V34-DATUM utan suffix | Rättat till `V34-DATUM-1…3` (flik Datumprov UTILTS aggregat, rad 7–9; varje rad är ett datumprov för alla frister). |
| 4 | MOTSÄGELSE | 21: D→R odefinierad | README §2.3 har fått en egen rad för `D→R`: tryckt D, villkoret alltid uppfyllt i undertypen, sänds alltid, saknat fält ger ERC 41. Raden stämmer med v52 PRODAT per undertyp ("R · Obligatoriskt") och med Fält för Z13 och Z14 ("D→R"). |
| 5 | OSÄKER | 21: Z14VH 321 D, v52 oenig | Avgjort mot P26 §2.2 och bilaga 4 (se 3). Handboken: VH = `D→R`, ny kontrollrad 41/321 (`PF-Z14VH-321`). v52 rättas i `andringar5/G6_01.tsv`; avvikelsen står i `avvikelser_H5.tsv` (H5-01). |
| 6 | MOTSÄGELSE | 12–18: 33333 som BRP | Rättat: NAD+Z02 och "balansansvarig" → 44444 i 10, 12–16 och 18. I 17: gällande BRP 44444, ny BRP 55555. |
| 7 | MOTSÄGELSE | 20 (och 21–23): DGI sänder från 11111 | Rättat: Gridex DGI = 33333 i UNB, NAD+FR/DO, UCI och prosa i 20–23. |
| 8 | FEL | 41: EIFS 12:8 s. 29 | Rättat till s. 30 (två rader). |
| 9 | FEL | 41: EIFS 12:10 s. 30 | Rättat till s. 31. |
| 10 | OSÄKER | 41: "upp till tre år" till EIFS 12:9 | Rättat. Golvet "minst de föregående tre åren, eller från avtalsstart om den perioden är kortare" anges med källa EIFS 12 kap. 9 § andra st. s. 31. Taket "högst tre år bakåt" anges med källa H §11.3 s. 201. |
| 11 | OSÄKER | 95 rad 38: 10 vardagar till E 3:4 | Rättat: fristen anges med källa H §10.2.1 s. 194. E 3 kap. 4 § s. 6 står kvar bara för avläsningen på bytesdagen. |
| 12 | OSÄKER | 95 rad 11 och 12 §2: 14 dagar/14 månader till E 10:1 | Rättat i båda filerna. Värdena anges med källa H §10.2.1 s. 192 och P bilaga 4 s. 123. E 10 kap. 1 § s. 18–19 står kvar bara för "omedelbart" och uttryckligen "anger ingen dagsfrist". |
| 13 | MOTSÄGELSE | 95: räkneregeln Minuter mot rad 2 | Räkneregeln skiljer nu två klockor. EIFS-kvittensen (rad 3) räknas från tillhandatid. CONTRL-gränsen enligt T (rad 2) räknas från avsändarens sändning. Båda bevakas, och den som går ut först styr larmet. |
| 14 | MOTSÄGELSE | 13/95: helg för Z04L 24 h | En helgregel i 12, 13, 95 och 99: löpande timmar, ingen helgflytt och ingen bryttid. Frågan är öppen i v52 (V46-SV-HELG-OCH-CUT-OFF), så larmet räknas bokstavligt tills besked finns. Se EGNA_BESLUT nr 23 (i v53: E23 och Svk38 i BESLUT.md). |
| 105 | MOTSÄGELSE | UTILTS-filerna har omvända id | Rättat i 40–47 och 50: 11111 ↔ 22222 (Gridex DDQ = 11111, nät = 22222), i UNB, NAD+MS/MR, UCI och prosa. I 43 är "annat bolag" 55555 i stället för 33333. Räknarna påverkas inte. Exempelkontrollen visar 0 fel i id och riktning. |
| 106 | FEL | 10 §15: 223-listan ofullständig | Kompletterat med Z96: Z14; S17: Z13, Z14, Z15, Z18; S18: Z13, Z14, Z15; från 2027-04-01 i E2SE7A även S19: Z13, Z14, Z15, Z18 (P26 och P27 bilaga 4 s. 124). Listan stämmer nu med 90 §4.2. |
| 107 | MOTSÄGELSE | 10 §7 sändordning ofullständig och inte följd | 10 §7 har nu alla 18 SG14-koder, alla 10 SG16-kvalificerare och alla 4 SG17-roller i v52 Elementstruktur. Exemplen är omordnade: 00 (3 st.), 20 (4), 99 (1). Texten i 20 §7.1 om var Z24 läggs in är rättad. 0 avvikelser i alla exempel. |
| 108 | MOTSÄGELSE | 21/22: DTM+178 saknas i Gridex APERAK | DTM+178 (originalets tillhandatid) är tillagt i alla fyra exemplen. UNT är omräknad: 15 → 16, 11 → 12, 11 → 12 och 11 → 12. |
| 109 | MOTSÄGELSE | README: "åtta avsnitt" | README §2.2 beskriver nu faktisk indelning: 8 avsnitt i 20–23, 41–44, 46, 47, 60; 9 avsnitt i 11–18 och i 30/50; Del A/B i 45; egen indelning i de gemensamma filerna. |
| 110 | OSÄKER | 41: 533 "–" mot v52 D | 533 = D enligt v52 (U-F-054-1-16/E66), med villkoret D10: sänds bara för reglerobjekt, produkterna U1009Q/U1010Q/V1009Q/V1010Q (U4-F-E66-TS-533; U §3.7.2 s. 54). Verifierat mot tidsserieproduktlistan 2026-09-28 (TILL_SVK = J för just de fyra) och U §3.1 s. 32 (Svenska kraftnät tar emot reglerobjekt i rollen EZ). Villkoret uppfylls därför aldrig i E66 till DDQ/DGI. |
| 111 | MOTSÄGELSE | 99/13/95: ankare för Z04L 24 h | En startpunkt i 12, 13, 95 och 99: fristen löper från nätets mottagning, och Gridex bevakar från egen sändtid för Z03L. Samma årsskiftesregel i alla fyra. Se EGNA_BESLUT nr 23 (i v53: E23 och Svk38 i BESLUT.md). |
| 112 | OSÄKER | 21 §6.1: 222 utan ID och källa | Kompletterat: "Positivt: finns", `PF-Z14V-222`, `P26-E2SE6A-Z14V-222-SG8-1`, P26 Bil. 4 s. 124. |

### 2.2 EGET_BESLUT (90 rader)

Alla 90 rader stod i v52:s `EGNA_BESLUT.md` (i v53 ersatt av [BESLUT.md](BESLUT.md), se BESLUT.md §2), sammanslagna till 51 beslut, plus ett nytt (nr 23, Z04L 24 h). Två omärkta beslut har märkts "eget beslut" i texten: 10 §15 (BGM 27 för 207/208/312) och 12 §9 (en dags marginal).

| fynd.tsv-rad → beslut nr |
|---|
| 15→48, 16→43, 17→48, 18→11, 19→47, 20→11, 21→1, 22→1, 23→1, 24→9, 25→25, 26→1, 27→9, 28→26, 29→26, 30→26, 31→10, 32→28, 33→10, 34→27, 35→9, 36→9, 37→9, 38→49, 39→52, 40→49, 41→39, 42→3, 43→3, 44→39, 45→21, 46→22, 47→22, 48→12, 49→29, 50→21, 51→18, 52→20, 53→18, 54→20, 55→19, 56→39, 57→18, 58→50, 59→10, 60→18, 61→10, 62→12, 63→12, 64→12, 65→6, 66→24, 67→2, 68→2, 69→6, 70→4, 71→5, 72→42, 73→8, 74→51, 75→14, 76→13, 77→35, 78→31, 79→32, 80→33, 81→17, 82→16, 83→16, 84→37, 85→15, 86→15, 87→16, 88→34, 89→40, 90→36, 91→36, 92→40, 93→44, 94→15, 95→7, 96→7, 97→15, 98→14, 99→41, 100→38, 101→30, 102→45, 103→46, 104→2 |

## 3. Z14VH fält 321 – avgörande (uppdrag 2)

* **P 26.A rev 4 §2.2:** tabellraden för fält 321 står på **s. 18** (sidfoten "Sida 18 av 142"). Sidan 19 börjar med fält 508. Uppdraget nämner s. 19, men raden och dess notering står på s. 18, och v52 hänvisar också till s. 18. Raden har Z14 = **D**, med noteringen "Anges i Z13 och Z14 såvida inte rapporteringen avses ske tills vidare. Skickas ej heller i Z14N." §2.6 s. 51 säger detsamma. P 27.A rev 1 är likalydande (§2.2 s. 18, §2.6 s. 50).
* **Bilaga 4 s. 123:** har inget villkor för Z14VH, bara "Får i PRODAT Z13VH ej vara framtida datum".
* **Slutsats:** tryckt D. Villkoret ("inte tills vidare") är alltid uppfyllt för en historikleverans (S18), eftersom perioden alltid är avgränsad. Fältet ska därför alltid sändas: `D→R`. v52 PRODAT per undertyp (PF-Z14VH-321, R) har rätt. v52 Fält för Z13 och Z14 (Tillämpad status D på rad 457, 458, 1167 och 1168) har fel och strider mot flikens egen notation för Z13VH 321 och Z14VH 209/302/508 (D→R).
* **Ändringsfil:** `andringar5/G6_01.tsv`, 4 SET i kolumnen Tillämpad status till `D→R`. Excel-raderna är kontrollerade i `v52d/base.xlsx`. Inga celler överlappar `G5_01–G5_03`.

## 4. Rättelser utöver fynden

* **90 §11 nr 6 och 99 §6 nr 3:** "eget Z18 med den kod tillståndet skapades med" motsade 22, 23 och 24 (Z18S med `S19` och samma F325 från 2027-04-01). Ändrat till den linje som de flesta filerna har.
* **README §1 (v52):** EGNA_BESLUT.md (i v53 ersatt av BESLUT.md), KONTROLL_HANDBOK.md och avvikelser H1–H5 är införda. I §2.5 står nu tabellen med testidentiteter (inklusive 55555 för en andra BRP och ett annat elhandelsföretag) och var varje id används.
* **Kvar att avgöra (ingen ändring gjord):** prefixformerna `U-F-…` utan `/meddelande`, `EIFS-D-11-05` och `S07-S` (se §1). De fanns före rättelsen och omfattas inte av fynden.

## 5. Ändrade och nya filer

Ändrade: README, 00, 10, 12–18, 20–23, 40–47, 50, 90, 95, 99. Nya (v52): `EGNA_BESLUT.md` (borttagen i v53), `KONTROLL_HANDBOK.md`, `avvikelser_H5.tsv`, `../andringar5/G6_01.tsv`. Kopian före rättelserna finns i `../hbfix/hb_orig_backup/`. Repot är inte ändrat.
