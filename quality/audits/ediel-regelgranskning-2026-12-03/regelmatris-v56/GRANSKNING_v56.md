# Rättelser och kvarstående punkter i regelmatris v56 (omgång 21)

Skriven för hand 2026-12-10. Omgång 21 bygger på den låsta v55 (`regelmatris-v55-omg20-271b3b3921d6`). Varje ändring har en post i `ANDRINGAR_v56.tsv` med fynd-id, före- och eftervärde, motiv, källa och citat. Citaten är hämtade ordagrant ur matrisens egna rader (rad-id står i källfältet) eller ur `../bilagor/B7_Forfattningar.md`; källdokumenten själva finns inte i repot och är inte omlästa. Exporten är låst (`last: true`) efter godkänd oberoende granskning, se sist.

## Rättat

| Fynd | Underlag | Rader | Vad |
|---|---|---|---|
| Ä4 | Ägarbeslut 2026-12-10 | `Z04A-BILAT-CLARIFICATION`, ny `Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01` | Raden delad: anvisning till och med 2027-06-30 (med Ä12:s prövning av fält 260), sistahand från 2027-07-01. Citatet för sistahand (P 27.A s. 15) står i den nya raden, handbokens citat i den gamla. |
| Ä12 | Ägarbeslut 2026-12-10; granskare C (C-2, C-6) och E | `MSG-P-Z04A`, `Z04AZ25-R-A-BIL`, `Z04AZ25-K-F260-A-ROLE`, `Z04A-BILATERAL`, `V32-AK-Z04A-OTHER-BILAT`, `Svk5`, `V32-WIRE-SYN-P26-Z04A` | "Tas alltid emot" april–juni 2027 ersatt: ingen avvisning för saknade förutsättningar hos mottagaren, men fält 260 prövas mot områden där mottagaren är anvisad leverantör (ERC 42, A904 260). `Z04AZ25-K-F260-A-ROLE` ("rollbristen i 260 ger ingen avvisning") har nu ERC 42 för sitt prov; sistahandsrollen prövas först från 2027-07-01. Testkravet i `Svk5` är delat på samma sätt. |
| Ä12 | B4-grunden | `P27-PF-Z04A-260`, `P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA`, `Z04A-P27-ACK` och (samma text) `P27-PF-Z04A-260-SVAR` | `sakerhet_grund` anger att B4 är ändrat 2026-12-10: prövningen för anvisad leverantör gäller från 2027-04-01, bara sistahandsrollen från 2027-07-01. Regeltexten (från 2027-07-01) är oförändrad. |
| Ä12 | Granskare E, E-3 | `FK-P27-PF-Z04A-260` | Bilaga 4-citatet tillagt; byggregeln anger anvisad leverantör från 2027-04-01 och sistahandsleverantör från 2027-07-01. |
| 6B-01 | Spår 6b | `FK-U-F-050-1-09/S02,S03`, `FK-U-F-054-1-04/E31,E66,S05,S07` och samma text i `FK-U-F-062-1-10/E73,E74`, `FK-U-F-066-1-09/ERR` | "Saknas: negativt APERAK, A902=41, A904 313" motsade T 24.A r7 §2.2 s. 18, `V33-AK-HEAD-313-ABSENT` och `Svk4`. Nu: inget fel, ingen avvisning och ingen 41/313, kvittens efter normal kontroll. |
| 6B-02 | Spår 6b | `FK-U-F-051-1-04/S02,S03`, `FK-U-F-054-1-08/E31,E66,S05,S07` | Citatet gällde fält 202 (BGM/C002/1001). Nytt citat för 502 ur tabellen (s. 51 respektive s. 54) och Bilaga 1 s. 122, hämtat ur `R-S02-501-003`, `U35-0386` och `FK-U-F-051-1-03/S02`. |
| 6B-03 | Spår 6b | `FK-U-F-053-1-05/*` och 22 andra rader för fält 312 med samma citat | Citatet var avhugget vid sidbrytningen och tog med UNH/S009-element utan fältnummer. Nytt citat: "UNH/S009/0057 312 Version E5SE5A Aktuell samt föregående version (under en övergångstid på två veckor) är tillåtet." (Bilaga 1 s. 121–122, ur `U-K-121-1-08` och `U35-B01`). Kolumnerna som slutade på "(under en" är skrivna ut. |
| 6B-04 | Spår 6b | `FK-U-F-057-1-08/E31,E66,S05,S07` | Raderna sa "ingen kodkontroll" för fält 513, medan `FK-U-F-057-1-06` citerar Bilaga 1 s. 127 med E17–E20. Kodlistan, kontrollen och felkoden 42/513 är införda. |
| 6B-05 | Spår 6b | `FK-U-F-059-2-08/E66,S07` | Uppdraget var att markera att 309 saknar kodlista. Kodlistan finns i repot: Bilaga 1 s. 128 "SG12/CAV/C889/7111 309 Mätaravläsare E26, E27, E28" (`U-K-128-1-21`, `U35-K032`). Raderna är därför rättade i stället för markerade. |
| 6B-06 | Spår 6b | `V33-AK-HEAD-313-WRONG` | Citatet visade APERAK:s huvudfält. Nytt citat: Bilaga 1 s. 122 (313: AB, NA), s. 113 (A202 313) och s. 118 (INCORRECT DATA). |
| 6B-07 | Spår 6b | `E14` | Raden saknade citat. Citat ur Bilaga 2 s. 130–131 för E10 och E50 infört; tenantdelen är Gridex eget beslut. |
| 6A-01 | Spår 6a | `BD-01`, `Svk13` | `BD-01`: T 24.A-6 → T 24.A r7 §1.4 s. 4 (citatet är r7:s mening). `Svk13`: kalla_dokument anger också P 26.A r4. |
| 6A-02 | Spår 6a | `R-Z13V-X-001` | Meningen om kodens `deadlineSource` struken; källhänvisningen till H 26B står kvar. |
| C-1 | Granskare C | `AP-PRODAT-UNH0057-MOTTAG-2027-04-14`, `FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14` | Sändtexten ("E2SE6A i aktuell profil") ersatt med mottagning av E2SE6A 2027-04-01–04-14 och sändning med E2SE7A. |
| C-4 | Granskare C; Ä1 | `VE-02`, ny `VE-02-FRAN-2027-01-01` | Lagtexten finns i `../bilagor/B7_Forfattningar.md` (ellagen 6 kap. 3 och 3 a §§, motsvarade av elmarknadslagen 10 kap. 3 och 4 §§; SFS 2026:1282). Raden delad: ellagen till och med 2026-12-31, elmarknadslagen från 2027-01-01. |
| C-5 | Granskare C | `DGI-PROFILE` | Avhugget förväntat beteende och testfall skrivna ut med hela regeln (E2SE7A från 2027-04-01). |
| D-5 | Granskare D | `FK-AP-PRODAT-UNH0057` | Utgåvan 26.A r4 (raden slutar 2027-03-31); kolumnen Giltighet hänvisar till `P27-AP-UNH0057`. Kontrollen `tackning_fran_2027_04_01` känner den motsvarigheten. |
| D-9 | Granskare E, E-4 | `V48-U02` | `sakerhet_grund` anger ägarbeslutet Ä13. |

`Z04AZ25-K-F260-CONTENT` är avstämd mot Ä12 utan ändring: den gäller ett fastställt eget fältfel i 260 (ERC 42, A904 260) och saknar datum, vilket stämmer i alla perioder.

## Nya kontroller

`z04a_alltid_emot_april_juni`, `z04a_260_anvisad_april_juni`, `b4_grund_enligt_a12` (Ä12), `blandade_perioder_juli_2027`, `z04a_bilat_clarification_delad` (Ä4), `utilts_313_saknas_ej_fel`, `utilts_citat_avser_faltet` och, efter granskningen, `utilts_kodlista_513_309` (6B-04 och 6B-05: kodlistorna E17–E20 och E26–E28 står kvar). `n07_en_period_per_rad` godtar nu i perioden till och med 2027-06-30 områdesprövningen för anvisad leverantör (ERC 42 och kolumnen ERC = 42) när raden anger Ä12, och "först från 2027-07-01"; den ger fortfarande fel för sistahandsprövning, "bör avvisas" och andra datum från 2027-07-01. `blandade_perioder_juli_2027` har två kända undantag: `FK-P27-PF-Z04A-260` (anger båda rollerna med datum) och `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR` (Ä3, se nedan).

## Inte rättat

- **Felregistret, `G2-UTILTS-FRAMTID`** (`../granskning-main-f7d0e58/felregister.tsv`) säger att framtida 324, 512, 532 eller 530 alltid ger 42. Matrisen (`FK-U-F-051-1-17/*`, citat ur U 25.A-5 Bilaga 1 s. 125) säger att framtida datum är tillåtet för förbrukningsprognos (S02) och preliminära andelstal (S03, S04). Matrisen följer källan och är inte ändrad; felregistret är inte matrisdata och rättas inte här. Den som rättar koden ska undanta S02–S04.
- **Kodens källhänvisning för Z14-fristen.** `lib/ediel/rulebook/deadlinePolicy.ts` anger fortfarande Elmarknadshandbok 26A s. 207 §11.3. Produktkod ändras inte i omgång 21 (steg 6).
- **Tio rader med det avhuggna 312-citatet behåller det:** `U-K-121-1-04`–`-07` och `U35-K118`–`K120`, `U35-K122` gäller UNH/S009-elementen 0065, 0052, 0054 och 0051, som saknar fältnummer, och citatet bär deras innehåll. `ACK-U-04` och `ACK-U-05` gäller positivt APERAK (BGM 312) med fel DOC; citatet om versionen bär inte deras påstående. Rätt citat (U §5 om DOC) finns inte i repot i ordagrann form; raderna är markerade här.
- **154 fältkatalograder för UTILTS** har förväntat beteende som slutar på "(U 25.A-5 Bilaga 1 s." och **40** har "Ingen kodkontroll för fältet i U 25.A-5 Bilaga 1". De ingick inte i spår 6b och är inte prövade rad för rad; 6B-04 och 6B-05 visar att påståendet om kodkontroll kan vara fel. Bör prövas i nästa omgång.
- **12 rader till** har T 24.A-6 i källfälten. Bara `BD-01`, där citatet är r7:s mening, ingick i spår 6a; de övriga är inte prövade.
- **C-3** (fält 316 i Z14S och Z15S, "Ingen kontroll"): ingen ändring. Ägaren valde "ingen kontroll" som grundval för grå fält (Ä5); raderna är rätt med det valet.
- **D-6 och D-7** gäller ändringsloggen i den låsta v55 (`ANDRINGAR_v55.tsv`), som inte kan ändras utan att låsningen bryts. Ingen matrisrad berörs.
- **Ä3** (`Z04L-ORDINARY-14D-THREE-WEEKS`, `E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR`): elmarknadslagen 12 kap. 3 § finns i repot bara som hänvisning i paragraftabellen, inte som lagtext. Raderna är inte delade.
- **Källfrågorna K1–K3** i `../regelmatris-v55/AGARBESLUT_v55.md` står kvar; de kräver källtexten.

## Granskning

En oberoende granskare (egen session, skrivskyddad, inte medförfattare) prövade v56 på commit `394759e7f` (versions-id `regelmatris-v56-omg21-8c72e1f31b3e`) mot den låsta v55 och ändringsposterna. **Utfall: GODKÄND, exporten kan låsas.** Inga odokumenterade ändringar (0 skillnader mot v55 utan post i `ANDRINGAR_v56.tsv`).

Efter granskningen, på begäran: kontrollen `utilts_kodlista_513_309` är tillagd och README beskriver hur v55-modulerna importeras (ingen `PYTHONPATH`). Inget matrisinnehåll är ändrat efter granskningen. Exporten är byggd med `--last` och publicerad under `quality/sources/ediel-regelmatris-v56/` (`EXPORT_v56.json`, `regler_v56.jsonl.gz`, `regler_v56_meta.json`). Versions-id står i `EXPORT_v56.json`.
