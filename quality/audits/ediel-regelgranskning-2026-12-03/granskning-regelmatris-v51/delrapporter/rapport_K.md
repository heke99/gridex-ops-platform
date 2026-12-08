# Granskare K: rapport

## Läskvitto
Jag läste originalet med openpyxl (120 415 hyperlänkar, cellvärden för 277 loggade ändringar) och alla TSV-flikar. Källorna var T 24.A r7 (sidindelad efter sidbrytningar och jämförd med r6), P26 r4, P27 r1, U25 r5, AI 14.A r3, EIFS 2025:1, all.sha och lathunden v51.

## Viktigaste fynden
1. **Samma ID i flera flikar med olika innehåll.** 284 Fältrad-ID, till exempel `P26-E2SE6A-Z13V-311-MEDD`, finns både i *Fält vid energidelning* och i *Fält för Z13 och Z14*. Lika många finns både där och i *Fält för Z15 och Z18*. Gren och byggtext skiljer sig mellan flikarna, och grenen "energidelnings-S17" strider mot P27 §2.3 ("S17 och S18 används ej").
2. **Källregistret saknar poster för flera länkade källor.** Portal 3333 (UTILTS 25.A r3, över 3 000 länkar), 3277, 3305 och ett tiotal andra har ingen post. Sidankare som `P26-19` och de felaktiga `P26-2025`/`P26-2019` är inte definierade. Fliken *Källor* och kolumnen Käll-ID i *Versionsval* använder andra ID-scheman än registret.
3. **Fel sidor i lathunden och i kuvertfliken.** Lathunden länkar R/D/O i PRODAT till s.27, där det står ett Z05-diagram; definitionerna står på s.16 och s.42. Kuvertfliken länkar UNH-koderna till T s.15 (CONTRL), men tabellen står på s.19 i r7.
4. **Fältregler som saknas för att bygga (OFULLSTÄNDIG).**
   - CONTRL: S002/S003 i UCI saknar regeln att elementen kopieras från det mottagna UNB (T s.16).
   - CONTRL: UNB-, UNT- och UNZ-värdena är tomma.
   - CONTRL: testindikatorn saknar sitt villkor.
   - CONTRL: fältfliken saknar sändfristerna (3 och 30 minuter) och kravet att larma.
   - UNH/0057 saknar "övriga meddelanden" (EDIEL2 och E2SE3B).
   - UNB/0001 nämner inte QUOTES.
5. **Rev 7 är införd.** Tvåårsregeln för certifikat utfärdade från 2027-01-07 står med, liksom E2SE7A från 2027-04-01. Mimer finns inte kvar som T-krav. Matrisen avgränsar dock tvåårsregeln till PRODAT, medan löptexten i r7 (A.3.3, A.4.8) gäller alla systemcertifikat för EDI-systemet (OSÄKERT).
6. **Ändringsloggarna är införda.** Alla 277 ändringar finns i cellerna (241 exakt, 36 ersatta av en senare ändring). RÄTT-04 i *Rättningar i basen* visar ett inaktuellt "Nytt värde".
7. **SHA-256 och utgåvor stämmer.** Alla kontrollerbara poster i Källregister stämmer, och TECH_R7 är byteidentisk med den hämtade rev 7. Matrisen pekar inte på någon inaktuell T-version. Sidnumren i rev 6 gäller i r7 utom för A.3.5–A.3.8, där sidorna förskjutits med 1. VW-14 anger "s. 50" för A.3.7, som nu står på s.49.

## Lathunden, påstående för påstående
| # | Påstående | Utfall |
|---|---|---|
| 1 | R obligatoriskt, D villkor, O valfritt; D blir O utan tillämpligt villkor | Stämmer (T r7 §7.5 s.37; P26 §2.2 s.16) |
| 2 | X eller – betyder ej använd | Stämmer. Ny ordalydelse i r7 s.37: "används ej (X eller -)" |
| 3 | Länken T #page=37 | Stämmer (§7.5) |
| 4 | Länken PRODAT #page=27 | **Fel**: s.27 är ett Z05-diagram. Rätt sida är 16 (och 42) |
| 5 | UNA→UNB→UNH…UNT→UNZ; referenser och räknare | Stämmer (T s.13, 23–26). Länken #page=23 stämmer |
| 6 | AI/BI: "fasta kolumnpositioner", semikolon, Ver20140401 | Ver20140401 och semikolon stämmer (AI s.8). "Fasta kolumnpositioner" är missvisande eftersom formatet är semikolonavgränsat. Länken #page=8 stämmer |
| 7 | BGM/1001 anger huvudtyp, F223 undertyp, E2SE6A, E2SE7A från 2027-04-01 | Stämmer (T r7 s.19; P26 s.67). Länken #page=67 stämmer (SG14/CAV fält 223) |
| 8 | Z13: 23-DGI-PRODAT, RFF+LI ärende, RFF+ANJ avtal/fullmakt | Stämmer (P26 s.80 och s.122) |
| 9 | Z13S: S19, CCI++Z04 och CAV+Z04 | Stämmer mot P27 §2.3 s.36, men bilagans exempel visar Z03, vilket lathunden inte nämner. Länken #page=36 stämmer |
| 10 | Ordinarie Z18V använder S17 | Stämmer (P27: S17 för Z1xV) |
| 11 | UTILTS: E66, E5SE5A i r3 och r5, E72→E30, E73→E66/S02, E74→E31/S03 | Stämmer (U25 s.72; rad 1375–1392). Länken #page=72 stämmer |
| 12 | CONTRL UCI/0083 1 och 4, knyts till UCI | Stämmer (T s.12 och s.16). Länken #page=16 stämmer |
| 13 | PRODAT-APERAK 27 vid helavvisning och F314, 34 annars | Stämmer (P26 s.100 och s.122). Länken #page=122 stämmer |
| 14 | UTILTS 313/312/ERR | Sakinnehållet stämmer (U25 s.113 och s.103). Länken #page=103 visar flödet men inte koderna, som står på s.113 |
| 15 | Referenser 0020/0062/LI/Z09; UTILTS-APERAK A203, DOC, ACW | Stämmer (P26 s.80; U25 s.119). Länkarna #page=80 och #page=119 stämmer |
| 16 | SHA-256 för Excelfilen | Inte kontrollerat mot filen (utanför mitt område) |

## Hanns inte med
Radvis läsning av *Kanaler och ECP*, *Kuvert före utskick*, *ACK korrelation och status*, *Kanoniska beslut*, *CONTRL sändgränser* (158 syntetiska prov), *Byggordning*, *Tekniska gränsfall* (stickprov) och UNSM- och AI/BI-provflikarna. Där gjordes bara en riktad sökning efter rester av rev 6, som inte gav några träffar. Jämförelsen mot B8–B10 och Q-frågorna gjordes inte inom mitt område.

## Tillägg (andra omgången)

### Flikblock som lästs rad för rad
Följande flikar är lästa mot T 24.A rev 7 och AI-listan 14.A r3:
- Certifikat och kryptering
- Tekniska gränsfall
- Byggordning
- Kanaler och ECP (SMTP-raderna)
- Kuvert före utskick
- Kanoniska beslut
- CONTRL sändgränser (per regelvariant)
- AI och BI

ACK korrelation och status och AI och BI per filriktning kontrollerades med stickprov.

Sakinnehållet stämmer i stort sett överallt, bland annat:
- X.509-fälten och keyUsage
- 3DES-EDE3-CBC
- CRL-tiderna (1 h, 23 h, 24 h, en gång per dygn, A.4.8)
- tvåårsregeln
- alla 10 + 21 positioner i AI och BI
- Z04 i AI från huvudets FrånDatum 2023-11-01
- 3/30-minutersgränserna och EIFS 1 kap. 4 § (30 min från att meddelandet kommit mottagaren tillhanda)
- UCI 1/4 och dess S002/S003

De nya fynden:
1. **Z04A (MOTSÄGER_VÅRT_UNDERLAG).** Matrisen låter mottagningen bero på bilateral överenskommelse (Flöden rad 114). EIFS 11 kap. 12 § och 1 kap. 4 § gör meddelandet obligatoriskt. Källan stöder vårt underlag (Q24, B8 B4).
2. **Spärrkontroll som inte kan göras (MOTSÄGER_VÅRT_UNDERLAG).** Matrisen stoppar automatisk sändning (CERT-CRL-FEL, Flöden rad 754). T rev 7 A.3.2.1 säger att föregående CRL används och att administratören larmas, medan CP v5 §4.4.7 c säger att certifikatet inte ska godtas. Vårt underlag (TR-25, Q26) följer T. Matrisen kallar sin linje ett designval.
3. **Fältregler som saknas för att bygga (OFULLSTÄNDIG):**
   - Filnamnsregeln anger inte källans exakta teckenmängd: a-z, A-Z, -, _ och punkt, ej som inledande tecken.
   - Kanalfliken saknar EDIFACT-reglerna för SMTP. De finns bara i Flöden (T-18).
   - Mottagningsbeslut för gemener i id-fält saknas (ENV-05).
   - Regel för certifikat per bolag saknas (Q29).
4. **Sidhänvisning (FEL_HÄNVISNING).** CERT-NY-ADRESS hänvisar till s.21. Rätt är s.44 och s.52–53.
5. **Gridex-avvikelser som matrisen själv redovisar (OSÄKERT, ingen matrisrättning).** Kuvert före utskick och Kanoniska beslut visar att Gridex lokala kedja accepterar sådant som T kräver negativt CONTRL för: inledande nollor i räknare, 15-teckens referenser, avslutande blanksteg, saknad avsändare i UNB och Å i dokument-ID. Det är underlag för kodärenden, inte fel i matrisen.

### Jämförelse med vårt underlag

| Post | Matrisen | Utfall mot källan |
|---|---|---|
| Q3 | SF-06: fler-UNH-utbyte utan affärseffekt, separata syntax- och paketeringskontroller | Stämmer med Q3 (positivt CONTRL, ingen affärsbehandling). U §3.6.19 s.48 bekräftar paketeringsregeln |
| Q22 / ID-05 | P-35 och REV4-P-14 (NAD+DO, negativt APERAK, CONTRL bara när ingen applikation nås) | Stämmer (P26 §3.2 s.90) |
| Q23 / ACK-01 | Kvittera även om 0031 saknas; RT-P-UTAN-0031 ger UCI 1 | Stämmer (T §2.1 s.12) |
| Q24 | Mottagningen villkoras av överenskommelse | **Motsäger**. Källan (EIFS) stöder vårt underlag |
| Q25 | 264 gäller; 264a är äldre tryckt hänvisning | Stämmer (U bilaga 1 s.126) |
| Q26 / TR-25 | Stoppar sändning | **Motsäger** T rev 7 A.3.2.1. Vårt underlag följer T |
| Q29 | Tar inte ställning | Saknas i matrisen |
| Q30 | VP-07: avvikelse registreras, sakligt APERAK, NA blockerar inte | Stämmer med Q30 (T §2.2 s.18 och P bilaga 4 s.122) |
| ENV-05 | Bara sändregeln | Mottagningsregeln saknas |
| ENV-23 | Flöden rad 637: 0000, 2400 bara som slut i EDIEL2 | Stämmer med vår rättelse (B9 B4) och T §7.9 s.38 |
| TR-16 | CERT-CRL-PUBLICERING redovisar både en gång per dygn (A.3.4/A.4.8) och varje timme (A.3.5) | Stämmer med B9 C1 |
| B8 B3 (positivt CONTRL utan begäran) | Samma linje som rev 7 | Stämmer |
| B8, UNB-tid i lokal tid | EDIFACT-kuvert rad 19–20: 'Lokal tid' | Stämmer (T §5.2.5 s.29) |
| B8 C1 (264/264a) | Samma | Stämmer |
| B9 C9 (AI via vanlig e-post, TLS om möjligt) | T7-SMTP-TLS-OMFÅNG | Stämmer (T A.1 och A.2.2 s.42) |

### Hanns fortfarande inte med
- AI BI filprov, AI BI filfacit och AI BI positionsfacit.
- ACK korrelation och status bortom stickprovet (var tredje rad).
- ECP-raderna i Kanaler och ECP (utanför uppdraget).
- B10 (UTILTS, handbok och test) är inte jämförd. Den ligger utanför område K.
