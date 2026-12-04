# Rapport PV4: PRODAT-variantflikar, grupp 4 (51 flikar)

## Läskvitto
Jag läste V51BRIEF.md, PVBRIEF.md och pgrupp4.tsv. Flikarna kom från sheets/*.tsv. Jag jämförde mot följande källor:
- P 26.A rev 4 (7cf0aa5d), särskilt §3.3 s.93–95 (A902–A905), §3.5 s.100 (BGM/1225 27/34), Bilaga 2 s.116–118 och Bilaga 4 s.121–125.
- P 27.A (05d37d42), stickprov på frister.
- Handboken 26B: §4.1.14 s.96 och s.106, §11.3.2 s.202 och Z14-tabellen s.194.
- EIFS 2025:1 i tryckt original: 1 kap. 4 § och 11 kap. 1–11 §§.
- SFS 2026:1281, 11 kap. 22–23 §§.
- Tekniska regler 24.A rev 7: §2.1–2.2 s.12–18 och §4.2.1 (UNB 0031) s.24–25.

## Metod
- Regelraderna i varje flik togs ut maskinellt med briefens ordlista och grupperades på normaliserad text. Fältnummer och koder ersattes med # vid grupperingen. Det gav ungefär 1 000 distinkta grupper.
- Ur alla flikar tog jag sedan ut varje konkret påstående: ERC, A903 och A904, A204 27/34, BGM+++27, FTX+AAO-texter, frister i minuter, timmar, dagar och vardagar, offset samt AB/NA. Varje distinkt påstående prövades en gång mot källan, och utfallet gäller alla rader som bär det.
- Följande flikar lästes rad för rad: Kvittensråd och spärrar, PRODAT register 2+, Z05L LK källbeslut, Z08H LK källbeslut, Z03C Z04C källbeslut, Källbeslut Z01 och Z02, DGI 21 dagar, DGI avsändarens bevakning, Z09FG intern bevakningsplan, Z09FG regelmatris och Kvittensskillnader avräkning.
- Resultat: 3 346 av 4 288 regelrader är kontrollerade. Fördelningen per flik står i tackning_PV4.tsv.

## Viktigaste fynden
1. **FEL (bekräftat): ankaret för Z09F/Z09G:s 40-dagarsbevakning är fel.** Raderna gäller PRODAT 217 fältfacit r252, 253, 258 och 259 samt Z09FG intern bevakningsplan V25-PLAN-01…05, 08 och 15.
   - Matrisen räknar giltighetsdag (DTM+157) + 40 kalenderdagar och struntar uttryckligen i mottagnings- och SMTP-dagen (V25-PLAN-03).
   - Källan säger något annat. Enligt HB 26B §4.1.14 (s.96 och s.106) gäller 40 kalenderdagar från mottagandet. Om det begärda datumet ligger senare gäller det datumet. EIFS 11 kap. 11 § säger "omedelbart och senast inom 40 kalenderdagar" efter mottagen fullständig anmälan.
   - Exempel: giltighet 2026-12-31 och sändning 2026-12-04 ger rätt frist 2027-01-13. Matrisen ger 2027-02-09, alltså nästan en månad för sent.
   - Detta är också en INTERN_MOTSÄGELSE, eftersom Z09FG regelmatris r10 (Z09F-G-R-DEADLINE) formulerar regeln rätt.
2. **FEL_HÄNVISNING: DGI avsändarens bevakning pekar på fel utgåva.** Raderna pekar på HB 26A s.207 §11.3. Gällande utgåva är 26B, och regeln står i §11.3.2 tryckt s.202 och i Z14-tabellen s.194.
3. **OFULLSTÄNDIG: 21 dagar i DGI-katalogen.** Källan säger "inom 21 dagar" utan "kalender" och utan startpunkt. Att det räknas i kalenderdagar från mottagen Z13 är en tolkning och bör märkas som det.

## Kontrollerat utan avvikelse (urval)
- **ERC och A903:** semantiken stämmer överallt där den förekommer: 40/103 meddelandedubblett, 40/104 ärendedubblett, 40/105 oidentifierad anläggning, 40/107 och 40/109 (endast Z09D med 210+211). A903 finns bara vid ERC 40 och A904 bara vid 41/42 (s.93–95).
- **A905-texter:** "<<Fältnamn>> saknas", "Felaktigt <<fältnamn>> XXXX", kundid-regeln för 209/226 och "OK" stämmer med s.95 och exemplen s.102.
- **A204:** 27 vid sekvensfel i fält 314 (helavvisning) och annars 34 stämmer med s.100 och s.122.
- **Frister:**
  - APERAK inom 30 minuter (P26 §3.2 och Bilaga 1, T24A7 §2.2, EIFS 1:4).
  - CONTRL normalt inom 3 minuter och senast inom 30 minuter.
  - EIFS 11:6 "senast tredje dagen".
  - EIFS 11:9 tre kalenderdagar.
  - Z09B 10 vardagar med tak 15 kalenderdagar (SFS 2026:1281 11:22).
  - Z03L 14 dagar och 14 månader (HB s.68 och s.84).
- **Kvittensråd:** reglerna stämmer med T24A7 s.17–18 och UNB 0031. Ingen CONTRL på CONTRL, CONTRL på APERAK, ingen APERAK på APERAK och APERAK även utan begäran.
- **Fältvärden och koder:**
  - Fält 206 har offset "alltid 1" och fält 313 tillåter AB/NA, där NA inte ger avvisning.
  - Fält 213 ska vara ≥0, 214/218 >0 och 508 ska ha koderna 801/802/804/806.
  - Kodlistan för 223 per huvudtyp stämmer, även Z23 för Z08 som bara får användas efter bilateral överenskommelse.
  - Registerreglerna i Bilaga 2 stämmer, även sidhänvisningarna s.117 och s.118.

## Vad som inte hanns med
- Stickprovet på var tionde övrig rad är inte utfört i någon flik.
- I de stora fältmatriserna prövades bara de konkreta kod- och fristpåståendena. Påståenden utan kod eller frist (942 regelrader) är inte kontrollerade. Det gäller Z04L LK fältmatris, Fält för Z13/Z14, Fält för Z15/Z18, Z09FG fältmatris och Marknadsfält Z01/Z02.
- Jag har inte gjort någon systematisk jämförelse mot flikarna "PRODAT per undertyp" och "PRODAT 27A per undertyp" (punkt 3 i PVBRIEF) eller mot vårt underlag B8–B10 och Q-frågorna.
- Sidhänvisningar har bara stickprovats.
