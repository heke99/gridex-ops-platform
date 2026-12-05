# Oberoende granskning av regelmatris v53 och bygghandbok v53 (omgång 6 och 7)

Datum: 2026-12-05. Granskaren har inte gjort några av ändringarna. Matrisen, handboken och beslutsmappen är oförändrade. Fynden finns också i `granskning_v53_fynd.tsv`.

## 1. Sammanfattning

Omgång 6 och 7 är i stort sett korrekt införda. Loggen stämmer cell för cell mot arbetsboken. Fliken Beslut 2026-12-05 och BESLUT.md stämmer med beslutstabellen (152 av 152 poster). Båda kontrollskripten ger 0 fel. EDIFACT-exemplen för DTM+164, Z13S/Z14S, S03-APERAK, 314-APERAK och UNA stämmer med källorna. Inget ställe säger att Gridex sänder E73/E74-svar, E31 eller U108Q.

Fynd: **3 FEL (varav ett i källangivelse), 6 MOTSÄGELSE, 2 OSÄKER och 7 NOT**, alltså 18 fynd.

Viktigast:

1. **G53-01 (MOTSÄGELSE):** facitkolumnen i fliken *Tidsprov Ediel* (12 celler) kräver fortfarande att DTM+164 vid sommartidens dygnsgräns skrivs `…2300` dagen före. Det strider mot E19 och P Bilaga 5 s. 141. Komponenten som länkas från fliken ger också 2300 och bedöms som "Matchar".
2. **G53-02 (FEL):** fyra UTILTS-celler i kvittensflikarna har PRODAT-driftvalet för Svk4 (Z01, Z02–Z18) och säger både BESLUTAT och ÖPPEN FRÅGA.
3. **G53-08 och G53-09 (FEL):** ED-ANM-02 säger "båda elområdena", men förordningen kräver uppgift om elområdet för båda anläggningarna och lagen kräver samma elområde. ED-ANM-04 anger förordningen som källa för taket min(andel × inmatning, uttag), men taket kommer från Energiföretagens vägledning.
4. **G53-03 (MOTSÄGELSE):** 27 UTILTS-celler är märkta ÖPPEN FRÅGA (Svk4), men brevfråga 2 gäller bara PRODAT, och handboken behandlar UTILTS-fallet som avgjort.
5. **G53-05 och G53-06 (MOTSÄGELSE):** gamla regler står kvar bredvid de nya: "minst sex år" i fyra J2-celler, och ovillkorlig avvisning av Z04A från 2027-07-01 i sex Svk5-celler.

## 2. Metod

| Steg | Vad som gjordes | Utfall |
|---|---|---|
| Logg mot arbetsbok | Alla 2 764 rader för omgång 6 och 7 i `rattningar_v53.csv` jämfördes med cellvärdena i v53-arbetsboken. Rader som skrivits över i omgång 7 jämfördes med sitt slutvärde. | 0 avvikelser för SET-rader. De 159 ADDROW-raderna stämmer, och 35 rader från omgång 6 har skrivits över i omgång 7 som avsett. |
| Ologgade ändringar | Diff mellan v52 och v53 cell för cell, utom loggflikarna | 611 ologgade celländringar. Alla ligger i nya rader: Beslut 2026-12-05 (568), Byggansvar i Gridex (24), EDI avtal och aktörsbevis (16) och Flikregister (3). |
| Bevarat innehåll | För varje ändrad cell listades de ord som försvann (170 grupper) | Bara gamla märkningar försvann, plus avsedda omskrivningar i tema b. Undantagen är G53-05 och G53-06, där gamla regler står kvar. |
| Beslutsflik och BESLUT.md | Jämförelse fält för fält med `BESLUTSTABELL_v53.tsv` | 152/152 poster, 0 avvikelser i status, regel, källa, testkrav och kvar att fråga. |
| Märkning mot öppna frågor | Alla förekomster av "ÖPPEN FRÅGA (ID", "Beslut 2026-12-05 (ID" och "Enligt källa (ID" i matrisen och handboken jämfördes med status, `oppna_fragor_v53.csv` och brevet | Se G53-02–G53-06, G53-14 och G53-15. Inga stängda ID står som öppna, förutom de UTILTS-celler som är märkta Svk4 (G53-03). |
| Stickprov | 278 stickprov i 92 flikar, stratifierade per ändringsfil (tema) och flik. Alla beteendeändringar ingår. | Se tabell 3. |
| Källkontroll | Påståendena kontrollerades mot sidan i textutdragen ur P 26.A rev 4, P 27.A rev 1, U 25-A-5, T 24.A rev 7, H 26B, TGT 6.0.6, UTILTS-exempelsamlingarna, SFS 2026:1281 och SFS 2026:1522 | Se avsnitt 4. |
| Gamla beteenden | Sökning i alla flikar utom historikflikarna efter 2300, NAD+UD utan avvisning, "E37 isoleras", "födelsedatum … aldrig", Z24 för avslut, paus vid saknat certifikat, "21 dygn/dagar från sändtid", SG8 999 som max | Bara 2300 gav träff (G53-01). Övriga träffar är riktiga: födelsedatum aldrig i Z13, Z24 som annulleringsorsak, SG8 99 999 och PRODAT-SG8 med 999 LIN. |
| Handboken | Diff mot v52 (`git diff a8e3a73e`), `git log` för v53-mappen (5 commits, c3e80bfa–4e2ce7a8) och läsning av de ändrade avsnitten i 00, 01, 10, 13, 20–24, 30, 40–47, 50, 60, 95, 96, 99 och BESLUT.md | Se avsnitt 5. |
| Skript | `check_hb.py <handboksmapp>` och `check_v53_regler.py <handboksmapp>` från arbetsytan | check_hb: 108 block, 3 197 segment, 108 UNB, 102 GSRN, **0 fel** (14 info om fiktiva original). check_v53_regler: 108 block, 39 DTM vid dygnsgräns, 5 positiva Z14-LIN, **0 fel**. |
| Tenant och roll | Sökning i matrisen och handboken efter att Gridex/DDQ/DGI sänder Z02, Z04, Z14, Z15, E31, E66, S03, U108Q/UT304Q/UT305Q eller svar på E73/E74 | Inga träffar som bryter rollen. Två formuleringar bör förtydligas (G53-12 och G53-16). |

## 3. Stickprov per tema

| Omgång | Tema (ändringsfil) | Ändringar | Stickprov | Hur |
|---|---|---:|---:|---|
| 6 | A märkningar | 911 | 25 | slumpvis, en per flik i tur och ordning |
| 6 | A märkningar med gemener | 407 | 15 | slumpvis per flik |
| 6 | B beteende (D12, D14, E19, E30, E9, J2, Svk16, Svk18, Svk28, Svk31, Svk35, Svk5) | 140 | 140 | alla |
| 6 | C ny flik och Flikregister | 151 | 7 + alla 149 rader automatiskt | |
| 6 | D verksamhetsbeslut | 6 | 6 | alla |
| 7 | A7 stängda frågor | 990 | 25 | slumpvis per flik |
| 7 | A7 driftval (beteende) | 51 | 51 | alla |
| 7 | B7 E17 S03 (beteende) | 3 | 3 | alla |
| 7 | C7 beslutsflik och Flikregister | 105 | 6 + alla automatiskt | |
| | **Summa** | **2 764** | **278** | 92 flikar |

Varje stickprov kontrollerades på fyra punkter: 1) cellen stämmer med raden i beslutstabellen (status, regel och driftval), 2) regeln stämmer med Ediel-källan, 3) övrigt cellinnehåll är bevarat, 4) ingen annan flik säger emot. Av de 278 stickproven gav 14 celler fynd: 4 i G53-05 och 6 i G53-06 (tema b), 3 UTILTS-celler med Svk4 (G53-03) och Kvittensregler UTILTS objekt!G68 (G53-02). De övriga 264 var utan anmärkning. G53-01 och övriga fynd kom fram genom sökningen och genom genomgången av handboken och tabellen.

## 4. Källkontroll av ändrade regler (urval)

| Regel | Källställe | Utfall |
|---|---|---|
| E19 DTM+164 0000 | P 26.A Bilaga 5 s. 141 `DTM+164:202606180000:203` (juni, medan DTM+693 räknas om till normaltid); P 27.A s. 142–143 | Stämmer. Matrisen säger emot på ett ställe (G53-01). |
| Svk5 Z04A | P 27.A §2.1 s. 15: "bör avvisas om inte förutsättningarna … är uppfyllda" | Stämmer i Fältuppslag!J5488 och PRODAT 27A per undertyp!N806. Sex celler säger "avvisas" utan förbehåll (G53-06). |
| Svk28 530a | U §3.7.2 s. 59: D för E30, E66 och S07 | Stämmer. |
| Svk26 SG8 | U §3.9 s. 90: SG8 99999; figur 24 s. 69 | Stämmer. |
| Svk35 certifikat | T ändringslogg 24.A.7 s. 6: två års giltighet från 2027-01-07 | Stämmer. |
| Svk13 två veckor | T s. 4: två veckor med närmast föregående anvisning | Stämmer. |
| E17 S03 skede | U s. 74: S03 kod E04; DOC-exempel `DOC+S01:SVK:260+…` s. 115; FTX-formen enligt aggregatexempel 2 s. 34 | Stämmer, inklusive `DOC+S03:SVK:260`. |
| Svk3/D10 314 | P Bilaga 4 s. 122; A905-formen s. 96; APERAK-exempel s. 131 | Stämmer. Handbokens 30 §8.3 har `ERC+42::260` och `FTX+AAO++314::260+Felaktigt Sekvensnummer 3` utan A903. |
| Svk15 A903 100 | P §3.3 s. 94: 100 = meddelandetyp eller funktion inte implementerad | Koden finns. Valet är härlett. |
| Svk7 A905 | TGT-handledning 6.0.6 s. 63: "Felaktigt kund-id 196408233235" | Stämmer (se G53-18 om stor och liten bokstav). |
| E53/Svk34 | T Bilaga A.3.2.1 s. 44 | Föregående CRL med larm stämmer. För klartext när inget certifikat finns ställer T inget villkor om tillfälligt fel (G53-13). |
| Svk4 UTILTS | T §2.2 s. 18 "En utelämnad begäran om APERAK ska inte behandlas som ett fel"; U §3.9 s. 70 "saknas … R skickas negativt APERAK" | Konflikten finns, men brevet tar bara upp PRODAT (G53-03). |
| ED-ANM-02 | SFS 2026:1522 13 kap. 5 § första st. 1 a–b; SFS 2026:1281 14 kap. 3 § | "båda elområdena" är fel återgivet (G53-08). |
| ED-ANM-04 | SFS 2026:1522 13 kap. 11 § (andel per kvart); Energiföretagens vägledning 2026-09-21 s. 5–6 (taket) | Källan för taket är fel (G53-09). |

## 5. Bygghandboken

Ändrade avsnitt som lästs: 00 (UNA, certifikat, ombud), 01 (CONTRL, UNA, testflagga), 10 (314, 313, sändordning), 13 (Z04A, L654Q), 20–24 (Z13/Z14/Z15/Z18, E19, E29/Svk17, E30, Svk19, Svk20, ED-ANM), 30 (27/34, 314-exemplet), 40–47 (Svk4, Svk24, Svk25, Svk29, Svk30, E17, E51), 50, 60, 95 (frister), 96 (VF-01–VF-14, GF-01–GF-15), 99 (2027) och BESLUT.md (152 poster, 0 avvikelser mot tabellen).

EDIFACT-exempel som granskats särskilt:

- **DTM+164:** 22_Z15 rad 266, 23_Z18 rad 204 och 96 GF-03 har `…0000` på dygnsgränsdagen i både sommar- och vintertid. Stämmer med P s. 141.
- **Z13S/Z14S:** 20_Z13 §7.4 har `CCI++Z04'`, `CAV+Z04'` och `CAV+S19'`, och 21_Z14 §7.4 har `DTM+354:15:806'`, `CAV+Z04'`, `NAD+UD` och `NAD+IT` i positivt Z14S. UNT-räkningen stämmer. Stämmer med Svk20 och E29. Se G53-11 och G53-16 om formuleringarna runt exemplen.
- **S03-APERAK:** 43_S03 rad 119 och VF-12 har `BGM+313+<id>+9'`, `ERC+42::260'`, `FTX+AAO++502::260+INCORRECT DATA E02'` och `DOC+S03:SVK:260+…`, utan 4343 och ACW. Stämmer med E17 och U s. 74, 108–118.
- **314-APERAK:** 30 §8.3 och VF-14. Stämmer.
- **UNA:** 00 rad 579, 01 rad 197 och 353 och VF-13 stämmer med Svk33. Rad 91 i 00 är inte uppdaterad (G53-07).

## 6. Konsekvens mellan matris, handbok, tabell och brev

- Brevet har 30 frågor (24 till Svk, 3 till Ei, 3 till jurist), och `oppna_fragor_v53.csv` har samma 30 ID med samma brevnummer. Driftvalen i matrisens "Tills vidare"-texter och i handboken stämmer med csv-filen för Svk1, Svk4 (PRODAT), Svk5, Svk9, Svk14, Svk16, Svk21, Svk22, Svk27, Svk30, Svk31, Svk32, Svk33, Svk34, Svk36, Ei3 och Q-D-03. Avvikelser finns i G53-02, G53-03, G53-05 och G53-06.
- **Svk29 och brevfråga 24 (bedömning):** i sak riktigt. Regeln för E50/E87 är beslutad, och frågan gäller bara fel testdata i TGT, som inte påverkar beteendet. Formellt är det inkonsekvent att ett BESLUTAT-ID står i listan över öppna frågor och att ingen cell i matrisen märker frågan öppen. Frågan bör flyttas till brevets lista över punkter som ska rättas eller förtydligas, eller få ett eget ID (G53-04, NOT).
- **27 UTILTS-celler märkta Svk4 (bedömning):** motsägelse. Brevet frågar bara om PRODAT, matrisen säger att UTILTS-fallet är öppet, och handboken säger att det är avgjort. Driftvalet (ingen avvisning, kvittens sänds, 42/313 vid ogiltigt värde) är detsamma överallt, så bygget påverkas inte. Märkningen och brevet måste ändå bli samstämmiga (G53-03). Fyra UTILTS-celler har dessutom fel driftvalstext (G53-02).
- Elva öppna ID saknar märkning i matrisen utanför beslutsfliken (G53-14, NOT). Q-D-03 är märkt öppen bara i BESLUT.md (G53-15, NOT). Ingen stängd fråga står som öppen.

## 7. Tenant och roll

Ingen cell och ingen handbokstext säger att Gridex sänder E73/E74-svar, E31 (dygn eller T), U108Q, UT304Q, UT305Q, Z02, Z04, Z14 eller Z15 i drift. E36 (inkommande E73/E74 är alltid fel mottagare), E16 (E31-T) och E51 (produkterna skapas aldrig av Gridex) är korrekt införda. Två formuleringar bör förtydligas: Svk17 "Gridex sänder alltid båda grupperna i positivt Z14" saknar E29:s avgränsning till testmotpart (G53-12), och "Z03 i en mottagen begäran (Z13S)" antyder att Gridex tar emot Z13 (G53-16).

## 8. Fynd

| ID | Klass | Flik/cell eller fil/rad | Vad som står | Vad som ska stå | Källa |
|---|---|---|---|---|---|
| G53-01 | MOTSÄGELSE | Tidsprov Ediel!D13–D16, D18–D21, D23–D26 (och F) | Facit 2027-03-28T22:00:00Z och 2026-07-14T22:00:00Z, dvs. DTM+164 `…2300` dagen före; bedömning "Matchar" | `DTM+164:202703290000:203` och `DTM+164:202607150000:203` (klockdelen 0000, ingen omräkning) | E19; P s. 141; P27 s. 142–143 |
| G53-02 | FEL | Kvittensregler UTILTS objekt!G68; Kvittensregler UTILTS aggregat!G22; Kvittensregler för avräkning!G22; Kvittensregler för prognos!G22 | "BESLUTAT – … ÖPPEN FRÅGA (Svk4) … Z01 utan 313 … Z02–Z18 …" i rader för E30, E66, E72 och E73 | UTILTS-text: utelämnad BGM/4343 avvisas inte (T §2.2 s. 18), 42/313 vid ogiltigt värde, och en enda status | T §2.2 s. 18; U §3.9 s. 70, 72 |
| G53-03 | MOTSÄGELSE | 27 UTILTS-celler med Svk4 (t.ex. Fältvillkor E30 E66 E72 E73!S17); handboken 40 rad 182, 41 rad 222, 50 rad 137 och 301; brevfråga 2 | Öppen i matrisen, avgjord i handboken, och brevet gäller bara PRODAT | Antingen utvidgas brevfråga 2 och Svk4 till UTILTS BGM/4343 och handboken märks öppen, eller så stängs UTILTS-fallet på T §2.2 | T §2.2 s. 18; U §3.9 s. 70 |
| G53-04 | NOT | Tabell Svk29; oppna_fragor Svk29; UTILTS E66 fältfacit!M10; VF-06 | BESLUTAT-ID bär öppen brevfråga 24 | Flytta fråga 24 till punkterna som ska rättas, eller ge den ett eget ID | TGT 6.0.6 s. 96, 103 |
| G53-05 | MOTSÄGELSE | Flöden och byggregler!F863, F977, F1086, F1173 | "Bevara minst sex år …" står kvar före "Beslut 2026-12-05 (J2): sexårskravet gäller nätföretaget"; J2 är öppen men märks "Beslut" | Sexårsmeningen tas bort eller villkoras; märkningen blir ÖPPEN FRÅGA (J2) med driftvalet | EIFS 1 kap. 3 §; tabell J2 |
| G53-06 | MOTSÄGELSE | Kvittensregler Z04A och Z25!E117; Källnoter för Z04A och Z25!D8; Meddelanden och undertyper!H17; Samband för Z04A och Z25!F8; Syntetiska segment Z04A Z25!D7; Välj meddelande!E11 | "från 2027-07-01 avvisas Z04A om förutsättningarna saknas" | ÖPPEN FRÅGA (Svk5): 42/223 bara när förutsättningarna uppenbart saknas, annars handläggning | P27 §2.1 s. 15 ("bör avvisas"); tabell Svk5 |
| G53-07 | MOTSÄGELSE | 00_kuvert_och_transport.md rad 91 | Hela UNA-fallet beskrivs som öppet; "saknas UNA tolkas utbytet med standardtecknen" | Saknad UNA med Ediels tecken ger 0083=4 (beslutat); öppet bara för avvikande UNA och för standardavgränsare (som rad 579) | Svk33; T §2.1.2 s. 13 |
| G53-08 | FEL | Tabell ED-ANM-02; BESLUT.md rad 29; 24 rad 196; Beslut 2026-12-05!C14 | "båda elområdena" | "Elområdet för produktions- eller lagringsanläggningen och för uttagsanläggningen (13 kap. 5 § första st. 1 a–b); samma elområde krävs (EML 14 kap. 3 §), annars behöver avdrag inte göras (14 kap. 6 § andra st. 1)" | SFS 2026:1522 13 kap. 5 §; SFS 2026:1281 14 kap. 3 och 6 §§ |
| G53-09 | FEL (källa) | Tabell ED-ANM-04 Källa; Beslut 2026-12-05!D16; BESLUT.md rad 31; 24 rad 141, 146 och 198; 99 rad 74; 96 GF-09 | Taket min(andel × inmatning, uttag) och regeln om överskott anges med källan 13 kap. 11 § | 13 kap. 11 § för andel per kvart. Taket och att överskott inte förs vidare har källan Energiföretagens vägledning 2026-09-21 s. 5–6 (härlett, stöd i 14 kap. 6 §). Ei får föreskriva metoden (13 kap. 12 §) | SFS 2026:1522 13 kap. 11–12 §§; vägledningen s. 5–6 |
| G53-10 | NOT | Tabell ED-ANM-01 och ED-ANM-02; 24 §5.6 | Prövning mot kraven på förnybar el, 14 kap. 2 § och 4 § saknas, och anmälan via organisatör nämns inte | Lägg till prövning mot 1 kap. 3 § och 14 kap. 1–4 §§ samt organisatörens fullmakt (14 kap. 9 § 1) | SFS 2026:1281 |
| G53-11 | MOTSÄGELSE | 99_andringar_2027.md rad 102 | "exemplet med Z03 … strider mot §2.3" | "Z03 i Z13S är tillåten (Svk20); §2.3 gäller utfallet i Z14S" | Svk20; P27 §2.2 s. 20, §2.3 s. 36 |
| G53-12 | OSÄKER | Tabell Svk17; BESLUT.md rad 117; Beslut 2026-12-05!C102 | "Gridex sänder alltid båda grupperna i positivt Z14" | Lägg till "(endast som testmotpart och i syntetiska prov)" som i E29 | Rollmodell P §2.2; 21_Z14 rad 12 |
| G53-13 | OSÄKER | Tabell E53/Svk34 mot Flöden och byggregler!F654 och F756 | Tabellen begränsar klartext utan certifikat till tillfälligt fel; matrisen och T gör det inte | Ägaren avgör, och matris och tabell samordnas | T Bilaga A.3.2.1 s. 44 |
| G53-14 | NOT | Matrisen utom beslutsfliken | Svk10, Svk15, Svk19, Svk24, Svk25, Svk37, Svk38, Ei1, Ei5, J1 och J3 saknar ÖPPEN FRÅGA-märkning | Märk de celler som beskriver ämnena (t.ex. F9/F72/F1094/F1206, F1177, F190/F461, F458) | oppna_fragor_v53 |
| G53-15 | NOT | Handbokens kapitel | Q-D-03 är märkt öppen bara i BESLUT.md | Valfri rad i 95 eller 99 | Tabell Q-D-03 |
| G53-16 | NOT | 24 rad 114 och 233; 20 rad 426; 90 rad 471; 99 rad 282 | "Z03 i en mottagen begäran (Z13S)" | "Z03 i Z13S avvisas inte av nätet; Gridex sänder Z04" | Rollmodell |
| G53-17 | NOT | Datumprov PRODAT-avslut!F8, F10, F11, F14, F15 | `…2300` står i F bredvid G som säger `…0000` | Lägg till noten "inte trådvärde" | E19 |
| G53-18 | NOT | Marknadsfält Z13 och Z14!L33 m.fl. | Både "Kund-id" och "kund-id" i A905 | Välj en form för sändning och godta båda vid mottagning | TGT s. 63; P s. 96 |

## 9. Begränsningar

- Källkontrollen bygger på de lokala textutdragen ur PDF-filerna. Sidhänvisningarna är PDF-sidor och stämmer med de tryckta sidnumren i P, U och T. Ediel.se behövde inte användas.
- ISO 9735 Amd.1 bilaga D not 1 (Svk33) finns inte lokalt och har inte prövats. Bedömningen bygger på beslutstabellen.
- Energiföretagens vägledning har bara prövats genom citaten i `beslut/kontroll_energidelning_forklaring.md` och i arbetsytans källutdrag.
