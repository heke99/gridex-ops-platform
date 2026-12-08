# Granskning av svaren på de 38 frågorna (2026-12-05)

Granskat: `svar_38_fragor_2026-12-05.md` och tre ändringar i `svar_2026-12-05_v3.md`. Varje påstående är prövat mot källorna. Utfallet per påstående finns i `kontroll_svar_38.tsv`. Sidnummer avser tryckt sida.

Källor: P 26.A rev 4, P27 27.A rev 1 (text, modellbilder s. 33–34 och Bilaga 5), U 25-A-5, T 24.A rev 7, H 26B, TGT 6.0.6, AGT PRODAT 5.0.2 och UTILTS 5.0.0, APERAK 05.B.5, CP-SVK ver 5, Tidsserieprodukter 2026-09-28, TGT UTILTS Bilaga 1 el 3-1-0-v2026, EIFS 2025:1, SFS 2026:1281, 2026:1282, 2026:1522, 2023:242, 1999:1078, lag 1930:173, EU 2023/1162 och EU 2026/855.

Hämtat 2026-12-05:
- Energiföretagens besked om 24 timmar (2026-09-04).
- Dataskyddslagen 3 kap. 10 §.
- Edielregistrets användarhandledning 3.1.0.

## Antal per bedömning

| Bedömning | 38 svar | v3-ändringar |
|---|---|---|
| STÄNGD | 0 | 1 (Ei 2, trettionde dagen) |
| STÄNGD MED HÄRLEDNING | 8 (Svk 2, 5, 6, 9, 13, 15, 26, Ei 2) | 2 (Svk 19, Svk 38) |
| FORTFARANDE ÖPPEN | 30 | 0 |
| SVARET STÄMMER INTE | 0 hela svar | 0 |

Delpåståenden: 13 stämmer uttryckligen, 6 stämmer genom härledning, 7 stämmer inte och 3 kunde inte prövas (externa källor som inte hämtades).

**Numreringen.** Svaren följer inte brevet på slutet. Svar nr 31 besvarar brevets fråga 30 (underrättelser). Svar nr 30 gäller skede i S03, som brevet inte frågade om. Brevets fråga 31 (TGT-testdata) är obesvarad.

## Påståenden som inte stämmer

1. **Svk 9.** Svaret anger ”P/P27 §2.6 s. 41 och §3.5 s. 98”. Rätt är P s. 43, P27 s. 42 och s. 99.
2. **Svk 15.** Svaret anger ”P27 §2.6 s. 59” för Z03 och Z04. Rätt är s. 58. Sidan 59 gäller fält 218.
3. **Svk 18 och Svk 27.** Svaret anger ”U §5.4”. §5.4 är APERAK-meddelandediagrammet på s. 110. Huvudfelsregeln står i §5.2 s. 107, och s. 117–118 hör till §5.5.
4. **Svk 19.** Svaret anger att U §3.9 s. 82 kräver överenskommelse för 1:804. Sidan listar bara koderna. Kravet står i Bilaga 1 s. 125.
5. **Svk 23.** Svaret anger att TGT §2.17 säger att portalen utelämnar testflaggan. TGT säger att flaggan inte valideras. Det är AGT §2.7 som säger att den utelämnas.
6. **Svk 29 och v3 Svk 38.** Svaret anger ”H §4.1.9 s. 88”. Meningen om Z05L står på s. 88 men i §4.1.8. §4.1.9 börjar på s. 91.

## Stängt genom härledning trots att svaret håller frågan öppen

- **Svk 2 (314).** Lucka eller fel ordning ger BGM 27 och 42/314 med texten ”Felaktigt Sekvensnummer <värde>”. Saknat värde ger 41/314. Källa: P s. 122, 95–96, 100 och 105.
- **Svk 5 (227).** Kopplingskontrollen ingår i fältregeln för 227 (P s. 126). Fel koppling ger 42/227 ”Felaktigt kund-id <värde>”, i samma form som TGT 4.3.5 s. 63.
- **Svk 6 (217/242/254).** Bara fältregeln för 242 hänvisar till kombinationstabellen (P s. 124 och s. 70–71). Fel kombination ger 42/242.
- **Svk 9 (312).** Två veckors övergång enligt T §1.4. Utgången version ger BGM 27 och 42/312. Rättelsen av Bilaga 4 är inte blockerande.
- **Svk 13 (Z13).** Tre veckor räknas enligt lag 1930:173 1 § och slutar på samma veckodag. Ny Z13 får sändas först efter fristen, även efter Z14N A13 (H s. 202).
- **Svk 26.** Certifikatet är knutet till SMTP-adressen (T A.4.2 s. 52). Ett certifikat räcker därför för ombudets gemensamma adress.
- **Ei 2.** Lag 1930:173 2 § gäller frister i ”lag eller särskild författning”, och EIFS är en sådan författning.
- **Svk 3, delvis.** Svaret missar regeln i P s. 16: tabellen i §2.2 går före Bilaga 4. Därför får Z01 utan 313 inte avvisas.

## Svk 15 och v3 Svk 19: Z03 eller Z04 i Z13S

- **Normtexten.** P27 §2.3 s. 36 säger att ”enbart … mätmetod 15 minuter förekommer vid energidelning”. Texten skiljer inte begäran från svar.
- **Bilaga 5.** Exemplet visar Z13S med `CAV+Z03` (”nätägaren avgör”) på s. 139. Det positiva Z14S med samma `RFF+LI` har `CAV+Z04` och `DTM+354:15:806` på s. 141.
- **Stöd för ägarens tolkning.** Tolkningen ”Z03 i begäran, Z04 i svaret” har stöd i tre ställen:
  - Modell Z13 s. 33 tillåter Z03 och Z04.
  - Modell Z14 s. 34 tillåter bara Z01 och Z04.
  - Fältraden för 217 på s. 20 säger för Z13 ”… eller att nätägaren får avgöra mätmetoden”.
- **Vad som ska byggas.** Sänd Z13S med `CAV+Z04` och kräv `CAV+Z04` och 15/806 i Z14S. Z04 uppfyller både normtexten och modellen. Z03 behöver inte sändas.
- **Avvikelse i v3.** v3 stryker regeln att sända Z04. Den regeln ska stå kvar.

## Kvar att fråga

### Till Svenska kraftnät, Ediel kundtjänst

Ämne: Kvarvarande frågor om PRODAT, UTILTS och tekniska regler

Hej,

Vi bygger stöd för rollerna elhandelsföretag och energitjänsteföretag. Efter genomgång av P 26.A rev 4, P 27.A rev 1, U 25-A-5, T 24.A rev 7, H 26B och TGT 6.0.6 återstår följande frågor:

1. **UTILTS med fel NAD+MR.** Vilken kvittens och kod gäller när NAD+MR är en korrekt formaterad annan aktör? U Bilaga 1 s. 122 kontrollerar bara formatet.
2. **Fält 313 i PRODAT.** Gäller T §2.2 s. 18 före P Bilaga 4 s. 122 när 313 saknas i meddelanden där fältet är R?
3. **Z04A från 2027-07-01.** Vilken ERC och A904 gäller när förutsättningarna saknas, och vilka uppgifter har mottagaren för att pröva dem?
4. **Dubblerad kvalificerare.** Vilken ERC, A903/A904 och omfattning gäller för upprepad CCI++Z13 och för upprepad RFF+LI?
5. **Z09D.** Vilken kod och vilket fält gäller för två DTM+92 eller två DTM+93?
6. **Ombytta UNB 0004 och 0010 med rätt NAD.** Ska något negativt svar sändas, och i så fall vilket?
7. **Z13–Z18 med gasprofil.** Vilken kod gäller vid fel 311, vid fel 312 och när båda är fel?
8. **L654Q.** Omfattar produkten exakt 50 MW? P s. 71 anger över 50 MW, H s. 146 minst 50 MW.
9. **S17-tillstånd från januari–mars 2027.** Ska Z18 och Z15 efter 2027-04-01 bära S19 eller S17, E2SE7A och samma 325?
10. **Elproducentens utsedda företag.** Med vilket meddelande, vilken undertyp och vilken roll anmäls start och avslut enligt EIFS 7 kap. 12 §? Gäller elanvändarens godkännande och 21-dagarsfristen?
11. **Flera UNH eller olika NAD+MR i ett UTILTS-kuvert.** Vilken kvittensnivå, kod och SG1/DOC-referens gäller?
12. **311 och 509.** Ska A904 vara 311 eller 509 när båda är giltiga men oförenliga?
13. **Dygnsupplösning.** Får en transaktion för en dygnsavräknad anläggning utan mätarställningar omfatta mer än ett dygn? U §3.6.18 s. 47 och Bilaga 2 s. 131 säger olika.
14. **E66 för U108Q, UT304Q och UT305Q.** Gäller 262/510 enligt produktlistan? Kan ett korrigerat exempel publiceras?
15. **Paketeringsfel i UTILTS.** Vilken kvittensnivå, kod och vilket fält gäller vid blandad upplösning, vid BPI-suffix som inte stämmer och vid flera anledningar i ett meddelande?
16. **S02.** Vilken kod gäller för negativt värde i 515? Ska S02 utan bilateral överenskommelse avvisas, och med vilken kod?
17. **Testflagga.** Ska CONTRL på ett meddelande med 0035 = 1 själv ha 0035 = 1?
18. **UNA.** Vilket CONTRL-utfall gäller när UNA saknas och när UNA anger avvikande tecken?
19. **CRL.** Gäller T Bilaga A.3.2.1 före CP-SVK ver 5 §4.4.7 c?
20. **Å, Ä och Ö.** Vilken kvittens och kod gäller per identifierare (UNB 0004/0010, subadress och NAD)?
21. **Samma-dagsanmälan av uppsägning.** Med vilket meddelande, vilken undertyp och vilka fält görs anmälan, och vad gäller tills formatet är publicerat?
22. **Z04L inom 24 timmar.** Påverkar helger fristen? Vilken frist gäller för Z03L mottagen före 2027-01-01?
23. **Nätföretagets underrättelser enligt EIFS 11 kap. 14–17 §§.** Hur förhåller sig eSett Online Service till Ediel-kravet i EIFS 1 kap. 4 §, per paragraf? (Kopia till Ei.)
24. **TGT UTILTS Bilaga 1 el 3-1-0-v2026.** U2.2.4 och U3.2.2 har 806/15 (C513, C543, C114) men timnumrering (C534 = 24, C567 = 26, C135 = 24). Kan testdatan rättas, eller avser provet timupplösning?

Ej blockerande:
- Rätta E2SE5A i P och P27 Bilaga 4 s. 122.
- Bekräfta 42/242 för fel kombination av 217, 242 och 254.
- Förtydliga i P27 §2.3 om Z03 är tillåten i Z13S.

Med vänliga hälsningar
Gridex EL AB

### Till Energimarknadsinspektionen

Ämne: Kvarvarande frågor om EIFS 2025:1

Hej,

1. **Fält 323.** I vilket fall ska syftet ”Giltigt tillstånd saknas” (12 kap. 8 §) användas, och hur anges det när PRODAT bara har B71–B76?
2. **Tre vardagar.** Räknas de tre vardagarna vid saknad kvittens (1 kap. 4 §) från 30 minuter efter att meddelandet kom tillhanda?
3. **Samma-dagsanmälan.** Kommer Ei att meddela föreskrift om anmälan enligt elmarknadslagen 12 kap. 12 §, och finns en tillfällig kanal från 2027-01-01?

Vi tillämpar lag (1930:173) 2 § på fristerna i EIFS 2025:1 och tar gärna emot besked om Ei har en annan uppfattning.

Med vänliga hälsningar
Gridex EL AB

### Till jurist eller dataskyddsombud

Ämne: Dataskydd för mätvärden och kunduppgifter

Hej,

1. **ESCO:s mätvärden efter upphört tillstånd eller återkallat samtycke.** Vilket ändamål, vilken rättslig grund och vilken raderingstid gäller per dataklass?
2. **Bevarandetid.** Vilken bevarandetid gäller för råfiler, kvittenser, mätvärden, ärenden och kunduppgifter som inte är räkenskapsinformation, per roll?
   - Styrkt redan nu: utväxlingslogg minst 30 dagar (T §7.7.1).
   - Styrkt redan nu: räkenskapsinformation enligt bokföringslagen 7 kap. 2 §.
3. **Personnummer.** Vilken rättslig grund gäller för personnummer som kund-id i PRODAT? Är ”överenskommelse med elanvändaren” (P s. 82) samtycke enligt GDPR, eller räcker dataskyddslagen 3 kap. 10 §?

Med vänliga hälsningar
Gridex EL AB
