# Granskning av ägarens svar, version 2 (2026-12-05)

Granskat: `svar_2026-12-05_v2.md` mot `svar_2026-12-05.md`, `kontroll_av_svaren.tsv`, `avvikelser_i_svaren.md`, `handbokssvar_del1.tsv`, `handbokssvar_del2.tsv` och `BESLUTSTABELL_v53.tsv`, som bara lästes. Källor: P 26.A rev 4 och P27 27.A rev 1, U 25-A-5, T 24.A rev 7, H 26B, TGT 6.0.6, AGT UTILTS 5.0.0, AGT PRODAT 5.0.2, aggregat- och objektexemplen E5SE5A, Tidsserieprodukter 2026-09-28 (xls), TGT UTILTS Bilaga 1 3-1-0-v2026 (xlsx), EIFS 2025:1, SFS 2026:1281, 2026:1282, 2026:1522, 2026:1849, 1999:1078, EU 2023/1162 och EU 2026/855. Sidnummer avser tryckt sida.

## Sammanfattning

1. **Omfattning av ändringarna.** 121 tabellrader har ny lydelse. Avsnitt 1b har bytt format: beslutskoderna G/Ä/A har ersatts av källstatus och källhänvisning. Sakligt oförändrade är bara Svk 2, 7, 8, 12, 13, 14 och 15. Nya avsnitt är ”Vem behöver besvara”, ED-ANM-01–04, 11 verifieringsfall och ”Återstående besked”.
2. **Rättelser.** Version 2 rättar de flesta avvikelser vi hittade i version 1: E53 och Svk 34 (följer nu T A.3.2.1), D9 (två veckor), D12 (ingen återanvändning av UNB-id), E1, E36, E29 och Svk 17 (NAD+UD krävs), Svk 32 (0035), Svk 23 (264) och Svk 40 (3.1.1 är obligatoriskt).
3. **Bättre än vårt arbete på fem punkter.** (a) U §3.8 s. 69 säger att figur 24 visar repetitionerna i EDIFACT-standarden. Figuren är alltså inte ”ombytt”, som v53 E42 och Svk26 säger. (b) T §2.2 s. 18 säger att det först sända APERAK gäller. Vår avvikelselista sa att källan inte reglerar E24. (c) T §5.2.3 s. 27 kräver att rollen i Application Reference (311) stämmer med 509. Vi hade Svk 24 som ”inte i källorna”. (d) P Bilaga 5 s. 141 visar `DTM+164:…0000` i normaltid för ett junidatum. Det strider mot v53 E19, som räknar om civil midnatt. (e) P §2.6 s. 82 ger födelsedatum som kund-id med 3055=260 och 1131=1. Förbudet gäller bara Z13, så källan tillåter födelsedatum i Z18.
4. **ED-ANM-01–04 stämmer** mot elsystemförordningen 13 kap. 1–3, 5–7, 9 och 11 §§ och elmarknadslagen 14 kap. 6 §. Räkneexemplet stämmer: 25 % × 8 kWh = 2 kWh, och kvar blir 8 kWh. Taket min(andel, uttag) och regeln att överskott inte förs till en annan kvart saknas. Båda finns i vår bygghandbok 24 §5.4.
5. **Alla 11 verifieringsfall stämmer** mot källan. Det gäller S02-provet (41/264 och 42/508), 42/203 och 42/505, E66 med 88+2=90 observationer, `0000` i Z15C, UTILTS-ERR med 1225=9 och `STS+E01…41`, AGT UL2–UL4 och UE1–UE2, och födelsedatum med 260/1. I AGT-fallet saknas UL1 och UL6. De är också obligatoriska för leverantörsrollen (AGT §3.2 s. 14).
6. **Ett faktafel:** Ei 2 anger ”trettonde dagen” i platsbesöksfallet. EIFS 7 kap. 5 § fjärde stycket säger **trettionde** dagen.
7. **Sämre än vårt arbete:**
   - Svk 20 vill följa exemplet (Z03) före normtexten i P27 §2.3.
   - Svk 28 håller 530a i S07 öppen, trots att fälttabellen s. 59 har D för S07.
   - E9 missar 226-regeln i P Bilaga 4 s. 125.
   - E16 missar fotnot 8 (ingen E31-T till DDQ).
   - E52 missar ”om det är möjligt” i P Bilaga 3.
   - Svk 2 har kvar sidfelet s. 104, som ska vara s. 105.
   - 1a nr 1 och 1a nr 6 tar inte med ägarens beslut och komplettering från 2026-12-05.
8. **Externa källor** som version 2 lägger till kunde inte prövas lokalt. Se sista raden i tabellen.

## Tabell

| ID | Ändring v1→v2 | Utfall | Källa | Vad som ska föras in |
|---|---|---|---|---|
| Vem behöver besvara (nytt) | Mottagarlista för öppna frågor | STÄMMER | U §3.8 s. 69, §3.9 s. 90; H s. 193; EIFS 11:6, 1:4, 7:9 | Använd som utskickslista. |
| 1a nr 1 | ”Gridex EL AB först” är struken, och första bolag sägs inte framgå | STÄMMER DELVIS | Verksamhetsbeslut nr 1 (”Första bolag är Gridex EL AB”) | Behåll v53 1a1. |
| 1a nr 2 | Lägger till T A.1.4 och §5.2.2 | STÄMMER | T A.1.4 s. 41 (”Ombud kan använda sig av en SMTP-epostadress för … all trafik”); §5.2.2 s. 27 | Lägg A.1.4 s. 41 till källan för 1a2. Notera också att ett företag som bara sköter kommunikationen inte räknas som ombud, och att en aktör har högst ett UTILTS-ombud (§5.2.2). |
| 1a nr 3 | Lägger till undantagen från mottagningsplikten och 14 kap. 6 § | STÄMMER | SFS 2026:1281 12 kap. 13 § andra st.; 14 kap. 6 § (fyra undantag) | 1a3 kan prövas nu. Lagtexten bär regeln. |
| 1a nr 4 | Lägger till krav på BRP från 2027 | STÄMMER | SFS 2026:1281 11 kap. 2 § (undantag 22 § första st.), 4 § (inmatningspunkt vid energidelning) | Lägg till i 1a4. |
| 1a nr 5 | Bilateral fritext och Request med källa | STÄMMER | H §10.2.1 s. 194, §10.2.2 s. 195; U §3.3 | Ingen ändring. |
| 1a nr 6 | Lägger till T §7.4 och 92xxx | STÄMMER DELVIS | T §7.4 s. 37 stämmer. Ägarens komplettering (portal, certifikat, nyhetsbrev) saknas | Behåll v53 1a6 och lägg till T §7.4. |
| D1 | Fel mottagare och fel subadress delas upp | STÄMMER | P §3.2 s. 90 | Ingen ändring. EDI-avtalsdelen, se sista raden. |
| D3 | Normaltid UTC+1; 96 kvartar även vid sommartidsskifte | STÄMMER | U §3.6.1–2 s. 35 | Komplettera v53 D3 med att UTILTS-dygnet räknas i normaltid. |
| D6 | 91100@ediel.se; ingen subadress för UTILTS | STÄMMER | AGT UTILTS §2.6–2.8 s. 7; TGT §2.16, §3.1.1 | Ingen ändring. |
| D9 | Två veckor för föregående version | STÄMMER | T §1.4 s. 4 | Rättar vår avvikelse (övrigt). |
| D11, E12 | Sent Z14 visar inte i sig när godkännandet skedde | STÄMMER | EIFS 12:10 tredje st.; H s. 194; P fält 326 | För in i v53 D11: tiden för godkännandet tas från fält 326 i Z14, inte från ankomsttiden. |
| D12 | UNB-dubblett ger CONTRL; 42/203 och 42/505 i UTILTS | STÄMMER | T §2.1.2 s. 13; U s. 72, 77, Bilaga 1 s. 122–123 | Rättar vår avvikelse 3. Ska in i v53 D12. |
| D14, E39 | Tre vardagar gäller bara kap. 7–11 | STÄMMER | EIFS 1:4 tredje st. | Ingen ändring. |
| D2, D4, D5, D7, D8, D10, D13, D15 | Omformulerade och med källor | STÄMMER | T §§2.1–2.2, 6; U §§3.6.14, 5.2; P s. 100, 105 | Ingen ändring. |
| E1 | Validering enligt EDIFACT-grammatiken; ingen allmän alternativ ordning | STÄMMER | T §2.1.2, §7.5 | Förenligt med EGNA nr 1. |
| E2 | 40/102 bara när huvudet inte kan läsas | STÄMMER | P §3.3 s. 94 (102 ”Meddelandehuvudet kunde inte läsas”) | Lägg till i v53 E2. |
| E9 | Ingen generell 42/226 | STÄMMER DELVIS | P Bilaga 4 s. 125: 226 ”samma som i … meddelande som ska annulleras” | Behåll v53 E9. |
| E11 | Inget generellt krav på oförändrat BGM efter CONTRL | STÄMMER | TGT 1.5.1 och 4.5.1 (fel i UNT och BGM/1004 saknas) | Ersätter v1:s ”behåll BGM-ID”. |
| E16 | E31-T-profiler; 311 bara för Application Reference | STÄMMER DELVIS | U §3.7.2; fotnot 8 s. 20 saknas | Behåll v53 E16. |
| E17 | 313/42/502 som huvudfel | STÄMMER | U s. 74, Bilaga 1 (MKS 502 = E02/E03/E04) | Kan stänga Svk-frågan i v53 E17. |
| E19 | `DTM+164` med klockdelen `0000`; Z15C behåller den planerade tiden | STÄMMER | T §7.9 s. 38; P Bilaga 5 s. 141 (junidatum `…0000`, 693 omräknad till normaltid) | **v53 E19 avviker.** ”00:00 civil tid omräknad till normaltid” ger 2300 på sommaren. Ändra till 0000 normaltid enligt exemplet. |
| E24 | T §2.2: inget motsatt APERAK i efterhand | STÄMMER | T §2.2 s. 18 (”det först sända korrekta … ska användas”) | **v53 E24 avviker** (frysning, ”ankomstordningen avgör inte”). Det första utfallet gäller. En konflikt löses manuellt eller genom kancellering. |
| E29, Svk 17 | NAD+UD och NAD+IT krävs i positiv Z14 | STÄMMER | P §2.2 s. 23 | Samma som handbokssvaret. |
| E36 | Ingen generell E14; E73 och E74 går till MDR/DEA | STÄMMER | U §3.3 s. 27–28; Bilaga 2 s. 133 | Förenligt med v53 E36. |
| E41 | ERR-struktur 503, 504, 529, 528=41, 531 | STÄMMER | U §3.7.4 s. 66–68, s. 72 | Lägg till fältkartan i v53 E41. |
| E42, Svk 26 | Figur 24 = EDIFACT-standard, svensk gräns 99 999 SG8 per SG5 | STÄMMER | U §3.8 s. 69, §3.9 s. 90, s. 77 (högst 999 SG5) | **Rätta texten i v53 E42 och Svk26.** Figuren är inte ombytt. |
| E48 | Siffror ingår inte i den rekommenderade teckenlistan | STÄMMER | T A.1.3 s. 40 | Avvisa inte inkommande filnamn med siffror. |
| E50 | Födelsedatum tillåtet i Z18, förbjudet i Z13 | STÄMMER | P §2.6 s. 82 (260/1, prioritet 2); Bilaga 4 s. 126; §2.2 s. 23 (227 R i Z18) | v53 E50 är ett eget val. Ägaren avgör om spärren ska stå kvar. |
| E52 | Frånvaro av 235/236 ger ingen avvisning | STÄMMER DELVIS | P §2.2 s. 23 (O); Bilaga 3 ”om det är möjligt” saknas | Behåll v53 E52. |
| E53, Svk 34 | Följer T A.3.2.1 men kräver besked innan reservgrenen används | STÄMMER DELVIS | T A.3.2.1 s. 44; CP §4.4.7 | Behåll v53 E53. Regeln finns redan i T. |
| Övriga E (E3–E8, E10, E13–E15, E18, E20–E23, E25–E28, E30–E35, E37–E38, E40, E43–E47, E49, E51, E54) | Lydelse och källor | STÄMMER | Stickprov: TGT 8.2.1, 9.2.1 och 4.3.5; H s. 194; U Bilaga 2 | Ingen ändring. |
| Svk 1 | Uppdelning i fel subadress och ingen applikation | STÄMMER | P §3.2 s. 90; T §5.4.4 | Ingen ändring. |
| Svk 2 (oförändrad) | Ingen | STÄMMER DELVIS | P §3.5 s. 100 och 105 (s. 104 avser NAD+DO) | Sidan ska vara s. 105. |
| Svk 3, 9, 10 | Precisering | STÄMMER | P §2.5 s. 40, §3.5 | Ingen ändring. |
| Svk 4 | Nytt facit för UTILTS | STÄMMER | U s. 72 (1225=9 och 4343=AB; 5 och NA tas emot) | Lägg till UTILTS-delen i v53 Svk4. |
| Svk 5 | 11 kap. 22–28 §§; konkurs är inte ensam utlösare | STÄMMER | SFS 2026:1281 11:22–28; SFS 2026:1282 §§15–26 | **v53 Svk5** (”konkurs eller saknad BRP”) bör utgå från förlorat balansansvar som inte återställts. |
| Svk 6 | P27-exemplet Z15C med E37 | STÄMMER | P27 Bilaga 5 s. 142–143 | Ingen ändring. |
| Svk 11 | Nordisk PRODAT v4r1A | KAN INTE PRÖVAS | Dokumentet finns inte lokalt. T §7.5 stämmer | Ingen ändring. |
| Svk 16 | Rad B46 | STÄMMER | Tidsserieprodukter B46 ”> 50 MW” | Ingen ändring. |
| Svk 18 | Z14N startar ingen ny klocka | STÄMMER | H §11.3.5–6 s. 202 (slutsats, inte uttryckligt) | Ingen ändring. |
| Svk 19, Q16 | S17 från januari och S19 från april; fält 513; kundanmälan separat | STÄMMER | P27 §2.3 s. 36; ESF 13:2 | Ingen ändring. |
| Svk 20 | ”Implementera exemplet” (Z03 i Z13S) | STÄMMER DELVIS | P27 §2.3 s. 36 (”Enbart … mätmetod 15 minuter”); §2.6 s. 58 | Behåll v53 Svk20: sänd Z04. |
| Svk 21 | 513 ingår inte i Z18 | STÄMMER | P §2.2 s. 22 | Ingen ändring. |
| Svk 22, 25, 30, 31 | Avgränsningar | STÄMMER | U §3.6.18–19; Bilaga 1 s. 125 (801/804 kräver överenskommelse); Bilaga 2 s. 131–132 | Lägg till 804-villkoret i v53 Svk25. |
| Svk 23 | 264 enligt TGT | STÄMMER | TGT s. 83 | Samma som handbokssvaret. |
| Svk 24 | T §5.2.3 korskontroll 311 mot 509; aggregatexempel 4 | STÄMMER | T §5.2.3 s. 27; aggregatexempel s. 37 (313/41/509 utan ACW) | Lägg till i v53 Svk24. Bara valet av fält är öppet. |
| Svk 27, E51 | Rader 114 och 123–126 | STÄMMER | Tidsserieprodukter rad 114, 123–126 | Handbokssvaret anger rad 113, 122–125. Rätta. |
| Svk 28 | S07 hålls öppen | STÄMMER DELVIS | U s. 59 (530a D för S07), §3.2.5 s. 26 (S07 = E66-struktur), s. 96 (notering bara E66) | Behåll v53 Svk28. S07 är bilateral. |
| Svk 29 | U2.2.4 och U3.2.2 godtar E87 eller E50; 11 av 12 | STÄMMER | TGT s. 84, 96, 103; Excel testanläggning 3, C98 | Ingen ändring. |
| Svk 32 | Portalen ignorerar flaggan | STÄMMER | AGT §2.7 s. 7; T §4.2.1 | Ingen ändring. |
| Svk 33 | `UCI/0083=4`, 0085 används inte | STÄMMER | T §2.1.3 | Ingen ändring. |
| Svk 35 | En ombudsadress för alla huvudmän | STÄMMER | T A.1.4 s. 41, §5.2.2 | Ingen ändring. |
| Svk 36, 39, 40 | Precisering | STÄMMER | T §6 s. 34; AI 14-A-3 (Ver20140401); TGT §5.9 | Ingen ändring. |
| Svk 37, Ei 5 | Lägger till 12 kap. 25 § och 10 § | STÄMMER | SFS 2026:1281 12:10, 12:12, 12:25 | Lägg till i v53 Svk37. |
| Svk 38, E23 | EU-referensmodell, EIFS 11:6, 12 kap. 3 § | STÄMMER | EU 2026/855 art. 3 (”tillämpas från och med den 31 december 2026”); SFS 2026:1281 12:3 andra st.; SFS 2026:1849 | Ingen ändring. |
| Ei 1 | 12 kap. 11 § register även utan giltigt tillstånd | STÄMMER | EIFS 12:11 andra st. | Ingen ändring. |
| Ei 2 | Ankare per frist | **STÄMMER INTE** | EIFS 7:5 fjärde st.: ”senast den **trettionde** dagen” | Rätta ”trettonde” till trettionde. |
| Ei 3, Ei 4 | Stycken och en vardag | STÄMMER | EIFS 1:4; 7:5 tredje st.; 7:9 | Ingen ändring. |
| Ei 6 | SFS 2026:1849 | STÄMMER | SFS 2026:1849 10 kap. 19–21, 40 §§ | Lägg till i v53 Ei6. |
| J1 | Tabell IV objekt G och H | STÄMMER | EU 2023/1162 tabell IV (G raderingstid, H längsta livslängd) | Ingen ändring. |
| J2 | Sexårsregeln gäller nätets underlag; 12:11 tolv månader; BFL 7:6 | STÄMMER | EIFS 1:3, 12:11 allmänt råd; BFL 7 kap. 6 § | v53 J2 tillämpar sex år på Gridex. Ompröva. |
| J3 | P §2.6 s. 82 | STÄMMER | P s. 82 (”endast … efter överenskommelse”) | Ingen ändring. |
| Q13 | Excelceller | STÄMMER | P §2.2 s. 17; TGT El 4-0-5 | Ingen ändring. |
| ED-ANM-01 (ny) | Anmälningsplikt, hushållsfallet, upphörande, överlåtare | STÄMMER | ESF 13:1–3 | Ny rad i v53. |
| ED-ANM-02 (ny) | Innehåll och komplettering | STÄMMER | ESF 13:5–7 | Ny rad i v53. Notera Ei:s bemyndiganden i 13:4, 13:8 och 13:10. |
| ED-ANM-03 (ny) | Register | STÄMMER | ESF 13:9 | Ny rad i v53. |
| ED-ANM-04 (ny) | Avdrag per kvart och exemplet 10/8/25 % | STÄMMER | ESF 13:11; EML 14:6 | Ny rad i v53. Lägg till taket min(andel, uttag) och att överskott inte flyttas, enligt bygghandbok 24 §5.4. |
| Inför i regelmatrisen p. 3 | Datum 2026-12-31 och certifikat 2027-01-07 | STÄMMER | EU 2026/855 art. 3; T rev 7 s. 7, A.3 (två år från 2027-01-07, äldre certifikat fem år) | Finns i bygghandbok 00 och 99. |
| Verifieringsfall: Ombud och två bolag | Ny | STÄMMER | T §4.2.1, §5.2.2, A.1.4 | Testkrav till 1a2. |
| Verifieringsfall: Positiv och negativ Z14 | Ny | STÄMMER | P §2.2 s. 23, s. 81, 83 | Testkrav till E29. |
| Verifieringsfall: Kund-ID och tillstånd | Ny | STÄMMER | P s. 82 (DE3055=260, DE1131=1), s. 126 | Testkrav till E50, beroende på ägarens val. |
| Verifieringsfall: Fel upplösning i S02 | Ny | STÄMMER | TGT §6.1.2 s. 83 (41/264, 42/508); Excel C51 (”802 … 60 eller 15”) | Testkrav till Svk31 och E32. |
| Verifieringsfall: UTILTS gruppstorlek | Ny | STÄMMER | U s. 69, 90, 77 | Testkrav till E42. |
| Verifieringsfall: E66 med för få kvartar | Ny | STÄMMER | TGT s. 96, 103; Excel C513, C543, C114 = 806/15; C534=24, C567=26, C135=24 (timnumrering); ESCO C100=98 | Testkrav till Svk29: 88+2=90. Excelfelet bör anmälas till Svk. |
| Verifieringsfall: Sen rättelse och tid | Ny | STÄMMER | U §3.6.6, §3.6.14, §5.2 | Testkrav till D13 och E13. |
| Verifieringsfall: AGT och TGT för UTILTS | Ny | STÄMMER | AGT §3.2.2–3.2.4 s. 15–16, §3.4 s. 19–20 (”timvärden” i UL2 och UE1) | Lägg till UL1 (S03) och UL6 (E31-SCH) för leverantör (AGT §3.2 s. 14). |
| Verifieringsfall: Återtaget ESCO-avslut | Ny | STÄMMER | H s. 194 (Z15C); P s. 141; P27 s. 142–143; T §7.9 | Testkrav till E19. |
| Verifieringsfall: UTILTS med återanvänd referens | Ny | STÄMMER | U s. 72, 77; Bilaga 1 s. 122 (203), 123 (505); T §2.1.2 | Testkrav till D12. |
| Verifieringsfall: UTILTS-ERR | Ny | STÄMMER | U s. 72 (`BGM+ERR::260+…+9+AB`), s. 67–68; TGT `STS+E01::260+41+E87::260` | Testkrav till E41. |
| Återstående besked (nytt) | Lista per mottagare | STÄMMER DELVIS | Se Svk 28 | Ta bort S07-530a ur Svk-listan, eller markera den som ”bekräfta”. |
| Externa källor i v2 | EDI-avtalsmall 2024 §4.3, Expisoft-villkor §2, Sveriges TSO-DSO-rapport (J48, H33/H39), EU-vägledning och register, Edielnytt 19 nov, konferenspresentation, Ei:s övergångsnyhet | KAN INTE PRÖVAS | Finns inte lokalt | Påverkar inga byggregler. För in dem bara som hänvisning. |

**Antal rader per utfall:** STÄMMER 69, STÄMMER DELVIS 10, STÄMMER INTE 1, KAN INTE PRÖVAS 2 (totalt 82 rader).

## Nytt som bör in i v53

1. **ED-ANM-01–04** som nya rader för rollen DDQ, med källa ESF 13 kap. 1–3, 5–7, 9 och 11 §§ och EML 14 kap. 6 §. Hänvisa till bygghandbok 24 §5.3–5.4 och lägg till taket min(andel, uttag) och regeln om överskott, som version 2 saknar. Testfall: 10 kWh uttag, 8 kWh inmatning och 25 % ger 2 kWh avdrag och 8 kWh kvar. Lägg också till ett fall där andelen är större än uttaget.
2. **Verifieringsfallen** som testkrav i befintliga rader:
   - Svk31 och E32: S02 med 41/264 och 42/508.
   - D12: 42/203 och 42/505.
   - Svk29: E66 med 90 observationer.
   - E19: Z15C med `0000`.
   - E41: ERR-kartan.
   - D6 och 1a6: AGT UL1–UL4, UL6, UE1 och UE2.
   - E50: Z18 med födelsedatum, om ägaren tillåter det.
   - E42: 999, 1 000, 99 999 och 100 000 SG8.
3. **Rättelser i v53** där version 2 har stöd i källan och v53 avviker:
   - E42 och Svk26: figur 24 är EDIFACT-standard (U §3.8).
   - E24: det första APERAK gäller (T §2.2).
   - E19: `0000` i normaltid (P Bilaga 5 s. 141).
   - Svk24: T §5.2.3 och aggregatexempel 4.
   - Svk4: UTILTS 1225=9, 4343=AB, och 5 och NA tas emot.
   - D11: tiden för godkännandet tas från fält 326.
   - Svk5: utgå från förlorat balansansvar (EML 11:22–28), inte konkurs ensam.
   - J2: sexårsregeln gäller nätföretagets underlag.
4. **Ägaren avgör E50:** källan tillåter födelsedatum i Z18. v53 förbjuder det som eget val.
5. **Nya källor:**
   - SFS 2026:1281 11 kap. 2, 4 och 22 §§ (1a4).
   - 12 kap. 13 § andra stycket (1a3).
   - 12 kap. 10 och 25 §§ (Svk37).
   - SFS 2026:1849 (Ei6, Svk38).
   - T A.1.4 s. 41 (1a2, Svk35).
   - T §7.4 (1a6).
   - U Bilaga 1 s. 125 (804 kräver överenskommelse, Svk25).
6. **Inför inte:**
   - ”trettonde dagen” i Ei 2. Det ska vara trettionde.
   - Svk 20:s ”implementera exemplet”. Normtexten gäller.
   - Svk 28:s öppna S07. Fälttabellen gäller.
   - Version 2:s lydelse för E9, E16 och E52. Behåll v53.
7. **Svk-ärenden att lägga till:**
   - TGT UTILTS Bilaga 1 har kvartsupplösning men timnumrering i U2.2.4 och U3.2.2 (C534, C567, C135).
   - P §3.5 s. 104 och 105, oförändrat.
