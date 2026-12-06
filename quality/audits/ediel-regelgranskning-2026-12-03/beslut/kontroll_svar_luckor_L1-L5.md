# Kontroll av ägarens svar på L1–L5 (2026-12-06)

Svaren står i `agarens_svar_luckor_L1-L5_2026-12-06.md`. Varje påstående har prövats mot originalkällan i underlaget, enligt den stående regeln att ägarens svar alltid kontrolleras mot källan.

Källor som har lästs:
- **SFS 2026:1281:** elmarknadslagen 14 kap. 6 §.
- **Energiföretagens vägledning om energidelning, version 2026-09-21:** steg 3 (s. 3–4) och steg 7 (s. 5–6).
- **PRODAT/APERAK 27.A r1:** fältmatrisen för fält 513 och 302, och bilaga 4 om Z13VH.

| Lucka | Påstående | Källa (ordagrant eller exakt plats) | Utfall |
|---|---|---|---|
| L1 | Fält 513 används inte i Z04. Ingen fältprofil finns för övertagande av inmatning enligt 11:28. | P 27.A fältmatris, rad 513 (Riktning, typ av anläggning): "-" för Z01–Z10, inklusive Z04, R i Z13, D i Z14 och "-" i Z15 och Z18. Noteringen lyder "Anges i Z13 och i Z14 (utom i Z14N)". Ingen profil för inmatning hittades. | STÄMMER. Luckan står kvar. |
| L1 | Införandelagen 25–26 §§ föreskriver inget PRODAT för kunder som behåller sin leverantör. | Stämmer med Ö-03, som redan är stängd i omgång 15. | STÄMMER |
| L2 | Fält 302 är DTM+90/203. Förbudet mot framtida datum gäller bara Z13VH. | P 27.A: "302 Report start date … Rapportstartdatum", exempel "DTM+90:…:203". Bilaga 4: "Får i PRODAT Z13VH ej vara framtida datum." | STÄMMER. Luckan står kvar, och det tillfälliga valet (handläggning) är oförändrat. |
| L3 | Elhandlaren granskar, begär komplettering, registrerar och bekräftar. Bekräftelsen går till deltagaren i scenario 1–4 och till deltagaren eller organisatören i scenario 5–6. | Vägledningen steg 3: "Överlåtarens elhandelsföretag ska granska om den mottagna anmälan uppfyller kraven. Om anmälan inte uppfyller kraven behöver överlåtaren lämna in en komplettering." "Elhandelsföretaget ska enligt elsystemförordningen föra register över inkomna anmälningar om energidelning." "I scenario 1 till 4 lämnar elhandelsföretaget bekräftelsen till överlåtaren." "I scenario 5 och 6 kan bekräftelsen … lämnas till överlåtaren eller till organisatören." Samma text gäller förvärvaren. | STÄMMER. Ny rad ED-ANM-05 (HÄRLEDD). Frist, kvittenskod, avvisningsgrund och rättelse saknar fortfarande källa. |
| L4 | Avdrag är huvudregel och får utebli bara i fyra fall. | SFS 2026:1281 14 kap. 6 §: "En elleverantör ska vid debitering av förbrukad el för en elanvändare som tar emot delad el dra av den delade elen från elanvändarens totala uppmätta förbrukning. Ett sådant avdrag behöver inte göras om 1. … 1–3 §§, 2. … anmälningsskyldighet …, 3. … mätuppgifter …, 4. … balansansvar …" | STÄMMER. Matrisen (ED-ANM-04, ENERGI-DEBIT, V48-SE-R-DEDUCTION) har redan avdrag som huvudregel. Formuleringen "Gridex gör inget avdrag" i `LUCKOR_ATT_KOPIERA_v54.md` var fel och rättas. Inget avdrag, med handläggning, gäller bara i de fyra undantagen. |
| L4a | Taket är högst lika stort som uttaget samma kvart. Överskott regleras inte mot förvärvaren, och ersättning till överlåtaren är frivillig enligt avtal. | Vägledningen steg 7: "Beräkningen görs per kvart genom att den delade energin jämförs med förvärvarens uttag under samma kvart. Förvärvaren kan endast tillgodoräkna sig delad energi upp till den mängd el som har tagits ut under den aktuella kvarten. Överskjutande energi ska inte regleras mot förvärvaren." "Överlåtaren kan få ersättning för ett eventuellt överskott som inte kan tillgodoräknas förvärvaren. En sådan ersättning är frivillig och ska framgå av avtalet och dess villkor." | STÄMMER. SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 stängs (HÄRLEDD, samma nivå som ED-ANM-04, eftersom Ei får föreskriva metod enligt 13 kap. 12 §). |
| L4b–c | Ingen metod för flera inmatningspunkter eller för rättelse efter fakturering. | Ingen träff i underlaget. | STÄMMER. FT-07-LUCKA (bara rättelse av andel), V48-U07-LUCKA och V48-U08 står kvar. |
| L5 | Skyldigheten gäller från 2027-07-01. Kanal, format och datum för föreskriften saknas. | Elmarknadslagen 12 kap. 5 §, och som tidigare i P-13. | STÄMMER. Luckan står kvar. |

Avvikelse mot tidigare text: bara L4, där min egen sammanfattning i luckfilen hade fel. Matrisens regler var redan riktiga.
