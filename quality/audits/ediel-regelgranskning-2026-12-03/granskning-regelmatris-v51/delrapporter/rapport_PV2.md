# Rapport PV2 – PRODAT/APERAK-variantflikar, grupp 2 (51 flikar)

## Läskvitto
- Lästa instruktioner: V51BRIEF.md, PVBRIEF.md, pgrupp2.tsv.
- Källor som använts: PRODAT-APERAK 26.A rev 4 (2026-11-04) och 27.A rev 1 (2026-11-04), tekniska regler 24.A rev 7 (2026-12-03), UTILTS-APERAK 25-A-5 (2026-10-01), APERAK 05.B.5, Elmarknadshandboken 26B, EIFS 2025:1 (tryckt), SFS 2026:1281 och 2026:1282, TGT PRODAT/UTILTS 6-0-6, Excel "Uppgifter i PRODAT 26-A".
- Jämförelse mot vårt underlag: KRAVSPEC (ACK-07, ACK-24, D10), OPPNA_FRAGOR (Q3, Q14, Q20, Q22, Q24, Q28, Q30), B8–B10.
- Inga filer ändrade, varken användarens eller repots. Egna skript ligger i den egna arbetskatalogen.

## Metod
1. **Maskinellt**
   - Fältstatus i flikarna 0612, 0246 och 0384 (E2SE6A-rader: 544, 272 och 136) har jämförts mot §2.2-matrisen. Resultat: 0 avvikelser.
   - Statusen har också jämförts mellan profilerna P26/P27 och el/gas. Resultat: 0 skillnader.
   - §2.2 i P26 och P27 har jämförts sida för sida (s.17–24). Sidorna är identiska.
   - 0024: alla 245 tryckta rader har jämförts mot sin angivna sida i P26 bilaga 4 respektive U bilaga 1. Det gav 1158 textfragment och 0 avvikelser.
2. **Distinkt gruppering**
   - Regelraderna har grupperats per (fält, påstående). Varje distinkt regel har slagits upp en gång på källsidan och utfallet har tillämpats på alla rader som bär den.
   - Exempel: 796 rader i 0612 delar regeln "extra X ger ingen negativ APERAK". Alla har tryckt status "-", och regeln stämmer med P bilaga 4 s.121.
3. **Läst helt:** alla små flikar.
4. **Stickprov:** ungefär var tionde av övriga rader.

**Resultat:** 4 282 av 4 289 regelrader kontrollerade (via distinkt regel, maskinellt eller läst). 0708 och 0811 (UTILTS) är bara stickprovade, 3 av 6 respektive 3 av 7 regelrader.

## Viktigaste fynden
1. **314-helavvisning – intern motsägelse som också avviker från vårt underlag.**
   - "Kvittensregler avslut" (12 rader) anger 27 + ERC 42/A904 314.
   - Fem andra flikar (Z05C, Z09B, Z09D, Z03C/Z04C, Z04D/Z10M) säger att ingen ERC härleds.
   - P §3.5 s.105 kräver minst ett ERC även när svaret gäller hela meddelandet.
   - Vårt D10 och ACK-07 stämmer med 0594. De övriga flikarna är ofullständiga för programmering.
2. **Utelämnad F313 – intern motsägelse som avviker från vårt underlag.**
   - Matrisens egen VP-07 och vårt ACK-24/Q30 säger: ingen avvisning, eftersom T r7 §2.2 s.18 säger "En utelämnad begäran om APERAK ska inte behandlas som ett fel".
   - Ändå anger tre rader avvisning som förväntat utfall:
     - 0469 r13 och 0165 r22: 41/313.
     - 0554 r15: 27 + 41/313, vilket dessutom är fel BGM-funktion eftersom anläggningarna kan läsas in (§3.5 s.100).
3. **Fel källsidor i regelmatris- och källbeslutsflikarna** (Z09B, Z09D, Z03C/Z04C).
   - 314-regeln hänvisas till s.94 och s.105.
   - 109 hänvisas till s.30.
   - 30-minutersregeln och regeln om ett APERAK per PRODAT hänvisas till s.102.
   - Rätt sidor: bilaga 4 s.122–123 och §3.2 s.88–89. Länkarna pekar dessutom på 26.A (Document/3338) trots att sidorna avser P27.
4. **Mindre fynd**
   - Fält 316 är dubbeltranskriberat i 0024.
   - Fält 204 i Z08 hänvisar till "Z04L-exemplen" i stället för Z08H-exemplet på s.135.
   - A209-undantaget för Z14N är härlett från s.107 och inte tryckt på s.92 (OSÄKERT).

## Kontrollerat utan fel (urval)
- **Felkoder och texter:** A903-koderna 100/102–110 och A905-texterna (s.94–96), ERC 40/41/42/100 och 3055=260.
- **APERAK 05.B.5:** ZZZ i ERC och 260 i FTX, BGM 27/29/34, 30 minuter, E2SE5B/E2SE3B och bilaga 1 s.25–26.
- **Frister:**
  - Z05L inom tre dagar efter Z08H (HB 26B s.194).
  - 40 kalenderdagar (EIFS 11:11, HB §4.1.14).
  - Z03L senast 14 dagar före och högst 14 månader (HB tabell).
  - Z14 inom 21 dagar.
  - CONTRL normalt inom 3 minuter och senast inom 30 minuter (T §2.1).
- **Lag och föreskrift:**
  - SFS 2026:1281 11 kap. 22–28 §§ med ikraftträdande 1 juli 2027 enligt 2026:1282.
  - EIFS 11:3, 11:12 och 12:8.
- **UTILTS:** decimalregler (U §3.6.4) och F531-koder (U bilaga 2 s.130–133).
- **Z26/Z04A bilateralt "i övrigt":** matrisen tolkar det som vårt Q24.

## Ej hunnet eller begränsat
- 0708 och 0811 (UTILTS aggregat och prognos) är bara stickprovade.
- I 0612, 0246 och 0384 är kolumnen "När och hur fältet byggs" stickprovad. Mottagarkontrollerna är däremot lästa distinkt (96, 62 och 26 distinkta texter), och ungefär 30 av dem är källslagna.
- Gas- och P27-raderna i de stora fältmatriserna är bara kontrollerade genom att statusen är lika mellan profilerna. §2.2 är identisk i P26 och P27.
- Lokala körresultat (Gridex-observationer, SHA-värden, kodställen) har inte omprövats, eftersom de inte är källregler.
