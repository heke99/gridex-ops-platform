# Granskning P – PRODAT och kvittens (v51)

## Läskvitto
Brief läst. Källor: PRODAT 26.A r4 (7cf0aa5d), 27.A r1 (05d37d42), PX-Excel d79052a9 (= d5865d21), vårt underlag B9 och KRAVSPEC ACK-*.

## Metod
- R/D/O för 26.A: alla 2 850 fältrader i "PRODAT per undertyp" jämförda maskinellt mot PX-cellen. Resultat: 0 avvikelser i tryckt status och cellreferens; sidhänvisningar §2.2 s.17–24 stämmer.
- 27.A: tabellen §2.2 tolkad ur PDF-texten (tolken gav 0 avvikelser mot PX för 26.A). 26.A och 27.A har identisk statustabell. "PRODAT 27A per undertyp": 3 150 rader, 0 avvikelser.
- Transaktionstyper (223) per undertyp mot Bilaga 4 s.124 och §2.6: alla stämmer, även Z0x-Z25, Z15VH, S19 för Z13S/Z14S/Z15S/Z18S.
- ERC/A903/A905 i hela området: bara tillåtna koder; fasta texter stämmer ordagrant med §3.3 s.95 (inklusive 104 = "Liknande meddelande mottaget tidigare").
- Kvittensregler (§3.2, §3.5 BGM 27/34, F314, 30 min, Z03C före Z04, ny BGM-id vid omsändning, annan 1225 än 27/34) finns i matrisen och stämmer med källan.

## Viktigaste fynd
1. Z13S fält 217 (27.A): matrisen avvisar Z03 med ERC 42, men 27.A:s eget Z13S-exempel använder CAV+Z03. Flik "PRODAT 27A övergång" PV-005 säger tvärtom att man inte ska avvisa. Detta är en intern motsägelse och risk för felaktiga avvisningar.
2. OFULLSTÄNDIG: 36 rader per flik (26.A och 27.A) har tom kodkolumn för fält som ska sändas: 217 (14), 508 (12; 2379-koder 801/802/804/806 och värde saknas), 222 (4), 324 (4), 322 (2).
3. Fälten 320/240 (bara för gas) finns inte i fliken; utelämnandet bör stå uttryckligen.
4. 235/236 med sändkrav D trots att källan har O. Det är en designregel som bör märkas som sådan.

Matrisen stämmer i övrigt med vårt underlag (B9 B1/ACK-24 = VP-07; ACK-31 finns i Flöden och byggregler).

## Inte hunnet
Fält per meddelande, Segmentstruktur, Elementstruktur, Fältfacit och de cirka 265 variantflikarna (Z04D/Z10M, Z04L/LK, Z05*, Z08*, kvittensregler v30/v31) är inte radgranskade. Där är bara ERC-, A903- och textkoder kontrollerade maskinellt. Den fulla OFULLSTÄNDIG-genomgången på segment-, element- och teckennivå (Elementstruktur) är inte gjord. Kolumnerna segment och format är ifyllda på alla rader i båda undertypsflikarna.

## Fortsättning (del 2)
- Fynden omprövade mot modellbilderna i 27.A: Z13-modellen (s.33) anger mätmetod Z03/Z04 för hela Z13, så matrisens ERC 42 för Z03 i Z13S är FEL (bekräftat). Z18-modellen (s.36) anger bara B77–B80, så matrisen har rätt; mitt tidigare fynd om E37 är struket. 235/236 bekräftat.
- Elementstruktur: alla 664 PRODAT- och APERAK-element stämmer i klass, format och status med §2.6/§3.5. Det saknas däremot fasta värden och kvalificerare (t.ex. 0052=D, 0054=97A, 2005-kvalificerare, 2379=203, 6313-koder, 3035, 1153), komponentposition och byggbeslut på 100 rader. Kvalificerarna finns i "Fält per meddelande" och är rätta där.
- Segmentstruktur: alla segment finns, men maxförekomst och ordning saknas på alla 98 rader.
- Fält per meddelande: status lika med PX. 4 variantrader saknar status.
- Variantflikar: ingen flik kräver ERC 41 för ett fält som "PRODAT per undertyp" säger ska utelämnas. Fristerna är samstämmiga (30 min, 3 vardagar). Systematiskt stickprov var tionde rad har inte gjorts.

## Del 3 – variantflikarna (276 flikar)
- Modellbilden på 26.A s.36 är öppnad. Z18 har bara S17 och orsakerna B77–B80. "PRODAT per undertyp" rad 2600 (PF-Z18V-324) tillåter ändå E37. Det motsäger både modellen och matrisens egna variantflikar för Z15/Z18 (INTERN_MOTSÄGELSE, bekräftad).
- Alla rader i alla 276 flikar är kontrollerade maskinellt:
  - Sidhänvisningar mot P 26.A:s avsnittsgränser: 89 träffar. Nästan alla var falsklarm där flera avsnitt räknas upp i samma hänvisning. En verklig felhänvisning finns: "Z08 kod och byggbeslut" rad 19, Bilaga 1 ska vara Bilaga 4.
  - ERC- och A903-koder: bara tillåtna värden.
  - Frister (28 olika formuleringar): stickprov mot handboken 26B, EIFS 2025:1 och T. 40 kalenderdagar (HB §4.1.14), 3 vardagar (EIFS), 30 minuter och 3 minuter (P §3.2 och T §2.1) stämmer.
  - ERC 41 mot sändkrav: inga motsägelser.
- Rad för rad har jag bara läst ett slumpurval: 12 av 420 rader om felutfall och frist i kvittensflikarna (0594, 0628, 0629, 0808). Alla 12 stämmer med källan. Kravet att läsa varje sådan rad och att ta stickprov var tionde rad i övriga flikar är INTE uppfyllt. Det rör sig om cirka 25 000 rader, och de bör fördelas på flera granskare.
- Antal rader per flik, och hur många av dem som har felutfall, frist eller sändvillkor, står i tackning_P.tsv (del 3).
