# Kontroll av regelmatris v53

**Fil:** `Ediel_regelmatris_Gridex_OPS_v53.xlsx` efter omgång 9, SHA-256 `51822f9be14fabf8290ad57ff45325cb8ed5bb1e705ca270cc41b228b7622aaf`.
**Efter omgång 8:** SHA-256 `e248eaa1a157f1fd9a035b220c5e30b4751bfdfcc6165711f414ed2f50578ce3`.
**Efter omgång 7:** SHA-256 `ac0e15c329fbc86add0d81b5a1720b95de8bb3d8c7007a325c5333da3bf86650`.
**Efter omgång 6:** SHA-256 `dc892a83ae885ff286803d5fd44f5bcd6affb99723861999cc1bfba966654a5c`.
**Bygger på** v52, SHA-256 `20f48be68c703704ade80b60f722ef7ee8712818fbf4cdb715f50dda89fac250`. v52 är inte ändrad.

Övriga filer efter omgång 9: `rattningar_v53.csv` `8335e88e215a179e0ef7d80447eed72e127798f5dcc4ebd1617291d22a4a85d8`, `oppna_fragor_v53.csv` `8aaa118de50f378f6fd6e5400c0d840cfff9ff964a74acb86d3d31edb4c56f1f` (oförändrad), `../beslut/BESLUTSTABELL_v53.tsv` `436b781aa3bf1967652ee8423cf0ad6132003a73e6e0e041f397227b627d76ed`, `bygghandbok/BESLUT.md` `f833af44fce42352ea2eb86e35ece9d5a17665226e93f16f8f3a8bb6b660f22f`. Breven är oförändrade.

Efter omgång 8 var: `rattningar_v53.csv` `b0e63527ca607f9cf7e4fe23e376fe23e69eba6067a84291d8eca97cffd21e6a`, `oppna_fragor_v53.csv` `8aaa118de50f378f6fd6e5400c0d840cfff9ff964a74acb86d3d31edb4c56f1f`, `../beslut/BESLUTSTABELL_v53.tsv` `e3af6364191c8c36393e9b0f24b5bacc1bc5383abf8706630107b4062e86525e`, `../beslut/BREV_slutliga_fragor.md` `d0a0b52eb4b37d0c946387f0afe629fd77623c1425cee7e7aefe7c0dee8e53b6`, `../beslut/BREV_att_skicka_2026-12-05.md` `01cb2a475abd3e4e35b0185f411c37a040c03ada6e0e9200ef73d38d232691c8`.

Efter omgång 7 var: `rattningar_v53.csv` `b33db6c6148553aac92301ac2a2d641c56ea94a3332602b3c0edcbf7e3e4395f`, `oppna_fragor_v53.csv` `9f6410a6d46874953e48b98f2dac443cabae5257e57c07e22403239322d5ed35`, `../beslut/BESLUTSTABELL_v53.tsv` `757ef9405b23178079d67ecbb313136b2847a6cd61c6b5d26994e2a1a47635b0`.

## Granskning av omgång 8

Den oberoende granskningen av omgång 8 finns i [`kontroll/GRANSKNING_v53_omg8.md`](kontroll/GRANSKNING_v53_omg8.md). Resultat: 0 FEL, 0 MOTSÄGELSE, 1 OSÄKER och 3 NOT. Alla 18 fynd G53-01–18 är rättade. 145 av 149 loggrader stämmer tecken för tecken; övriga fyra är tomma värden och en hel ny rad som JSON (NOT-3, formatfråga). OSÄKER-1 och NOT-1 (ED-ANM-02) rättas i omgång 9. NOT-2 (gamla formuleringar i loggfliken) är avsiktligt. NOT-3 kräver ingen rättning.

## Omgång 9 (2026-12-05): ED-ANM-02 efter granskningen av omgång 8

Underlag: `kontroll/GRANSKNING_v53_omg8.md` (OSÄKER-1 och NOT-1) och SFS 2026:1281 14 kap. 4 och 6 §§.

| Fynd | Ändring | Matris | Tabell och handbok |
|---|---|---:|---|
| OSÄKER-1 | Avdrag vid olika elområden eller brott mot 14 kap. 1–2 §§: "inget avdrag görs" är ersatt med "elhandlaren behöver inte göra avdrag (elmarknadslagen 14 kap. 6 §). Gridex driftval: inget avdrag, handläggning". Testkravet anger driftvalet. | Beslut 2026-12-05!C14 och E14 | ED-ANM-02 (Regel, Testkrav och kolumnen Ändrat), BESLUT.md (ombyggd från tabellen), 24 §5.6 (två celler), 96 GF-raden för SE3/SE4 och cheat sheet. |
| NOT-1 | "egen uttagspunkt" är ändrat till "uttagspunkt", som i 14 kap. 4 §. | samma celler | ED-ANM-02, BESLUT.md, 24 §5.6 och cheat sheet. |

Ändringsloggen för omgång 9 har 2 rader (Omgång = 9, Fynd-ID B53-9-ED-ANM-02). Totalt har `rattningar_v53.csv` och fliken Rättningar v53 36 865 rader för omgång 1–9, och omgång 1–8 är oförändrade. Bygghandboken: 4 ersättningar i 24, 96 och cheat sheet, och BESLUT.md är ombyggd (153 poster: 111 beslutade, 41 tillfälliga driftval, 1 öppen).

### Maskinella kontroller efter omgång 9 (jämfört med v53 efter omgång 8)

| Kontroll | Utfall |
|---|---|
| Ändrade celler som saknas i ändringsloggen | 0 av 2 |
| Förlorade hyperlänkar | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID | 0 |
| Ändrad tryckt R/D/O-status | 0 |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| ID i matrisen mot `oppna_fragor_v53.csv` | 0 och 0 (oförändrat) |
| slutkontroll.py | Samma utfall som efter omgång 8 |
| `check_hb.py` | 108 block, **0 fel** (samma utfall som efter omgång 8) |
| `check_v53_regler.py` | **0 fel** (samma utfall som efter omgång 8) |

## Omgång 8 (2026-12-05): rättning av den oberoende granskningen

Underlag: `kontroll/GRANSKNING_v53.md` och `kontroll/granskning_v53_fynd.tsv` (18 fynd), `../beslut/kontroll_energidelning_forklaring.md` och `../beslut/verksamhetsbeslut_2026-12-05.md`. Beslutstabellen har 153 poster: 111 beslutade, 41 tillfälliga driftval och 1 öppen (Svk-TD24).

Ändringsloggen för omgång 8 har 149 rader (kolumnen Omgång = 8). Totalt har `rattningar_v53.csv` och fliken Rättningar v53 36 863 rader för omgång 1–8, och omgång 1–7 är oförändrade.

| Fynd | Ändring | Matris | Tabell, handbok och brev |
|---|---|---:|---|
| G53-01, G53-17 | Facit i Tidsprov Ediel D13–D16, D18–D21 och D23–D26 är `DTM+164:202703290000:203` respektive `DTM+164:202607150000:203` (E19; P s. 141; P27 s. 142–143). Bedömningen i F är "Avviker" och pekar på komponenten som länkas i H. Länkarna i H är orörda. Datumprov PRODAT-avslut F8, F10, F11, F14 och F15 har noten "inte trådvärde". | 29 | – |
| G53-02, G53-03 | De 27 UTILTS-cellerna märkta Svk4 och de fyra kvittenscellerna med PRODAT-driftval säger nu "Beslut 2026-12-05 (Svk4, UTILTS)": utelämnad BGM/4343 avvisas inte och kvittens sänds (T §2.2 s. 18; U §3.9 s. 72), ogiltigt värde ger 42/313. Kvittenscellerna har en enda status. | 31 | Svk4 i tabellen och `oppna_fragor_v53.csv`; handboken 40, 41 och 50; brevens interna anteckning. Brevfråga 2 gäller bara PRODAT. |
| G53-04 | Testdatafrågan har eget ID, Svk-TD24 (status ÖPPEN, mottagare Svk, brevfråga 24). Svk29 är BESLUTAT och har tom "Kvar att fråga". UTILTS E66 fältfacit!M10 är märkt "ÖPPEN FRÅGA (Svk-TD24, till Svk)". | 1 + beslutsflik | Tabellen (ny post), `oppna_fragor_v53.csv`, handboken 96 VF-06, BESLUT.md och breven. |
| G53-05 | Sexårsmeningarna i Flöden och byggregler F863, F977, F1086 och F1173 är borttagna eller villkorade till nätföretagets underlag, och den felaktiga "Beslut 2026-12-05 (J2)" är borttagen. Märkningen är "ÖPPEN FRÅGA (J2, till jurist)". | 4 | – |
| G53-06, punkt 5 | Sex celler (och fem till med samma text) säger "ÖPPEN FRÅGA (Svk5, till Svk)" i stället för ovillkorlig avvisning. Från 2027-07-01 kontrolleras fält 260 i Z04A: giltigt nätområde där mottagaren är sistahandsleverantör (P27 Bilaga 4 s. 125). Samma tillägg i Fältuppslag och PRODAT 27A per undertyp. | 14 | Svk5 i tabellen och csv; handboken 13, 96 GF-14 och 99. |
| G53-07 | – | – | Handboken 00 rad 91 följer omgång 7 (0083=4 beslutat för saknad UNA med Ediels tecken). |
| G53-08, G53-09, G53-10 | – (ED-ANM finns bara i beslutsfliken) | beslutsflik | ED-ANM-01–04 i tabellen, BESLUT.md, handboken 24 §5.4 och §5.6, 96 GF-09 och 99. "Båda elområdena" är ersatt med elområdet för respektive anläggning (13 kap. 5 § a–b) och kravet på samma elområde (14 kap. 3 §). Taket har källan Energiföretagens vägledning s. 5–6 (härlett). Andelen avtalas. Villkoren förnybar el, huvudsaklig verksamhet, storföretag över 6 MW, egen uttagspunkt och energilager, de fyra undantagen i 14 kap. 6 § och organisatören (14 kap. 9–10 §§) är införda. |
| G53-11, G53-16 | – | – | Handboken 20, 24, 90 och 99: "Z03 i Z13S avvisas inte av nätet; Gridex tar aldrig emot Z13". 99 rad 102 strider inte längre mot Svk20. |
| G53-12 | Svk17 i beslutsfliken: Z14 sänds bara av nätet; båda grupperna byggs bara som testmotpart. | beslutsflik | Tabellen och BESLUT.md. |
| G53-13 | Svk34-driftvalet i sex celler: klartext över TLS när inget mottagarcertifikat erhållits, utan villkor om tillfälligt fel (T A.3.2.1 s. 44). | 6 | E53 och Svk34 i tabellen, csv och handboken 00. |
| G53-14 | Svk10, Svk15, Svk19, Svk24, Svk25, Svk37, Svk38, Ei1, Ei5, J1 och J3 är märkta med "ÖPPEN FRÅGA (ID, till …). Tills vidare: …" i 15 celler (Flöden och byggregler F9, F72, F152, F190, F458, F461, F486, F500, F541, F1094, F1177, F1206; Z09D svensk elprocess G22; Profiler vid energidelning K8; Fält per meddelande N1685). | 15 | – |
| G53-15 | – | – | Handboken 95 §3 rad 10: Q-D-03 öppen för 11 kap. 14–16 §§. |
| G53-18 | A905 sänds som "Felaktigt kund-id <värde>" (TGT 4.3.5 s. 63), och båda formerna godtas vid mottagning. | 18 | Handboken 30 rad 189. |
| Verksamhetsbeslut | 1a1 (Ediel-id 21660 i DDQ och DGI, T §5.1; samma SMTP-adress för alla roller, T §5.4.1), 1a4 (Bixia balansansvarig för Gridex EL AB, inställning per bolag; gas i senare etapp) och 1a5 (begäran om mätvärden med alla nätägare) i Byggansvar i Gridex F19, F21, F22 och EDI avtal och aktörsbevis D18. | 4 + beslutsflik | Tabellen 1a1, 1a4 och 1a5; "Kvar att fråga" för 1a4 och 1a5 är tom. |
| Beslutsflik och Flikregister | 25 ändrade celler och en ny rad (Svk-TD24); Datarader 153. | 27 | – |

Bygghandboken: 32 ersättningar i 12 kapitel, och BESLUT.md är ombyggd från tabellen (153 poster). `check_hb.py`: 108 block, 3 197 segment, **0 fel** (14 info om fiktiva original). `check_v53_regler.py`: 108 block, 39 DTM vid dygnsgräns, **0 fel**.

### Maskinella kontroller efter omgång 8 (jämfört med v53 efter omgång 7)

| Kontroll | Utfall |
|---|---|
| Ändrade celler som saknas i ändringsloggen | 0 av 154 (148 loggade celländringar och den nya radens 6 celler) |
| Förlorade hyperlänkar | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID | 0 |
| Ändrad tryckt R/D/O-status | 0 |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| ID i matrisen som saknas i `oppna_fragor_v53.csv`, och tvärtom | 0 och 0. Alla 30 öppna ID har minst en märkt cell. |
| "2300" i elhandelns egna regler | 0. Undantagna är kolumner med observerat utfall, indata, fysiska byggprov och rena codec-prov (316 celler, bland annat Tidsprov Ediel kolumn E, Lokala fältprov energidelning, E tidsankare H17 och Z09D tidsprov) och celler märkta "inte trådvärde". |
| "båda elområdena" och "minst sex år" i elhandelns egna regler | 0 och 0. Kvar finns bara FCR-bud fel- och gränsfall F12 (två elområden i ett FCR-bud) och EIFS-källtexten i EIFS krav per paragraf J24. |
| Gamla mönster i slutkontroll.py | "E2SE5A som giltig": 2 (källcitat). "313 avvisas": 104 mot 105 efter omgång 7. |

### Kvarvarande ÖPPEN FRÅGA efter omgång 8 (celler per ID)

Svk31 92 · Svk9 88 · Q-D-03 51 · Svk33 18 · Svk1 15 · Svk5 14 · Svk14 9 · Svk34 6 · J2 6 · Svk27 6 · Svk4 5 · Svk38 4 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Ei1 2 · Svk19 2 · Svk32 2 · J1 1 · J3 1 · Svk24 1 · Svk25 1 · Svk37 1 · Ei5 1 · Ei3 1 · Svk-TD24 1 · Svk22 1 · Svk10 1 · Svk15 1. Summa 343 celler. Svk4 har bara PRODAT-celler kvar.

## Omgång 7 (2026-12-05): svaren på de 38 frågorna

Underlag: `../beslut/kontroll_svar_38.tsv`, `../beslut/granskning_svar_38.md`, `../beslut/kontroll_svar_v4_38v2.md`, svaren `../beslut/svar_38_fragor_2026-12-05_v2.md` och `../beslut/svar_2026-12-05_v4.md`, och `../beslut/BREV_slutliga_fragor.md`. Beslutstabellen har 152 poster: 111 beslutade och 41 tillfälliga driftval. Tre verifieringsfall är nya: VF-12 (S03 med fel skede), VF-13 (UNA saknas) och VF-14 (löpnummer 314).

Ändringsloggen för omgång 7 har 1 149 rader (kolumnen Omgång = 7). Totalt har `rattningar_v53.csv` och fliken Rättningar v53 36 714 rader för omgång 1–7, och omgång 1–6 är oförändrade.

| Tema | Ändringar | Innehåll |
|---|---:|---|
| Stängda frågor | 990 | "ÖPPEN FRÅGA" för Svk3 (434 celler), Ei2 (421), Svk13 (80), Svk7 (14), Svk35 (4) och Svk18 (2) är ersatt med "Beslut 2026-12-05 (ID, härlett): …" och den härledda regeln. Dessutom 35 celler där 314-koden kallades "tolkning D10" eller "vårt val". För Ei2 har kolumnen Helgflytt bytts från "nej tills vidare" till "ja, när sista dagen för en åtgärd infaller på lördag, söndag eller helgdag". |
| Ändrat driftval i öppna frågor | 51 | Svk1 (15 celler: PRODAT-koden härledd, frågan gäller bara UTILTS), Svk4 (9: Z01 utan 313 avvisas inte), Svk33 (18: saknad UNA med Ediels tecken ger 0083=4), Svk22 (1: CONTRL-nivån) och Q-D-03 (8 rader för EIFS 11 kap. 17 §: "Enligt källa (Q-D-03)", Online Service). |
| S03 med fel skede (E17) | 3 | Exakt APERAK i Fält E31 S03 S04 och E74 (U25, U169) och i Kvittensregler UTILTS aggregat (E76). |
| Fliken Beslut 2026-12-05 | 104 | 101 ändrade celler i 46 rader och 3 nya rader (VF-12–VF-14). |
| Flikregister | 1 | Datarader för Beslut 2026-12-05: 152. |

Svk8, Svk20, Svk24 och Ei6 hade ingen märkt cell. Regeln för Svk20 stod redan i matrisen (Z04 sänds, Z03 godtas i Z13S, Z04 och 15:806 i Z14S). Där ändrades bara fliken Beslut 2026-12-05.

### Maskinella kontroller efter omgång 7 (jämfört med v53 efter omgång 6)

| Kontroll | Utfall |
|---|---|
| Ändrade celler som saknas i ändringsloggen | 0 av 1 161 |
| Förlorade hyperlänkar | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID | 0 |
| Ändrad tryckt R/D/O-status | 0 |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| ID i matrisen som saknas i `oppna_fragor_v53.csv` | 0 |
| `oppna_fragor_v53.csv` mot brevet | 30 rader, exakt brevets 30 frågor (24 Svk, 3 Ei, 3 jurist), var och en med tabell-ID och brevnummer |
| Gamla mönster i slutkontroll.py | "E2SE5A som giltig": 2 (källcitat, oförändrat). "313 avvisas": 105 mot 113 efter omgång 6; omgång 7 gav ingen ny träff. |

### Kvarvarande ÖPPEN FRÅGA efter omgång 7 (celler per ID)

Svk31 92 · Svk9 88 · Q-D-03 51 · Svk4 36 · Svk33 18 · Svk1 15 · Svk14 9 · Svk5 8 · Svk34 6 · J2 6 · Svk27 6 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Svk32 2 · Ei3 1 · Svk22 1. Summa 351 celler.

Tolv av de 30 öppna ID har ingen märkt cell: Svk10, Svk15, Svk19, Svk24, Svk25, Svk29, Svk37, Svk38, Ei1, Ei5, J1 och J3. De står i fliken Beslut 2026-12-05. Svk29 har status Beslutat för regeln om E50/E87; den öppna brevfrågan Svk 24 gäller bara TGT-testdatan.

### Inte infört i omgång 7

- Mottagna UTILTS utan 313 (27 celler märkta Svk4) är oförändrade. Brevfrågan Svk 2 gäller bara PRODAT, och U §3.9 s. 72 avgör UTILTS.
- Kolumner med observerat utfall i lokala fältprov och historikflikar är inte omskrivna.
- Svk5: kontrollen av fält 260 mot sistahandsområdet (kontroll_svar_38.tsv Svk 4) ingick inte i uppdraget.

## Omgång 6

### Ändringar

Omgång 6 för in den slutliga beslutstabellen (`../beslut/BESLUTSTABELL_v53.tsv`, 149 poster). Ändringsloggen innehåller 1 615 ändringar. Varje ändring har källan "Beslutstabell v53 <ID>; <källa>". Loggen finns i fliken **Rättningar v53**, som hette Rättningar v52. Namnbytet bryter ingen länk, eftersom ingen cell eller länk pekade på fliken. Samma logg finns i `rattningar_v53.csv`, där kolumnen Omgång anger omgång 1–6 och totalt 35 565 rader finns. Omgång 1–5 är identiska med `rattningar_v52.csv`.

| Tema | Ändringar | Innehåll |
|---|---:|---|
| a. Märkningar | 1 318 | Alla 911 celler i v52 som var märkta "ÖPPEN FRÅGA" eller "Eget beslut — avviker". Dessutom 407 celler med "öppen fråga" i gemener eller "Öppen fråga Qnn". En stängd fråga märks nu "Beslut 2026-12-05 (ID)" eller "Enligt källa (ID)". En öppen fråga märks "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …". |
| b. Beteendeändringar | 140 | Z04A till och med 2027-06-30 (Svk5). Mottagen Z18 och E37 (E30). DTM+164 med 0000 i normaltid (E19). 530a i E30 och S07 (Svk28). Negativ S02-prognos (Svk31). Intern bevakning (D14). Sexårskravet gäller nätföretaget (J2). Återtag före original (E9). Omsändning (D12). Exakt 50 MW (Svk16). 21-dagarsstart (Svk18). Ombudets adress (Svk35). |
| c. Ny flik **Beslut 2026-12-05** | 151 | 149 rader med ID, Status, Regel, Källa, Testkrav och Kvar att fråga. En ny rad i Flikregister. Start här B2 ändrad till "version 53". |
| d. Verksamhetsbeslut 1a1–1a6 | 6 | Nya rader i Byggansvar i Gridex (1a1, 1a3, 1a4, 1a5) och i EDI avtal och aktörsbevis (1a2, 1a6). |

Fliken Beslut 2026-12-05 skapades med ett förberedande skript, eftersom apply.py inte kan skapa flikar. Skriptet lade bara till rubriker och tabellhuvud, och raderna lades in med ADDROW. Arbetsfilerna och generatorn finns i omgångens arbetskatalog (`andringar6/README_6.md`).

### Maskinella kontroller på hela v53 (omgång 6)

| Kontroll | Utfall |
|---|---|
| Ändrade celler jämfört med v52 som saknas i ändringsloggen | 0 av 1 510 |
| Förlorade hyperlänkar jämfört med v52 | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID jämfört med v52 | 0 |
| Ändrad tryckt R/D/O-status | 0 celler. Tabellen ändrar ingen tryckt status. |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| "Eget beslut — avviker" som finns kvar | 0 |
| Gamla mönster i slutkontroll.py | "E2SE5A som giltig": 2, samma som v52 (källcitat). "313 avvisas": 113 mot 103 i v52. Ökningen kommer från texten "utelämnad 313 avvisas inte" och från beslutstabellens egen text i den nya fliken, så den är falsk positiv. |

### Kvarvarande ÖPPEN FRÅGA efter omgång 6 (celler per ID)

Svk3 434 · Ei2 421 · Svk31 92 · Svk9 88 · Svk13 80 · Q-D-03 59 · Svk4 36 · Svk33 18 · Svk1 15 · Svk7 14 · Svk14 9 · Svk5 8 · Svk34 6 · J2 6 · Svk27 6 · Svk35 4 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Svk32 2 · Svk18 2 · Ei3 1.

Alla ID som är märkta i matrisen finns i `oppna_fragor_v53.csv`. Femton ID i listan har ingen märkt cell, eftersom v52 inte märkte dem: Svk8, Svk10, Svk15, Svk19, Svk20, Svk22, Svk24, Svk25, Svk29, Svk37, Svk38, Ei1, Ei5, J1 och J3. De finns i fliken Beslut 2026-12-05.

### Vad som återstod efter omgång 6

- Historikflikar och kolumner med observerat utfall eller fysiska byggprov är inte omskrivna. Till exempel ligger `DTM+164:…2300` kvar i Lokala byggprov energidelning.
- Beteendeändringarna söktes fram med sökmönster. För E53, E24, E29/Svk17, E50, Svk2, Svk26, Svk29, Svk39, E36, E16, E52, Z24 och Svk40 fanns ingen text i v52 som motsade beslutet, så där ändrades bara märkningen.
- Matrisen har ingen oberoende granskning av omgång 6 ännu.
