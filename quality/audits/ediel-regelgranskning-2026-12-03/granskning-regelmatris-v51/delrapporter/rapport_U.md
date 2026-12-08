# Granskning v51, område UTILTS (bokstav U)

## Läskvitto
- Matrisens flikar, exporterade som TSV enligt flikindex. UTILTS-området och UTILTS-raderna i de gemensamma flikarna.
- UTILTS–APERAK 25-A-5 (svensk, giltig 2026-10-01), pdftotext med sidfötter. Exempelsamlingarna för objekt (250430) och aggregat (251001). Tidsserieprodukter_20260928.xls och rakneverkskoder_v1-7_230220.xls. Tekniska regler 24.A rev 7.
- Lathunden v51 och vårt underlag (OPPNA_FRAGOR Q3/Q22, B8, B10).
- r3-texten (25.A r3, dokument 3333) finns inte i underlaget. U3-kolumnerna kunde därför inte prövas.

## Metod
Egna parsers i den egna arbetskatalogen, alla körda med `python3 -I`:
- Tidsserie- och räkneverkslistorna jämförda cell för cell mot Excel-källorna.
- Statusceller i §3.7 jämförda mot matrisens fälttabeller.
- Segment- och elementrader i §3.9 jämförda maskinellt.
- UNH–UNT-segment omräknade i alla 66 exempel, och GS1-kontrollsiffror beräknade för alla exempel.
- Bilaga 1, Bilaga 2 och reglerna för APERAK och UTILTS-ERR lästa helt.

## Viktigaste fynd
1. **Kolumnförskjutning i 'Kvittens och fel' (FEL, bekräftat).** 83 rader ur Bilaga 1 och 2 har kontrollvärdet i fältnamnskolumnen och en tom kolumn för giltiga koder. Innehållet är ordagrant men går inte att läsa maskinellt per kolumn.
2. **E66 till energitjänsteföretag med E88 (FEL, troligt).** Matrisen anger negativt APERAK 42/223. Källan tillåter annan kod efter överenskommelse, och E88 är en giltig kod i Bilaga 1.
3. **Lathunden.** Påståendet om E72/E73/E74 stämmer mot §3.3. Det saknar dock att Request bara används efter bilateral överenskommelse. Påståendet om r3/r5 gäller för sändning men nämner inte r4 och inte mottagningsfönstret 1–14 oktober. Regeln "D blir O" är en tolkning utan stöd i källan.
4. **OFULLSTÄNDIG:**
   - D-villkoren som beror på tidsserieprodukten saknar en programmerbar koppling till produktlistans UTILTSFieldNumber-kolumner.
   - 'Fält per meddelande' saknar en profil för UTILTS-APERAK.

## Bekräftat utan avvikelse
- Tidsserieprodukter: 133 rader. Referensbladen: ca 1 950 rader. Räkneverkskoder: 159 rader.
- 552 + 17 statusceller i §3.7 och §5.3.
- 71 segmentrader och 161 elementrader.
- Bilaga 1 och 2: koder, felkoder och sidor.
- 66 UNT-räkningar. Inga GS1-fel.
- BPI-listor och ERC/STS-strängar.
- Q3 hanteras i matrisen på samma sätt som hos oss: positivt CONTRL och stopp.

## Omgång 2: de 82 mindre UTILTS-flikarna
**Metod:** alla rader som nämner felkod, kvittens, frist, period/upplösning, decimaler, kvalitet eller rättelse är maskinellt utsorterade och lästa mot källan. Övriga rader är stickprovade.

**Resultat:**
- Inga motsägelser mot basflikarna eller mot U5.
- Avvisningskoder som inte finns i Bilaga 2 (E99, E19) förekommer bara som negativa prov eller som r3-historik.
- Upplösningsreglerna stämmer mot Bilaga 1 s.125: 801 och 804 samt 60 minuter efter 2023-11-01 gäller bara efter överenskommelse.
- EIFS-fristerna i fliken Svenska processer stämmer mot det tryckta originalet: 7 kap. 9 § allmänt råd 14 kalenderdagar, 12 kap. 8 § en kalendervecka respektive 40 kalenderdagar.
- TGT-sidhänvisningarna stämmer i stickproven.
- Nytt fynd (OFULLSTÄNDIG): regeln om tre decimaler för procentvärden (§3.6.4) saknas.

## Inte prövat
- r3-texten saknas i underlaget. Därför är U3-kolumnerna och r3-baserade kontrollfall (E19, jämförelse mellan energi och mätarställning i flikarna Kontrollfall och Regler för UTILTS v47) inte prövade.
- Ediel-nyheterna om r4:s ikraftträdande kunde inte prövas.
