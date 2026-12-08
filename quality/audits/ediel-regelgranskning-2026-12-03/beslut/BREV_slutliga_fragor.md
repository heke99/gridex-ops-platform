# Slutliga frågor att skicka (2026-12-05)

Frågorna återstår efter att ägarens svar (v1–v4, 38-svaren v1–v2) har prövats mot Ediel-källorna. Kontrollen finns i `kontroll_av_svaren.tsv`, `granskning_svar_v2.md`, `kontroll_svar_38.tsv` och `kontroll_svar_v4_38v2.md`. Efter den oberoende granskningen av v53 (omgång 8) har fråga 24 eget ID, Svk-TD24, i `../regelmatris-v53/oppna_fragor_v53.csv`, och fråga 2 avser bara PRODAT eftersom UTILTS-fallet är avgjort i U §3.9 s. 72.

---

## Till Svenska kraftnät, Ediel kundtjänst

Ämne: Kvarvarande frågor om PRODAT, UTILTS och tekniska regler

Hej,

Vi bygger stöd för rollerna elhandelsföretag och energitjänsteföretag. Vi har gått igenom PRODAT/APERAK 26.A rev 4 och 27.A rev 1, UTILTS/APERAK 25-A-5, Generella tekniska regler 24.A rev 7, Svensk Elmarknadshandbok 26B och TGT 6.0.6. Följande frågor går inte att besvara ur dem:

1. **UTILTS med fel NAD+MR.** Vilken kvittens och kod gäller när NAD+MR är en korrekt formaterad identitet för en annan aktör? U Bilaga 1 s. 122 kontrollerar bara formatet.
2. **Fält 313 i PRODAT.** När 313 saknas i ett meddelande där fältet är obligatoriskt: gäller T §2.2 s. 18 (inget fel) före P Bilaga 4 s. 122 (får avvisas)? Frågan gäller bara PRODAT; för UTILTS följer vi U §3.9 s. 72.
3. **Z04A från 2027-07-01.** Vilken ERC och A904 gäller när förutsättningarna för sistahandsleverantör saknas? Vilka uppgifter har mottagaren för att pröva dem?
4. **Dubblerad kvalificerare.** Vilken ERC, A903/A904 och omfattning gäller för upprepad CCI++Z13 respektive upprepad RFF+LI, med identiska och med olika värden?
5. **Z09D.** Vilken kod och vilket fält gäller för två DTM+92 eller två DTM+93?
6. **Ombytta UNB 0004 och 0010 med rätt NAD.** Ska något negativt svar sändas, och i så fall vilket?
7. **Z13–Z18 med gasprofil.** Vilken kod gäller när 311 är fel, när 312 är fel och när båda är fel?
8. **L654Q.** Omfattar produkten exakt 50 MW? P s. 71 och Tidsserieprodukter anger över 50 MW, H s. 146 anger minst 50 MW.
9. **S17-tillstånd från januari–mars 2027.** Ska Z18 och Z15 efter 2027-04-01 bära S19 eller S17, E2SE7A och samma tillstånds-id i fält 325?
10. **Elproducentens utsedda företag.** Med vilket meddelande, vilken undertyp och vilken roll anmäls start och avslut enligt EIFS 7 kap. 12 §? Gäller elanvändarens godkännande och 21-dagarsfristen?
11. **Flera UNH eller olika NAD+MR i ett UTILTS-kuvert.** CONTRL-nivån framgår av T §2.1.2. Vilket applikationsutfall gäller: kvittenstyp, antal svar, ERC/A904 och referens i SG1/DOC?
12. **311 och 509.** När båda är giltiga men oförenliga: ska A904 vara 311 eller 509? Att A509 hämtas från originalet framgår av U §5.3.
13. **Dygnsupplösning.** Får en transaktion för en dygnsavräknad anläggning utan mätarställningar omfatta mer än ett dygn? U §3.6.18 s. 47 och Bilaga 2 s. 131 säger olika.
14. **E66 för U108Q, UT304Q och UT305Q.** Gäller 262/510 enligt produktlistan? Kan ett korrigerat exempel publiceras? Är bytet från S01 till E66 för U108Q avsiktligt?
15. **Paketeringsfel i UTILTS.** Vilken kvittensnivå, kod och vilket fält gäller vid blandad upplösning, vid BPI-suffix som inte stämmer med upplösningen och vid flera anledningar i ett meddelande?
16. **S02.** Vilken kod gäller för negativt värde i 515? Ska S02 utan bilateral överenskommelse avvisas, och med vilken kod?
17. **Testflagga.** Ska CONTRL på ett meddelande med 0035 = 1 själv ha 0035 = 1?
18. **UNA.** Saknad UNA med Ediels tecken ger negativt CONTRL. Vilket utfall gäller när UNA anger avvikande men läsbara tecken, och när UNA saknas men syntaxversionens standardavgränsare används?
19. **CRL.** Gäller T Bilaga A.3.2.1 (föregående lista med larm) före CP-SVK ver 5 §4.4.7 c (certifikatet godtas inte)?
20. **Å, Ä och Ö.** Vilken kvittens och kod gäller per identifierare: UNB 0004/0010, subadress och NAD?
21. **Samma-dagsanmälan av uppsägning.** Med vilket meddelande, vilken undertyp och vilka fält görs anmälan enligt elmarknadslagen 12 kap. 12 §, och vad gäller tills formatet är publicerat?
22. **Z04L inom 24 timmar.** Påverkar helger fristen? Vilken frist gäller för Z03L som mottagits före 2027-01-01? Motsvarar steg 1.17 i EU 2026/855 Z05L?
23. **Nätföretagets underrättelser enligt EIFS 11 kap. 14–16 §§.** Online Service för 17 § framgår av H §7.2. Hur förhåller sig underrättelserna enligt 14–16 §§ till Ediel-kravet i EIFS 1 kap. 4 §? (Kopia till Ei.)
24. **TGT UTILTS Bilaga 1 el 3-1-0-v2026.** Testfall U2.2.4 och U3.2.2 har 806/15 (C513, C543, C114) men timnumrering (C534 = 24, C567 = 26, C135 = 24). Kan testdatan rättas, eller avser provet timupplösning? Frågan gäller bara testdatan; regeln för E50 och E87 påverkas inte.

Dessa punkter hindrar inte vårt arbete, men vi vill gärna att de rättas eller förtydligas:
- E2SE5A står kvar i P och P27 Bilaga 4 s. 122.
- Bekräfta 42/242 för fel kombination av fälten 217, 242 och 254.
- Förtydliga i P27 §2.3 om Z03 är tillåten i Z13S.

Med vänliga hälsningar
Gridex EL AB

---

## Till Energimarknadsinspektionen

Ämne: Kvarvarande frågor om EIFS 2025:1

Hej,

1. **Fält 323.** I vilket fall ska syftet "Giltigt tillstånd saknas" (12 kap. 8 §) användas, och hur anges det när PRODAT bara har B71–B76?
2. **Tre vardagar.** Räknas de tre vardagarna vid saknad kvittens (1 kap. 4 §) från 30 minuter efter att meddelandet kom tillhanda, eller från någon annan tidpunkt?
3. **Samma-dagsanmälan.** Kommer Ei att meddela föreskrift om anmälan enligt elmarknadslagen 12 kap. 12 §, och finns en tillfällig kanal från 2027-01-01?

Vi tillämpar lag (1930:173) på fristerna i EIFS 2025:1 och tar gärna emot besked om Ei har en annan uppfattning.

Med vänliga hälsningar
Gridex EL AB

---

## Till jurist eller dataskyddsombud

Ämne: Dataskydd för mätvärden och kunduppgifter

Hej,

1. **ESCO:s mätvärden efter upphört tillstånd eller återkallat samtycke.** Vilket ändamål, vilken rättslig grund och vilken raderingstid gäller per dataklass?
2. **Bevarandetid.** Vilken bevarandetid gäller per roll för råfiler, kvittenser, mätvärden, ärenden och kunduppgifter som inte är räkenskapsinformation? Två tider är redan styrkta: utväxlingsloggen ska sparas minst 30 dagar (T §7.7.1), och räkenskapsinformation sparas enligt bokföringslagen 7 kap. 2 §.
3. **Personnummer och samordningsnummer.** Vilken rättslig grund gäller för att använda dem som kund-id i PRODAT? Är "överenskommelse med elanvändaren" (P s. 82) samtycke enligt GDPR, eller räcker dataskyddslagen 3 kap. 10 §?

Med vänliga hälsningar
Gridex EL AB
