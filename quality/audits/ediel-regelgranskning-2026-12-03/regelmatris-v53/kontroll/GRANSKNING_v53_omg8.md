# Oberoende granskning av regelmatris v53, omgång 8 (2026-12-05)

Granskaren har inte gjort ändringarna. Bara denna fil är skriven.

## Sammanfattning

| Klass | Antal |
|---|---|
| FEL | 0 |
| MOTSÄGELSE | 0 |
| OSÄKER | 1 |
| NOT | 3 |

## Vad som kontrollerades

1. **Loggen.** Alla 149 rader med Omgång=8 i `rattningar_v53.csv` jämfördes mot cellen i matrisen (openpyxl, read-only). 145 rader stämmer tecken för tecken. Tre rader har tomt nytt värde och cellen är tom: Beslut 2026-12-05!F10, F11, F114. Raden för A159 (B53-8-Svk-TD24) loggar hela den nya raden som JSON. Det är inga fel i innehållet (se NOT-3).
2. **Kvarvarande gamla formuleringar** i alla flikar utom loggfliken `Rättningar v53`. Följande finns inte längre utanför loggfliken: den ovillkorliga avvisningen av Z04A (G53-06), "båda elområdena" i ED-ANM-02 (G53-08) och "sänder alltid båda" utan rollavgränsning (G53-12). Handboken har inte heller kvar "strider mot §2.3" (G53-11) eller "tolkas utbytet med standardtecknen" (G53-07).
3. **Fynden G53-01–18 i matris, handbok, tabell och brev.** Stickprov gjordes för G53-02/03 (Svk4 och UTILTS), G53-05 (J2: F863, F977, F1086 och F1173 har nu ÖPPEN FRÅGA (J2)), G53-06 (Svk5 öppen-märkt i E117, E11 och H17), G53-07 (00_kuvert rad 91), G53-08/09/10 (ED-ANM-01–04), G53-11 (99 rad 102), G53-12 (Svk17 och Beslut!C102), G53-13 (E53 och Svk34 är samstämmiga med F654 och F756, märkta ÖPPEN) och G53-04/14 (Svk-TD24 och brevtexten). Inget fynd stod kvar orättat.
4. **ED-ANM-01–04** jämfördes mot SFS 2026:1281 1 kap. 3 § (definitionen av energidelning), 14 kap. 1–4, 6 och 9–10 §§ och SFS 2026:1522 13 kap. 1–12 §§. Kraven på innehåll (13 kap. 5 § första st. 1 a–b, 2 och 3, andra och tredje st.), organisatören (14 kap. 9 § första st. 1, andra st. och 10 §), avdraget per kvart och andelen (13 kap. 11 §) och de fyra undantagen (14 kap. 6 § andra st.) återges riktigt. Taket min(tilldelning, uttag) bygger nu på vägledningen s. 5–6 och anges som härlett. Det rättar G53-09.
5. **Ediel-id 21660 (1a1)** jämfördes mot T 24.A rev 7. Enligt §5.1 har ett företag alltid ett och samma Ediel-id oavsett roller. Enligt §5.4.1 s. 29 används en SMTP-adress för alla meddelandetyper i PRODAT och UTILTS, och olika adresser för olika roller är inte tillåtna. Beslutet stämmer.
6. **Breven.** I `BREV_att_skicka_2026-12-05.md` gäller fråga 2 redan bara PRODAT. Tilläggen om Svk 2 och Svk 24 ligger i avsnittet "Internt källfacit" efter `---` och skickas inte. I `BREV_slutliga_fragor.md` stämmer tilläggen i fråga 2 och 24 med U §3.9 och Svk29. Den interna hänvisningen står i inledningen, före brevtexten.
7. **Skript.** `check_v53_regler.py` gav "0 fel" (108 block, 39 DTM vid dygnsgräns, 5 positiva Z14-LIN). `check_hb.py` gav `fel: []` och bara info om fiktiva original.

## Fynd

### OSÄKER-1: ED-ANM-02 säger att avdrag inte görs, men lagen säger bara att avdrag inte behöver göras
- **Var:** BESLUTSTABELL_v53 ED-ANM-02. Samma text finns i Beslut 2026-12-05!C14 och 24_tillstand_och_energidelning.md §5.6.
- **Vad som står:** "ligger anläggningarna i olika elområden, eller bryter delningen mot 14 kap. 1–2 §§, registreras anmälan men inget avdrag görs (14 kap. 6 § andra st. 1)".
- **Källa:** Enligt 14 kap. 6 § andra st. "behöver [avdrag] inte göras". Lagen tillåter alltså att avdraget utelämnas men kräver det inte. ED-ANM-04 återger detta riktigt.
- **Förslag:** Skriv "registreras anmälan; avdraget behöver inte göras (14 kap. 6 § andra st. 1) och görs inte (driftval)". Ett annat alternativ är att ägaren bekräftar att detta är ett eget val.

### NOT-1: "egen uttagspunkt" i ED-ANM-02
- 14 kap. 4 § kräver bara att elanvändaren har avtal med en elleverantör om leverans i uttagspunkten. Ordet "egen" finns inte i lagen. Föreslagen ändring: "i en uttagspunkt där elanvändaren har avtal med en elleverantör om leverans".

### NOT-2: Gammal formulering finns kvar i loggfliken
- Fliken `Rättningar v53` i matrisen innehåller fortfarande de tidigare formuleringarna, till exempel Svk5-avvisningen och "båda elområdena". Det är avsiktligt, eftersom fliken är en historisk logg. Den som söker efter kvarvarande fel bör därför utesluta fliken.

### NOT-3: Loggformat för omgång 8
- Tre rader (Beslut 2026-12-05!F10, F11 och F114) har tomt nytt värde. Raden för A159 (Svk-TD24) har JSON för hela raden i stället för cellvärdet. Innehållet stämmer, men formatet skiljer sig från övriga rader. Det kan vara bra att ange det i kolumnen Typ.

## Slutsats
Alla 18 fynd från G53 är rättade där de gäller. Inga fel och inga nya motsägelser hittades. Fynden ovan är små och påverkar inte bygget.
