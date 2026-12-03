# R1 – UTILTS & APERAK 25-A-5 (svensk anvisning + stickprov engelsk User Guide)

> **Läsanvisning.** Detta är en läsrapport; kravspecifikationens avsnitt 1 gäller där de skiljer sig. Rättat efter att bilagan skrevs: fältnumret för enhet är 264 i anvisningen (264a står bara i exempelsamlingarna, fråga Q25). Fråga Q7 är besvarad (dubblett av dokument-id ger negativt APERAK 42, fält 203).

Källa "U" = `clean/97210ae7-261001_Ediel_UTILTS-APERAK_Anvisning_version_25-A-5.txt` (E5SE5A rev 5, giltig fr o m 2026-10-01, 135 sidor). "UE" = engelska User Guide, samma version. Sidnummer är U:s egna (kontrollerade mot `att/`-filen och innehållsförteckningen).

## 1. LÄSKVITTO

| Dokument | Rader | Läst | Anmärkning |
|---|---|---|---|
| U (svensk) | 4403 | 1–4403, i block 1–500, 501–950, 951–1400, 1401–1800, 1801–2220, 2221–2620, 2621–3040, 3041–3460, 3461–3940, 3941–4403 | Hela texten läst. |
| UE (engelsk) | 4561 | 1–270 (omslag, innehåll, kap 1, §1.8 t o m 19.B.7), 270–632 genomsökt per versionsrad (grep på versions-/datumrader, inte löpläst), 716–722, 2160–2192, 3992–4561 (Appendix 1–7 hela), samt riktade sökningar (S08, Z03, E05, 194/195, 535–538, "five workdays") | Stickprov enligt uppdrag; kap 2–5 i övrigt INTE löplästa. |
| Utkastet KRAVSPEC… | 1052 | 1–1052 | Hela. |

Delvis lästa avsnitt i U (figurer finns bara som bild):
- Lästa som bild i PDF: Figur 7 (huvud, s. 21), 8 (S02, s. 21), 9 (S03/S04, s. 22), 11 (E30, s. 23), 12–14 (E66, s. 24–25), APERAK-modellerna 5.1.1/5.1.2 (s. 104–105).
- INTE lästa som bild: Figur 1–6 (roller/flöden, s. 14–18), 15–19 (S07, E31, S01/S05, E72/E73, E74/S06, s. 26–28), modellerna 3.4.1/3.4.2 (UTILTS-ERR, s. 30–31), Figur 23 (bara textfragmenten, s. 45), Figur 25 (flödesschema kvittenser, s. 102; förklaringstexten punkt 1–8 är läst), meddelandediagrammen Figur 24 och 29 (lästa som textutdrag). Innehållet i dessa täcks av fälttabellerna §3.7 och texten, men pilar/färgmarkeringar (gröna = föreskrivna utbyten, gula = ej använda segment) har jag inte sett.
- Bilaga 3–6 är bara hänvisningar till separata exempelsamlingar (s. 133) – inte del av detta dokument.

## 2. REGLER SOM SAKNAS I UTKASTET

Format: ID-prefix | typ | källa | roll | villkor → utfall. Allt är typ T om inte annat anges ("R" = källan säger rekommendation/bör).

### Kuvert, meddelande, adressering
1. **UTL-U1** | T | U §3.6.19 s. 48 | alla | UTILTS byggs (E73, UTILTS-ERR) eller tas emot → INTE tillåtet: olika meddelandetyper (BGM 1001) i ett meddelande; olika skeden (MKS 3496) i ett meddelande; kvarts- och månadsupplösning i samma meddelande (jfr -T/-S); flera olika "anledning till transaktionen" i ett meddelande; flera anläggningar i en transaktion; flera UNH–UNT i ett UNB–UNZ; flera olika NAD+MR i en överföring. Tillåtet: flera transaktioner per meddelande; dygns- och månadsavräkning i samma meddelande men en avräkningsmetod per transaktion; en upplösning per transaktion.
2. **UTL-U2** | T | U §3.6.19 s. 48 | alla (sändare) | Flera transaktioner ska vid samma tillfälle till samma juridiska mottagare → ska paketeras i ETT meddelande (gäller sedan 2012-10-01), inom storleksgränserna.
3. **UTL-U3** | R | U §3.6.20 s. 48 | alla | Överföring UNB–UNZ → högst 1 Mb och högst 999 transaktioner (SG5/IDE); SG5 har max 999 repetitioner i segmentbeskrivningen (§3.9 s. 77). Skälet: kvittens på alla transaktioner inom 30 min.
4. **ID-U4** | T | U §3.9 NAD s. 75–76; §5.5 NAD s. 116 | alla | NAD i UTILTS/APERAK → juridisk aktör med Ediel-id `:SVK:260`; ombud får INTE stå i NAD, bara i UNB. Rollsegmentet `NAD+<roll>` har ingen C082. NAD ska förekomma exakt tre gånger i huvudet (MS, MR, roll). GLN (3055=9) eller EIC (305) bara efter bilateral överenskommelse; användes sådant id i UTILTS ska samma id användas i kvittensen.
5. **ID-U5** | T | U §3.7.1–3.7.4 (fält 311) s. 50, 52, 62, 66; §5.3 s. 108 | EL/ES | Application Reference → tillåtna värden per typ (se 5.1). I UTILTS-Request: koden för det BEGÄRDA meddelandet. I UTILTS-ERR och APERAK: samma som i det kvitterade meddelandet.
6. **ID-U6** | T | U §3.7.1/3.7.2 fält 509 s. 50, 53; §3.7.3 s. 62; §3.7.4 s. 66 | EL/ES | Underordnad roll (`NAD+DDQ`/`NAD+DGI`) → i mottagna E66/S02/S03/E31/S05 är det mottagarens (vår) roll; i E73/E74 som vi sänder och i UTILTS-ERR som vi sänder är det avsändarens (vår) roll, i ERR hämtad från mottaget meddelande.
7. **ID-U7** | T | U §3.1.1 s. 15–16 (not 4), §1.8 25-A-5/25.A.3/25.A.0 s. 6 | ES | Rapportering till ombud för elanvändare/producent → rollkod DGI (inte DEC). DEC bara vid direktrapportering till elanvändaren/producenten själv. Vid energidelning får mottagaren mätvärden i rollen energitjänsteföretag.
8. **ENV-U8** | T | U §3.9 inledning s. 70 | alla | Saknat dataelement märkt M (UN/EDIFACT) → negativt CONTRL; saknat element märkt R (Ediel) → negativt APERAK. EDI-konverteraren ska ha hela UN/CEFACT-meddelandet (D02B resp. D04A) beskrivet, även ej använda avslutande dataelement.
9. **GOV-U9** | T | U §1.4 s. 5 | alla | Versionsbyte (kräver systemändring) högst två gånger per år, normalt april och oktober, publiceras normalt minst 6 månader i förväg; revisioner (förtydliganden, rättelser) löpande.

### Huvudkontroll, fält och koder (mottagning)
10. **UTL-U10** | T | U §3.9 BGM s. 71–72 | alla | BGM 1225 = 5 → ska tas emot, får inte avvisas (sänds inte i Sverige; vi sänder alltid 9). BGM 4343 = NA → ska tas emot, får inte avvisas; vi sänder alltid AB.
11. **UTL-U11** | T | U Bil. 1 s. 121–122; §3.9 BGM s. 72; IDE s. 77; §1.8 (10.A.2, 11.B.0) | alla | Dokument-id (203) inte unikt över tid för avsändaren → negativt APERAK kod 42, fält 203, för hela meddelandet (huvudfel). Transaktionsnr (505) inte unikt över tid → negativt APERAK kod 42, fält 505, för transaktionen. Egna dokument-id, transaktionsnr och APERAK-id ska vara unika över tid över ALLA avsändarens applikationer.
12. **UTL-U12** | T | U Bil. 1 s. 121 | alla | UNH 0057 → `E5SE5A`; aktuell och föregående version tillåts under två veckors övergång; fel version → negativt APERAK (fält 312), och APERAK-svaret bär den FÖRVÄNTADE versionen i UNH (§5.3 A312 s. 108). UTILTS-ERR bär samma version som mottaget meddelande (§3.7.4 s. 66).
13. **UTL-U13** | T | U Bil. 1 s. 122; §3.9 DTM s. 73 | alla | Tidzon → `+0100` (format 406), ett värde per meddelande; annat värde från svensk avsändare = fel fält 206. "+0100 gäller endast samma tidzon som Sverige, i meddelanden från andra länder kan annan tidzon förekomma."
14. **UTL-U14** | T | U §3.9 MKS s. 74; Bil. 1 | alla | Skede per typ: E66 E02 eller E03; S02/S03/S04 E04; E31 E02 eller E03; S01/S05/S07 E03; E30/E72 E02; E73/E74/S06 = koden för begärt meddelande; ERR = samma som originalet. Marknad 23 (el) eller 27 (gas).
15. **UTL-U15** | T | U §3.6.11 s. 40–41; §3.9 STS s. 83–84 | EL/ES | Anledning till transaktionen: S02, S03, S04 alltid `Z01` (med `:SVK:260`); E31, S01, S05: `E44` dygnsavräkning, `E43` slutavräkning (andelstal); S07 `E23`; E66 till elleverantör, producent, elanvändare `E88`; E66 till annan nätägare `E44`; E66 till balansansvarig, certifikatutfärdare, energitjänsteföretag, systemansvarig `E23` – allt "om inte annat överenskommits". UTILTS-Request: samma kod som förväntat svar. UTILTS-ERR: samma kod som i mottaget meddelande. Korrigering/omsändning: samma kod som ursprungsmeddelandet (§3.6.14 s. 43). I E66 på elmarknaden sänds aldrig transaktion utan energivolym.
16. **UTL-U16** | T | U §3.6.2 s. 35 | alla | Leveransperiod med start = slut → inte tillåtet. (E30 med en enda mätarställning sänds utan leveransperiod.)
17. **UTL-U17** | T | U §3.6.3 s. 35–36 | EL | Tecken: enskilda energivärden alltid positiva (utkastet har detta). AGGREGERADE värden: produktion utan tecken; förbrukning inkl. andelstal och förluster med minustecken; avräkningsinformation: köpt volym positiv, såld negativ; belopp utgift negativ, intäkt positiv; uppreglering positiv, nedreglering negativ; undantag per tidsserieprodukt i kodlistan. Påverkar S03, E31, S05.
18. **UTL-U18** | T | U §3.6.4 s. 36 | alla | Decimaler utöver utkastet: aggregerade kvarts-/timvärden kWh 0–3 dec; andelstal hela kWh; mätarställning månadsmätt utan decimaler (hela kWh om konstant 1); mätarställning kvartsmätt med mätarens upplösning; procent 3 dec; pris upp till 6 dec; belopp upp till 2 dec. Gäller om inte avtal/föreskrift/Handbok säger annat.
19. **UTL-U19** | T | U §3.6.7 s. 37; §3.9 QTY s. 95; §1.8 25-A-4 | EL/ES | Slutmätarställning lägre än startmätarställning → INGET fel (rundgång eller mätarbyte); ingen statuskod. Ingen kontroll görs längre mellan mätarställningar och energivolym för enskilda anläggningar (avsnittet struket ur Bil. 2; E19 utgått). Summan av registerdifferenser behöver inte vara lika med transaktionens energivolym (§3.6.8 s. 37).
20. **UTL-U20** | T | U §3.6.8 s. 37; §3.9 SG8/RFF s. 91 | EL/ES | Register: alla register rapporteras, mätarställningar i tidsordning per register, ett register i taget; mätarnummer anges en gång per register (på första observationen med mätarställning). Månadsmätt: räkneverkskod enligt Svk:s lista (hög/låglast 201/202). Kvartsmätt: RegisterId bara om mätarställningar sänds, kod 901 om inget annat överenskommits. Samma registerid som i PRODAT Z04/Z06/Z10.
21. **UTL-U21** | T | U §3.6.8 s. 37; §3.9 QTY s. 95; CAV s. 99 | EL/ES | Mätarställning saknas och kan inte beräknas → `QTY+220:NULL`; i E66 då mätaravläsare `E27`; ingen STS för mätarställning i E66/S07 (STS+8 på mätarställning bara i E30). Saknat energivärde → `QTY+136:NULL` + `STS+8+46`.
22. **UTL-U22** | T | U §3.6.9 s. 37–39; §3.9 SG11/STS s. 97 | EL/ES | Tillåtna kvalitetskoder i kodkontrollen: 21, 46, 56, 113, 125. 125 bara i E30; 113 bara aggregerat (svensk utökning); 21 bara högupplösta värden i dygnsavräkningen; inga statuskoder för andelstal, priser eller belopp. S02: ingen kod när historik finns, 56 när historik saknas. Om energimängd är märkt p g a beräknad/saknad slutmätarställning ska även nästa periods energimängd märkas likadant. Temporärt värde som inte ersatts dag 12 får inte automatiskt bli "beräknat". Aggregerat dag 1–12: senaste uppdateringstidpunkt gäller; sämre status får inte leda till avvisning.
23. **UTL-U23** | T | U §3.6.12 s. 41; Bil. 1 s. 126 | EL | `RFF+TN` i E66: ska vara ifyllt för icke dygnsavräknade anläggningar när transaktionen kan knytas till PRODAT-ärende (period-start/slut sammanfaller med avtalsstart, avtalsslut eller giltighetsdatum); okänd ärendereferens eller två samtidiga ärenden → koden `P`; transaktion utan PRODAT-koppling får inte innehålla referensen. Ingen kontroll alls: varken saknat fält, fel kvalificerare eller fel värde får ge avvisning. I S02 frivilligt (O).
24. **UTL-U24** | T | U §3.6.18 s. 47–48 | EL/ES | Ordning inom transaktion: energivolymer i sammanhängande sekvens och i tidsordning; mätarställningar hålls ihop, före eller efter energivärdena (båda ordningarna ska kunna läsas); samma mätarställning med samma tidpunkt får inte förekomma två gånger i en transaktion; ingen mätarställning får ligga utanför leveransperioden (§3.6.15 s. 46).
25. **UTL-U25** | T | U §3.6.18 s. 47–48; Bil. 2 s. 130–131 | EL/ES | Leveransperiod kontra upplösning (ger E50): avräkningsmetod månad och period en månad → upplösning får vara månad, dygn, timme eller kortare (kvartsvärden månadsvis); annars: upplösning timme eller kortare → högst ett helt dygn, flera dygn får inte ligga i samma transaktion; upplösning dygn → ett dygn (§3.6.18) / minst ett dygn och högst en kalendermånad (Bil. 2); upplösning månad → högst en kalendermånad (kortare vid flytt, leverantörsbyte, mätarbyte, Z06F, avläsning mitt i månad); upplösning år → valfritt antal dagar; andelstal → hel kalendermånad; S02 → tolv framtida kalendermånader. Transaktion kvart/tim utan mätarställningar = normalt 96/24 värden; kortare än ett dygn tillåtet när mätare sätts upp/tas ned under dygnet; med mätarställningar = så många kvartar som finns mellan mätarställningarna.
26. **UTL-U26** | T | U Bil. 2 s. 131 | EL/ES | E50 används även när värden sänts in för sent enligt Handboken, och när sluttidpunkten är senare än registreringstidpunkt/senaste uppdateringstidpunkt (utom skede planering).
27. **UTL-U27** | T | U Bil. 2 s. 130 | EL/ES | Avsändaren inte behörig nätägare för nätområde/anläggning enligt strukturinformation → UTILTS-ERR `E55`. `E16` (felaktig leverantör) och `E18` (felaktig balansansvarig) används typiskt som svar på UTILTS-Request från obehörig – dvs det är vad vi får tillbaka på en E73/E74 vi inte har rätt till.
28. **UTL-U28** | T | U Bil. 2 s. 130–132 | EL/ES | Övriga funktionskoder som saknas i utkastet: `E29` produkt-id/tidsserieprodukt stämmer inte mot struktur (för aggregerat: instansens parter/områden ska finnas i strukturen och inga överflödiga fält); `E47` inget leverantörsbyte på angivet datum; `E62` även när antalet register avviker från PRODAT (för få eller för många); `E97` värdet får inte vara noll, `E98` fel tecken, `E90` orimlig storlek – dessa tre kontrolleras bara i E30 och för aggregerade värden (alltså för S03, E31, S05 hos oss, inte för E66/S02); `E14` annan orsak, ska undvikas i möjligaste mån. Fullständig kodmängd fält 531: E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98.

### Kvittenser
29. **ACK-U29** | T | U kap. 4 s. 101–103 | alla | Varje transaktion i mottaget UTILTS ska kvitteras med exakt en av: positivt APERAK, negativt APERAK, UTILTS-ERR. Enda undantag: huvudfel (ingen transaktion behandlas). Avsändaren ska kontrollera att SAMTLIGA sända transaktioner kvitterats; saknas kvittens efter 30 min, eller kommer negativt APERAK/UTILTS-ERR, "måste denna situation tas om hand". Det är inte säkert att APERAK kommer på alla transaktioner (vissa får ERR).
30. **ACK-U30** | R | U kap. 4 s. 101–102; kap. 1 punkt 25 s. 4 | alla | Kvittenser av samma typ bör hållas ihop: högst ett positivt APERAK, ett negativt APERAK och ett UTILTS-ERR per mottaget UTILTS, sända när alla transaktioner behandlats. Planerat krav (tidigast april 2027): ett enda positivt APERAK per felfritt meddelande. Mottagning ska klara både samlat och ett per transaktion.
31. **ACK-U31** | T | U kap. 4 s. 103; §3.4 s. 29 | alla | UTILTS-ERR mottaget → besvaras med CONTRL och APERAK (ERR begär APERAK), aldrig med UTILTS-ERR. APERAK mottaget → CONTRL men aldrig APERAK ("Ett APERAK får inte besvaras med ett annat APERAK", §5.2 s. 107).
32. **ACK-U32** | T | U §3.4 s. 29; §3.7.4 s. 66–68 | alla | UTILTS-ERR, utöver utkastet: sänds inom 30 min; får användas mot alla UTILTS-typer utom ERR (även mot UTILTS-Request); alla ERR-transaktioner i ett meddelande bär samma referens till ursprungligt meddelande-id; bör inte innehålla flera transaktioner som svar på en mottagen transaktion; svarskod alltid 41; identifierande fält (anläggning, nätområde, parter, tidsserieprodukt, leveransperiod, anledning) återges om de fanns i mottagen transaktion och felet inte hindrar det. Fälttabell i 5.4.
33. **ACK-U33** | T | U §5.2 s. 106–107; §5.3 s. 108–109; §5.5 s. 111–120 | alla | APERAK på UTILTS byggs → se fullständig struktur i 5.6. Saknas i utkastet: `RFF+DM` (eget unikt transaktionsnr per APERAK-transaktion, R); `FTX+AAO+++OK` vid 100; fast text `MANDATORY FIELD MISSING` vid 41 och `INCORRECT DATA <felaktigt innehåll>` vid 42; fältnummer i FTX C107 4441 med `::260` (max 17 tecken); `DOC` med meddelandetyp (+`SVK` i 1131 för S01–S07) och ursprungligt dokument-id, en gång per APERAK; `NAD+<roll>` om den fanns i mottaget meddelande; `DTM+735`; BGM utan 4343. Vid huvudfel: ingen `RFF+ACW`. I positivt APERAK: `RFF+ACW` alltid.
34. **ACK-U34** | T | U §5.2 s. 106 | alla | Huvudfel: "Upptäcks ett eller flera fel skickas ett negativt APERAK … där felaktigt fält pekas ut. Inga ytterligare kontroller görs." Felaktiga transaktioner rapporteras "med aktuell(a) felkod(er) och vilket eller vilka fält som är fel" – dvs flera ERC/FTX för samma transaktion är tillåtet (Figur 28 alt 2 visar två fel med samma ref-trans).
35. **ACK-U35** | T | U §5.2 s. 106 | alla | Negativa APERAK får skapas i ett försystem.
36. **ACK-U36** | T | U §3.6.6 s. 37 | EL/ES | Positivt APERAK i aviseringsfallet betyder INTE att värdena lagrats (undantag från ACK-17); mottagaren får vänta på aviseringen men får då inte sända ny kvittens, varken negativ eller positiv; fel i det läget meddelas avsändaren på annat sätt än Edielkvittens.

### Rättelser, omsändning, ordning
37. **MV-U37** | T | U §3.6.14 s. 43–44, not 17 s. 46 | EL/ES | Mottagaren avgör på registreringstidpunkt (512) / senaste uppdateringstidpunkt (532) om transaktionen bär nya eller uppdaterade värden. En korrigering ska ha registreringstidpunkt SENARE än tidigare sänd för samma mätarställningstidpunkt – inte lika. Ändrade aggregerade värden ska alltid ha ny senare uppdateringstidpunkt.
38. **MV-U38** | T | U §3.6.14 s. 46 (Omsändningar) | EL/ES | Omsändning av tidigare sända tidsserier: nytt transaktionsnr, samma period per transaktion som ursprungligen, registreringstidpunkten från tidigare sändning UPPREPAS. Systemet ska alltså ta emot transaktion med nytt transaktions-id och oförändrad registreringstidpunkt utan att skapa ny aktuell revision och utan avvisning. Omsändning av EDIFACT-FILER får bara göras efter överenskommelse.
39. **MV-U39** | T | U §3.6.14 s. 43 | EL/ES | Originaltransaktion och korrigering i samma meddelande → originalet står före korrigeringen; behandla transaktioner i meddelandets ordning.
40. **MV-U40** | T | U §3.6.14 s. 45 (scenarier) | EL/ES | Daglig rapportering: hela dygnet sänds om i egen transaktion med ny registreringstidpunkt; flera dygn i samma meddelande men ett dygn per transaktion. Månadsavräknat: bara det rättade värdet sänds; ändrad mätarställning vid månadsskifte → båda angränsande månader korrigeras i varsin transaktion; senare oförändrade månader sänds inte om.
41. **MV-U41** | T/R | U §3.6.14 s. 45, Figur 23 | EL | Saknat värde vid månadsskifte: (a) ingen mätarställning i perioden → föregående mätarställning + `NULL` vid senaste månadsskifte + energi `NULL`; (b) mellanliggande mätarställning → två transaktioner (känd del; resten med NULL). Saknas värden över flera månader rapporteras varje månad efter månadsskiftet med NULL-ställningar och NULL-energi. När värden kommer: Fall 1 exakt månadsskiftesvärde → resterande energi utan statuskod; Fall 2 senare mätarställning → interpolerad ställning (E28) och energi kod 56; Fall 3 flera månader → interpolerade ställningar per månadsskifte, beräknade energier i egna transaktioner. Två register och ett saknas → NULL för båda. Systemet ska alltså klara delmånadstransaktioner, NULL-energi i månadsserie och senare korrigering med ny registreringstid.
42. **MV-U42** | T | U §3.6.15 s. 46–47 | EL | Interpolering: använda mätarställningar inom perioden rapporteras; flera mätarställningar samma dygn kan förekomma; vid samtidigt leverantörsbyte går mätarställningar före bytet bara till gammal leverantör, efter bytet bara till ny.
43. **MV-U43** | T | U §3.6.10 s. 40 | EL | Mätarbyte: från lågupplöst mätare → föregående ställning, slutställning och volym i en transaktion, E88; till lågupplöst → startställning, ställning vid nästa månadsskifte och volym, E88; båda med `RFF+TN`. Mellan två högupplösta: samma transaktion bara om upplösningen är oförändrad och varken mätarställningar eller mätarnummer anges, annars egna transaktioner före/efter. Låg↔hög: olika MEDDELANDEN. PRODAT kan komma efter UTILTS (beskrivs i Handboken).
44. **MV-U44** | T/R | U §3.6.13 s. 41–43 | EL | UTILTS efter PRODAT Z06F – se 5.7. Kärnkrav på mottagaren: delperioder mitt i månad/dygn, nollvärden (inte NULL) under frånkoppling, byte E66-S↔E66-T i skilda meddelanden, `RFF+TN` per transaktion mot rätt PRODAT-ärende, och att UTILTS bara går till aktuell leverantör (inte framtida).
45. **MV-U45** | T | U §3.6.5 s. 36 | EL/ES | Kvartsvärden framräknade ur timvärde (÷4) bär timvärdets kvalitetsmärkning, ingen särskild märkning; högst 3 decimaler; summan av de fyra ska vara timvärdet.

### UTILTS-Request (om E73/E74 byggs)
46. **UTL-U46** | T | U §3.3 s. 27–28; §3.7.3 s. 62–65 | EL/ES | Används bara efter bilateral överenskommelse. En begärd meddelandetyp per Request (samma `RFF+<typ>` i alla transaktioner); inte TIM och SCH i samma Request; E73 anger antingen anläggnings-id eller reglerobjekts-id; E74 måste ange tidsserieprodukt och avräkningsmetod. Svar ska sändas även om exakt samma information redan sänts. APERAK och UTILTS-ERR som för övriga UTILTS. Fälttabell i 5.3.

## 3. FEL ELLER OSÄKERHETER I UTKASTET

| # | Utkastet | Källan | Rättelse |
|---|---|---|---|
| 1 | MV-11: "Samma dokument-id och transaktions-id tas emot igen → Ingen ny revision; samma kvittens"; exempel H och Q7 lämnar svaret öppet | U Bil. 1 s. 121: dokument-id "Kontrollera att dokument id är unikt över tid … Felkod 42 används om dokument id ej är unikt över tid"; s. 122 samma för transaktionsnr (fält 505). §1.8 10.A.2: "vid fel med unikt dokument-id så avvisas meddelandet med felkoden 42" | Upprepat dokument-id → negativt APERAK (BGM 313) för hela meddelandet, ERC 42, FTX `203::260`, utan `RFF+ACW`. Upprepat transaktionsnr i nytt meddelande → negativt APERAK 42/505 för transaktionen. Ingen ny revision. (Spänningen mot ACK-05 kvarstår som fråga för T-dokumentet; U är entydig.) |
| 2 | Exempel E, förväntat positivt APERAK: "`BGM+312`, `DOC+E66::260+N-E66-9001`, `ERC+100::260`, `RFF+ACW:N-TX-0001`" | U §5.3 s. 108–109, §5.5 s. 111–119 | Ofullständigt: obligatoriskt även `BGM+312+<unikt id>+9`, `DTM+137`, `DTM+735:?+0100:406`, `NAD+MS`, `NAD+MR`, `NAD+DGI` (rollen fanns i originalet), `FTX+AAO+++OK`, `RFF+DM:<eget APERAK-transaktionsnr>` före `RFF+ACW`. |
| 3 | Exempel E/F/B: anläggnings-id `735999000000000035::9`, `…0042`, `…0011`, `…0028` | U Bil. 1 s. 123: "Om GS1-nr kontrollera GS1-checksiffra" (algoritm s. 129) | Kontrollsiffrorna är fel (rätt: …0037, …0044, …0013, …0020 enligt algoritmen). I UTILTS (exempel E, F) skulle mottagaren med kod 9 avvisa med APERAK 42/209; för PRODAT-exemplet B gäller PRODAT-anvisningens egen kontroll (inte läst av mig). Byt till giltiga GSRN eller använd `::89`. (Även U:s eget exempel `735999133300121655` i LOC s. 78 har fel kontrollsiffra – ska vara 9; Bil. 7:s exempel `735999888777777778` är korrekt.) |
| 4 | UTL-03: "Meddelandedatum, leveransperiod, registreringstid framåt i tiden → Negativt APERAK, kod 42 med fältnummer 205 / 245 / 512" (en rad) | U Bil. 1 s. 122, 125; §5.2 s. 106 | Rätt i sak men olika omfattning: 205 är huvudfält → hela meddelandet avvisas, inga fler kontroller; 245 och 512 är transaktionsfält → bara transaktionen. Framtidskontrollen av 245 gäller E30, E31, E66, S01, S05, S07 – inte S02, S03, S04. Samma kontroll finns för 532 och 530a/530b. |
| 5 | UTL-11: koderna 56, 21, 46 | U Bil. 1 s. 127; §3.6.9 s. 38 | Kodkontrollen ska godkänna 21, 46, 56, 113, 125. 113 kan komma i aggregerade serier (E31, S05). |
| 6 | MV-07: "Får inte avvisas; lagras utan att bli aktuellt värde" | U §5.2 s. 107: "positivt APERAK skickas och mottagaren får själv avgöra om man vill spara dessa äldre värden" | Lagring av äldre värde är mottagarens val, inte krav. Markera "lagras" som designbeslut. |
| 7 | ACK-17: "Positivt APERAK … lagring sker före kvittens" (utan undantag) | U §3.6.6 s. 37 | Undantag: aviseringsfallet – positivt APERAK utan att lagring behöver ha skett; ingen senare kvittens. MV-09 nämner detta men ACK-17 bör hänvisa. |
| 8 | UTL-09: "E88 till elleverantör, E23 till energitjänsteföretag" | U §3.6.11 s. 40–41 | Lägg till "om inte annat överenskommits mellan parterna" – annan kod är inte i sig ett avvisningsfel om den är giltig enligt Bil. 1. |
| 9 | 3.6-tabellen: "RFF+AES / RFF+MG"; "Upplösning `15:806`, `60:806`, `1:802`" | U §3.9 s. 82, 91; Bil. 1 s. 125, 127 | Mätarnummer kan bära `SE` (GIAI, kontrollsiffra kontrolleras) eller `MG` (ingen kontroll). Format 801 (år) och 804 (dygn) är giltiga efter överenskommelse; värde 1 för 801/802/804, 15 eller 60 för 806. |
| 10 | ACK-13/AT-40: "E66 med tidzon `+0200`" | U Bil. 1 s. 122 | Rätt för svensk avsändare; källan öppnar för annan offset i meddelanden från andra länder. |
| 11 | 2.1 rollmatris: "Ta emot andelstal (S03, E31) ja"; "S05 ja" | U §3.1.3 s. 18–20 not 8; §1.8 11.B.8, 11.B.7 | E31 för dygnsavräkningen (TIM) sänds inte till balansansvariga och leverantörer sedan 2017-08-01; aggregerade serier till leverantörer sker enligt ändringsloggen "endast efter bilateral överenskommelse". Leverantör står kvar som mottagare av S03 (`23-DDQ-S03-S`), E31 slutliga andelstal (`23-DDQ-E31-S`) och S05 (`23-DDQ-S05-S` eller processtyp). Markera som överenskommelseberoende. |
| 12 | Läsanvisningen: "UTILTS segmentbeskrivning §3.9 … Inte läst" och "Återstående läsning: … fälttabellerna för S02, S03, E31, S05, E73" | — | Nu lästa; se avsnitt 5. |
| 13 | Källregister: "övergång … (U Bilaga 1, s. 121)" | U Bil. 1 s. 121 | Stämmer. Texten säger "Aktuell samt föregående version (under en övergångstid på två veckor) är tillåtet" och hänvisar vidare till generella anvisningen. |

Kontrollerat utan anmärkning mot U: ACK-13, ACK-14, ACK-15, ACK-16, ACK-18, UTL-01, UTL-02, UTL-04–08, UTL-10, MV-06, MV-08, MV-09, ES-17, exempel F:s ERR-form (`STS+7…`, `STS+E01::260+41+E50::260`, `RFF+TN`, `RFF+E66:<dok-id>`), exempel G.

## 4. SVAR PÅ ÖPPNA FRÅGOR

| Fråga | Svar ur U |
|---|---|
| Q1 | Delvis. U anger en enda giltig utgåva: "Denna UTILTS-anvisning gäller från den 1 oktober 2026" (kap. 1 s. 4); UNH-koden är oförändrat E5SE5A, och 25-A-3→25-A-5 är revisioner (§1.4: revisioner = förtydliganden/rättelser, inte systemändringar). Sakliga skillnader sedan 25.A.3 enligt §1.8 s. 6: 25-A-4 (2026-03-31) tog bort kontrollen mätarställning↔energi för enskilda anläggningar, avvisningsorsak E19, anledningskod Z03, S08 och fälten 535–538; 25-A-5 skrev om §3.6.13 och lade till energidelning i ESCO-rollen. Inget i U säger att 25-A-3 ska tillämpas på meddelanden daterade i dag. |
| Q3 | Nej. §3.6.19 s. 48 förbjuder men anger ingen kvittens. Bil. 1 har ingen kontrollrad för antal UNH eller antal NAD+MR. |
| Q7 | Ja: negativt APERAK kod 42, fält 203, för hela meddelandet (Bil. 1 s. 121; §1.8 10.A.2). Se rättelse 1. |
| Q10 | Delvis. Bil. 1 har två separata kodkontroller: UNB/0026 → fält 311 (s. 121) och SG2/NAD/3035 rollkod → fält 509 (s. 122; exempel `FTX+AAO++509::260+INCORRECT DATA BY`, s. 118). Någon uttrycklig korskontroll mellan 311 och 509 finns inte i U. Båda är huvudfält → hela meddelandet avvisas. |
| Q6 | Delvis. U säger bara att UTILTS efter Z06F sänds "endast till aktuell leverantör, inte till eventuell framtida leverantör" (§3.6.13 s. 41) och att E73 (begäran om saknade E66/S02) kräver bilateral överenskommelse (§3.3 s. 27) och ger E16 vid obehörig leverantör (Bil. 2 s. 130). Ingen väg till historik före leveransstart beskrivs. S02 ger ny leverantör tolv framtida månaders prognos, inte historik. |
| Q5 | Nej (U reglerar inte lagringstid). Angränsande: vid energidelning tas mätvärden emot i ESCO-rollen (§3.1.1 s. 15). |
| Q2, Q4, Q8, Q9, Q11, Q12 | Besvaras inte av U. |

## 5. STRUKTURER

Statuskoder: R obligatorisk, D villkorad, O frivillig, – används inte.

### 5.1 Application Reference (fält 311, UNB 0026) – U §3.7.1 s. 50, §3.7.2 s. 52

| Typ | Tillåtna värden |
|---|---|
| S02 | `23-DDQ-S02-S` |
| S03 | `23-DDQ-S03-S`, `23-DDK-S03-S`, `23-DDX-S03-S` |
| S04 | `23-DDK-S04-S` |
| E30 | `23-MDR-E30-S` / `-T` |
| E31 | `23-DDQ-E31-S`/`-T`, `23-DDK-E31-S`/`-T`, `23-DEA-E31-T`, `23-DDX-E31-S`/`-T` |
| E66 | `23-DEA-E66-S`/`-T`, `23-DDQ-E66-S`/`-T`, `23-DEC-E66-S`/`-T`, `23-DGI-E66-S`/`-T`, `23-DDK-E66-S`/`-T`, `23-PQ-E66-T`, `23-EZ-E66-T` |
| S01 | `23-DDK-S01-S` eller `-<processtyp>`, `23-DEA-S01-T` |
| S05 | `23-DDQ-S05-S` eller `-<processtyp>` |
| S07 | `23-DDQ-S07-S`/`-T`, `23-DEC-S07-S`/`-T`, `23-DDK-S07-S`/`-T` |
| E72/E73/E74/S06 | koden för det begärda meddelandet |
| ERR, APERAK | samma som i kvitterat meddelande |

`-T` = tim-/kvartsvärden, `-S` = månadsvärden; dygnsvärden `-T` om inte annat överenskommits (§3.6.18 s. 48). Processtyper (S01 till balansansvarig, S05) står i filen med tidsserieprodukter (§3.5.2 s. 33–34).

### 5.2 Fälttabeller §3.7.1 (Planning, s. 50–51) och §3.7.2 (Meter reading/Settlement, s. 52–61)

Huvud – R i ALLA typer (S02, S03, S04, E30, E31, E66, S01, S05, S07, E72–E74, S06, ERR): 311 UNB/0026 · 312 UNH/S009/0057 · 202 BGM/C002/1001 · 203 BGM/C106/1004 · 204 BGM/1225 · 313 BGM/4343 · 205 DTM+137 · 206 DTM+735 · 501 MKS/7293 · 502 MKS/C332/3496 · 207 SG2/NAD+MS/3039 · 208 SG2/NAD+MR/3039 · 509 SG2/NAD+rollkod.

Transaktion och observation:

| Fält | Namn | Mappning | S02 | S03 | S04 | E30 | E31 | E66 | S01 | S05 | S07 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 505 | Transaktionsnr | SG5/IDE+24/7402 | R | R | R | R | R | R | R | R | R |
| 209 | Anläggningsid | SG5/LOC+172/3225 | R | – | – | R | – | D¹ | – | – | R |
| 533 | Reglerobjektsid | SG5/LOC+175/3225 | – | – | – | – | – | D¹ | D | – | – |
| 260a | Nätområdesid | SG5/LOC+239/3225 | R | R | R | O | D | D² | D | D | D |
| 260b | Nätområde utmatning (source) | SG5/LOC+232 | – | – | – | O | D | D² | D | – | D |
| 260c | Nätområde inmatning (sink) | SG5/LOC+233 | – | – | – | O | D | D² | D | – | D |
| 262 | Balansansvarig | SG5/NAD+DDK/3039 | – | D³ | D³ | – | D³ | – | D³ | D³ | – |
| 510 | Leverantör | SG5/NAD+DDQ/3039 | – | D³ | – | – | D³ | – | – | D³ | – |
| 524 | Köpare | SG5/NAD+BY | – | – | – | – | – | – | D³ | D³ | – |
| 525 | Säljare | SG5/NAD+SE | – | – | – | – | – | – | D³ | D³ | – |
| 526 | Systemansvarig | SG5/NAD+EZ | – | – | – | – | – | – | D³ | D³ | – |
| 506 | Produkt id | SG5/LIN/C212/7140 | R | R | R | – | R | R | R | R | R |
| 511a–e | Tidsserieprodukt (5 koder) | SG5/PIA+1/C212/7140 ×5 | – | R | R | – | R | – | R | R | – |
| 245 | Leveransperiod | SG5/DTM+324 | R | R | R | D⁴ | R | D⁴ | R | R | R |
| 512 | Registreringstidpunkt | SG5/DTM+597 | – | – | – | R | – | R | – | – | R |
| 532 | Senaste uppdateringstidpunkt | SG5/DTM+368 | R | R | R | – | R | – | R | R | – |
| 508 | Upplösning | SG5/DTM+354 | R | R | R | D⁵ | R | D⁵ | R | R | R |
| 223 | Anledning till transaktionen | SG5/STS+7/C556/9013 | R | R | R | R | R | R | R | R | R |
| 264 | Enhet | SG5/MEA+AAZ/6411 | R | R | R | – | R | R | D⁶ | D⁶ | R |
| 226 | Ref. PRODAT-ärende | SG6/RFF+TN/1154 | O | – | – | – | – | D⁷ | – | – | – |
| 254 | Avräkningsmetod | SG7/CCI+++E02 / CAV 7111 | – | R | – | – | R | – | D³ | D³ | – |
| 513 | Typ av anläggning | SG7/CCI+++E12 / CAV 7111 | – | R⁸ | – | – | R | R | – | – | R |
| 507a | Antal mätpunkter | SG7/CCI+++Z01 / CAV 7110 | – | D³ | – | – | D³ | – | – | D³ | – |
| 514 | Observationsnr | SG8/SEQ/1050 | R | R | R | R | R | R | R | R | R |
| 527 | RegisterId | SG8/RFF+AES | – | – | – | D⁹ | – | D⁹ | – | – | D⁹ |
| 224 | Mätarnummer | SG8/RFF+MG alt SE | – | – | – | D⁹ | – | D⁹ | – | – | O |
| 522 / 269a | Belopp / valuta | SG8/MOA+9 5004 / 6345 | – | – | – | – | – | – | D³ | D³ | – |
| 523 / 269b | Pris / valuta | SG10/PRI 5118 / SG10/CUX+2 6345 | – | – | – | – | – | – | D³ | D³ | – |
| 515 | Planerad periodisk kvantitet | SG11/QTY+135 | R | R | R | – | – | – | – | – | – |
| 516 | Uppnådd periodisk kvantitet | SG11/QTY+136 | – | – | – | D | R¹⁰ | D | R¹⁰ | R¹⁰ | D |
| 517 | Mätarställning (`NULL` om saknas) | SG11/QTY+220 | – | – | – | D | – | D | – | – | D |
| 530a | Datum för mätarställning | SG11/DTM+597 | – | – | – | D | – | D | – | – | D |
| 520 | Kvantitetskvalitet | SG11/STS+8/C555/4405 | D | – | – | D (även mätarst.) | D¹¹ | D (bara energi/maxeffekt) | D¹¹ | D¹¹ | D |
| 309 | Mätaravläsare | SG12/CCI+++E22 / CAV 7111 | – | – | – | – | – | D | – | – | D |
| 521 | Maxeffektvärde (kW) | SG11/QTY+42 | – | – | – | – | – | D¹² | – | – | – |
| 530b | Tidpunkt för effektvärde | SG11/DTM+597 | – | – | – | – | – | D¹² | – | – | – |
| 259 | Tidsintervall (E12 Peak) | SG12/CCI+++E07 / CAV | – | – | – | – | – | D¹² | – | – | – |
| 507b | Avvikande antal mätpunkter | SG12/CCI+++Z01 / CAV 7110 | – | D | – | – | D | – | – | D | – |

¹ E66: 209 alltid utom för reglerobjekt, då 533. ² 260a anges inte när 260b+260c används (513 = Exchange/E20); 260b och 260c alltid tillsammans, obligatoriska när 513 = Exchange. ³ beror på tidsserieprodukten (OT resp. PC+PT). ⁴ E30/E66: när antal observationer > 1. ⁵ E30/E66: när energivolymer sänds. ⁶ inte när enbart belopp sänds. ⁷ icke dygnsavräknade anläggningar knutna till PRODAT-ärende, §3.6.12. ⁸ S03: alltid förbrukning (E17). ⁹ när mätarställningar sänds; mätarnummer en gång per register, på första observationen; inte i E66 med maxeffekt. ¹⁰ R bara när energimängder rapporteras (gruppen används inte vid enbart pris/belopp). ¹¹ används inte för andelstal. ¹² bara efter bilateral överenskommelse.

Modellfigurer (bild): S02-transaktion = 1 Produkt + exakt 12 Energiprognos-observationer (Figur 8 s. 21). E66 lågupplöst (Figur 12 s. 24): Nätområdesid 1..2, 1 Produkt, 1..* Register (RegisterId, Mätarnr), 2..* Mätarställningar per register, 1..* Energimängd. E66 högupplöst (Figur 13 s. 25): Register 0..*, Mätarnr 0..1, Mätarställningar 2..* när register finns. S03/S04 (Figur 9 s. 22): Balansansvarig 0..1, Leverantör 0..1 (bara S03), Antal mätpunkter 0..1, Energimängd 1..*.

### 5.3 UTILTS-Request §3.7.3 (s. 62–65)

Begär: E72→E30; E73→E66 eller S02; E74→E31 eller S03; S06→S01 eller S04 (S06 inte i bruk). Huvud som 5.2 (allt R); 509 = avsändarens roll.

| Fält | Mappning | E72 | E73 | E74 | S06 | Villkor |
|---|---|---|---|---|---|---|
| 505 Transaktionsnr | SG5/IDE+24 | R | R | R | R | |
| 209 Anläggningsid | SG5/LOC+172 | R | D | – | – | E73: alltid utom vid reglerobjekt |
| 533 Reglerobjektsid | SG5/LOC+175 | – | D | – | D | |
| 260a Nätområdesid | SG5/LOC+239 | O | D | D | D | E73: 260a om S02 begärs; 260a eller 260b+c om E66 begärs. E74: alltid 260a om S03 begärs; för E31 enligt OT |
| 260b / 260c | SG5/LOC+232 / +233 | O | D | D | D | alltid tillsammans; obligatoriska i E74 om 513 = Exchange; ej aktuella när S02, S03, S04 begärs |
| 262 Balansansvarig | SG5/NAD+DDK | – | – | D | D | enligt OT |
| 510 Leverantör | SG5/NAD+DDQ | – | – | D | – | enligt OT |
| 524/525/526 | SG5/NAD+BY/SE/EZ | – | – | – | D | enligt OT |
| 506 Produkt id | SG5/LIN | – | R | – | – | |
| 511 Tidsserieprodukt | SG5/PIA+1 ×5 | – | – | R | R | |
| 245 Leveransperiod (begärd) | SG5/DTM+324 | R | R | R | R | |
| 223 Anledning | SG5/STS+7 | R | R | R | R | = koden i förväntat svar |
| 503 Ref. till meddelandetyp | SG6/RFF/1153 (t.ex. `RFF+E66`) | R | R | R | R | E30, E31, E66, S01, S02, S03, S04 |
| 254 Avräkningsmetod | SG7/CCI+++E02/CAV | – | – | R | – | |
| 513 Typ av anläggning | SG7/CCI+++E12/CAV | – | R | R | – | |

Inga SEQ/QTY, ingen MEA, ingen DTM+597/368/354 i Request.

### 5.4 UTILTS-ERR §3.7.4 (s. 66–68)

| Fält | Mappning | ERR | Regel |
|---|---|---|---|
| 311 | UNB/0026 | R | samma som kvitterat meddelande |
| 312 | UNH/0057 | R | samma version som mottaget (var den fel → negativt APERAK i stället) |
| 202 | BGM/1001 | R | `ERR` (`BGM+ERR::260+<id>+9+AB`) |
| 203, 204, 313, 205, 206 | BGM, DTM+137, DTM+735 | R | eget unikt id; 9; AB |
| 501, 502 | MKS | R | samma som kvitterat meddelande |
| 207, 208 | SG2/NAD+MS, +MR | R | |
| 509 | SG2/NAD/3035 | R | avsändarens (vår) roll, hämtad från mottaget meddelande |
| 505 | SG5/IDE+24 | R | eget unikt id på ERR-transaktionen (refereras i APERAK-svaret) |
| 209 | SG5/LOC+172 | D | ska anges vid svar på UTILTS med enskilda anläggningar |
| 533 | SG5/LOC+175 | D | vid reglerobjekt (svar på E66 eller S01) |
| 260a/b/c, 262, 510, 524, 525, 526, 511, 245, 223 | LOC, NAD, PIA, DTM+324, STS+7 | D | samma som i mottagen transaktion; ska anges om det fanns där och felet inte gjorde det omöjligt |
| 528 Svarskod | SG5/STS+E01/C555/4405 | R | alltid `41` |
| 531 Avvisningsorsak | SG5/STS+E01/C556/9013 | R | kod ur Bil. 2 |
| 503 | SG6/RFF/1153 | R | originalets meddelandetyp |
| 504 | SG6/RFF/1154 | R | originalets dokument-id → `RFF+E66:<dok-id>` |
| 529 | SG6/RFF+TN/1154 | R | originalets transaktionsnr |

STS förekommer två gånger (`STS+7++E23::260` och `STS+E01::260+41+E50::260`), RFF två gånger. Inga LIN, MEA, SEQ, QTY, DTM+597/368/354.

### 5.5 Segmentbeskrivning UTILTS §3.9 (s. 70–100)

Ordning och repetitioner (svenska regler): UNH 1 M · BGM 1 M · DTM 2 M · MKS 1 R · SG2 (NAD) 3 R · SG5 (IDE…) 999 R: IDE 1 M, LOC 3 D, NAD 2 D, LIN 1 D, PIA 1 D, DTM 3 D, STS 2 D, MEA 1 D, SG6 (RFF) 2 D, SG7 (CCI 1 R – CAV 1 R) 3 D, SG8 (SEQ…) 99999 D: SEQ 1 M, RFF 2 D, MOA 9 D, SG10 (PRI 1 R – CUX 1 R) 9 D, SG11 (QTY 1 M, DTM 1 D, STS 1 D, SG12 (CCI 1 M – CAV 1 R) 1 D) 99 D · UNT 1 M.

| Segment | Element, format, status | Koder och villkor |
|---|---|---|
| UNH (s. 70–71) | 0062 an..14 M; S009: 0065 `UTILTS` M, 0052 `D` M, 0054 `02B` M, 0051 `UN` M, 0057 an..6 `E5SE5A` R (fält 312) | `UNH+1+UTILTS:D:02B:UN:E5SE5A'`. Versionsformat Exyyzz. |
| BGM | C002/1001 an..3 R (202): E30, E31, E66, E72, E73, E74, S01–S07, ERR; 1131 an..17 D `SVK` för S01–S07; 3055 `260` R; 1000 N. C106/1004 an..35 R (203). 1225 an..3 R (204): `9` (sänds), `5` (ska tas emot). 4343 an..3 R (313): `AB` (sänds), `NA` (ska tas emot) | `BGM+S02:SVK:260+SSA1234+9+AB'`, `BGM+ERR::260+SV1234+9+AB'`, E66: `BGM+E66::260+…` |
| DTM (huvud, 2 st) | C507: 2005 `137` / `735` M; 2380 an..35 R; 2379 `203` (CCYYMMDDHHMM) / `406` (ZHHMM) R | `DTM+137:201001011515:203'`, `DTM+735:?+0100:406'` |
| MKS | 7293 an..3 M (501): `23`, `27`. C332/3496 an..17 M (502): `E02`, `E03`, `E04`; 1131 N; 3055 `260` R | `MKS+23+E02::260'`. Skede per typ: se regel 14. |
| SG2 NAD (s. 75–76) | 3035 an..3 M: `MS`, `MR`, eller rollkod (509): DDK, DDQ, DDX, DEA, DEC, DER, DGG, DGI, EZ, MDR, PQ. C082 D: 3039 an..35 M; 1131 `SVK` D (när 3055 = 260); 3055 R: `260`, `9`, `305` | C082 inte för rollen. `NAD+MR+11111:SVK:260'`, `NAD+DDQ'` |
| IDE (s. 77) | 7495 `24` M; C206/7402 an..35 M (505) | unikt över tid oavsett applikation |
| LOC (s. 78), max 3 | 3227 an..3 M: `172`, `175`, `239`, `232`, `233`. C517/3225 an..35 R; 1131 `SVK` D (obligatorisk för 232/233/239); 3055 R: `9` (GSRN), `89` (nätägarens id), `260` (nätområde) | GSRN = 18 siffror utan AI 8018; samma kod 9/89 och samma id som i PRODAT Z04; nätområde 3 tecken. Används alltid i E30, E66, E72, E73, S02, S03, S04, S07. `LOC+172+…::9'`, `LOC+239+TES:SVK:260'` |
| SG5 NAD (s. 79), max 2 | 3035 M: `DDK`, `DDQ`, `BY`, `SE`, `EZ`. C082 R: 3039 M; 1131 `SVK` R; 3055 `260` R | Bara aggregerade serier; aldrig i E30, E66, E72, E73, S02, S07. BY och SE alltid tillsammans. |
| LIN (s. 80) | 1082 N; 1229 N; C212: 7140 an..35 R (506); 7143 N; 1131 N; 3055 `9` R | `LIN+++8716867000030:::9'`. Alla typer utom E30, E72, E74, S06, ERR. Koder: 8716867000016 power active, …023 power reactive, …030 energy active, …047 energy reactive, …054 connection capacity, …061 connection use, …078 transport capacity, …085 transport use, …139 energy reactive capacitive, …146 energy reactive inductive, 5410000100016 natural gas, 7331507000013 tid, …020 belopp, …051 frekvens, …105 värmevärde |
| PIA (s. 81) | 4347 `1` M; fem C212, vardera 7140 an..35 R + 7143 (`PC`, `PT`, `OT`, `LOD`, `BAP`) R + 1131 `SVK` R + 3055 `260` R | `PIA+1+Z04:PC:SVK:260+Z78:PT:SVK:260+Z04:OT:SVK:260+Z55:LOD:SVK:260+Z04:BAP:SVK:260'`. Bara aggregerat (S03, S04, E31, S01, S05, E74, S06), där obligatoriskt; alla fem delar. |
| SG5 DTM (s. 82), max 3 | 2005 M: `324` (245), `368` (532), `354` (508), `597` (512). 2379 R: `203` (368, 597), `719` (324), `801`/`802`/`804`/`806` (354) | `DTM+324:201001010000201002010000:719'`, `DTM+354:1:802'`, `DTM+354:15:806'`, `DTM+354:60:806'`, `DTM+597:201012241455:203'`. 354 alltid i E31, S01–S05, S07; i E30/E66 när volymer sänds; år/dygn och "60 minuter" bara efter överenskommelse. 597 i E30, E66, S07; 368 i övriga utom Request och ERR. |
| SG5 STS (s. 83–84), max 2 | C601: 9015 M `7` eller `E01`; 1131 X; 3055 `260` D (bara när 9015 = E01). C555 D: 4405 `41` M (bara vid E01). C556 R: 9013 M; 1131 `SVK` D (när 9013 = Z01); 3055 `260` R | `STS+7++E23::260'`, `STS+7++Z01:SVK:260'`, `STS+E01::260+41+E50::260'`. Anledningskoder: E23, E03, E20*, E24*, E25*, E43, E44, E64*, E67, E77*, E88, Z01 (* bara E30). |
| MEA (s. 85) | 6311 `AAZ` R; C502 N; C174/6411 an..3 M (264) | KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, SEC, CEL, HTZ. Alla typer utom E30, ERR, Request (och S01/S05 med enbart belopp). `MEA+AAZ++KWH'` |
| SG6 RFF (s. 86–87), max 2 | C506: 1153 an..3 M: `TN`, `BD`, eller meddelandetyp (S01–S07, E30, E31, E66, E72–E74); 1154 an..70 D | `RFF+TN:890123'` (226 eller 529), `RFF+E66'` (Request), `RFF+E31:205436160319'` (ERR, 504), `RFF+BD:XW1234'`. Förekommer i Request, ERR, E66, S05, S02. I ERR två gånger. |
| SG7 CCI (s. 88) | 7059 N; C502 N; C240: 7037 an..17 M: `E02`, `E12`, `Z01`; 1131 `SVK` D (för Z01); 3055 `260` R | `CCI+++E02::260'`, `CCI+++Z01:SVK:260'`. SG7 alltid i S03, S07, E31, E66, E73, E74. |
| SG7 CAV (s. 89) | C889: 7111 an..3 D: `E01` profiled (månadsavr.), `E02` non-profiled (dygnsavr.); `E17` consumption, `E18` production, `E19` combined (bara efter överenskommelse), `E20` exchange; 1131 N; 3055 `260` D (bara när 7111 används); 7110 an..35 D (antal mätpunkter) | `CAV+E01::260'`, `CAV+:::384'` |
| SEQ (s. 90) | 1229 N; C286/1050 an..10 M (514) | `SEQ++1'`. Löpnr från 1 ("starta normalt alltid på 1"). Inte i ERR eller Request. |
| SG8 RFF (s. 91), max 2 | 1153 M: `MG` (ej GS1), `SE` (GIAI), `AES` (register); 1154 an..70 R | `RFF+SE:7312345671234567'`, `RFF+MG:M-133333'`, `RFF+AES:101'` |
| MOA (s. 92), max 9 | C516: 5025 `9` M; 5004 n..35 R (522); 6345 an..3 R (269a, ISO 4217) | bara S01, S05. `MOA+9:456:SEK'` |
| SG10 PRI/CUX (s. 93–94), max 9 | PRI C509: 5125 `CAL` M; 5118 n..15 R (523). CUX C504: 6347 `2` M; 6345 an..3 R (269b) | bara S01, S05; CUX alltid efter PRI. `PRI+CAL:129'`, `CUX+2:SEK'` |
| SG11 QTY (s. 95), max 99 | C186: 6063 an..3 M: `135` (515), `136` (516), `220` (517), `42` (521), `194`, `195`; 6060 an..35 M; 6411 N | `QTY+136:400'`, `QTY+220:45001'`, `QTY+220:NULL'`. 194/195 står kvar som kvalificerare men saknar fält sedan S08 utgick. |
| SG11 DTM (s. 96) | 2005 `597` M; 2380 R (530a/530b); 2379 `203` R | bara i E66 (mätarställning eller maxeffekt med tidpunkt). `DTM+597:201005250000:203'` |
| SG11 STS (s. 97) | C601/9015 `8` M; 1131 X; 3055 X. C555/4405 an..3 M (520): 125, 56, 21, 113, 46 | `STS+8+56'`. Sänds bara när värdet inte är godkänt. Inte på mätarställning i E66/S07. |
| SG12 CCI (s. 98) | C240/7037 M: `E07` (259), `E22` (309), `Z01` (507b); 1131 `SVK` D (Z01); 3055 `260` R | `CCI+++E22::260'` |
| SG12 CAV (s. 99) | C889: 7111 D: `E12` Peak; `E26` läst av elanvändaren/producenten, `E27` läst av nätägaren, `E28` beräknat av nätägaren; 3055 `260` D; 7110 an..35 D (507b) | `CAV+E27::260'`. Mätaravläsare alltid när mätarställning sänds; NULL-ställning → E27; interpolerad → E28. |
| UNT (s. 100) | 0074 n..6 M (antal segment inkl. UNH och UNT); 0062 an..14 M (= UNH) | |

### 5.6 APERAK på UTILTS – §5.2–5.5 (s. 106–120)

Fält (§5.3 s. 108–109): A311 UNB/0026 R (samma som mottaget) · A312 UNH/0057 R (samma version; vid fel version den förväntade) · A202 BGM/1001 R `312`/`313` · A203 BGM/1004 R (unikt över tid, alla applikationer) · A204 BGM/1225 R `9` · A205 DTM+137 R · A206 DTM+735 R · A503 SG1/DOC/C002/1001 D (om uppgiften finns i mottaget) · A504 SG1/DOC/C503/1004 D (dito) · A207 SG3/NAD+MS R · A208 SG3/NAD+MR R · A509 SG3/NAD+rollkod D (om fältet fanns) · A902 SG4/ERC/9321 R · A904 SG4/FTX+AAO/C107/4441 D (när koden inte är 100) · A905 SG4/FTX+AAO/C108/4440 R · A906 SG5/RFF+DM/1154 R · A505 SG5/RFF+ACW/1154 D (alltid i positivt; inte vid huvudfel).

| Segment | Antal | Innehåll |
|---|---|---|
| UNH | 1 M | `UNH+1+APERAK:D:04A:UN:E5SE5A'` |
| BGM | 1 M | 1001 `312` positiv / `313` negativ; 1131, 3055, 1000 N; 1004 an..35 R; 1225 `9` R; 4343 N. `BGM+313+1234+9'` |
| DTM | 2 R | `DTM+137:…:203'`, `DTM+735:?+0100:406'` |
| SG1 DOC | 1 D | C002 D: 1001 R (E30, E31, E66, E72–E74, S01–S07, ERR); 1131 `SVK` D (för S01–S07); 3055 `260` R. C503 D: 1004 an..35 R. `DOC+E66::260+12345'`, `DOC+S01:SVK:260+MEDD2001235'`. Sänds om meddelandenr och/eller typ finns i mottaget meddelande. |
| SG3 NAD | 3 R | MS, MR (`:SVK:260`), rollkod utan C082 (om den fanns i mottaget) |
| SG4 ERC | 99999 R, minst ett | C901/9321 an..8 M: `100`, `41`, `42`; 3055 `260` R. `ERC+100::260'` |
| SG4 FTX | 1 R per ERC | 4451 `AAO` M; 4453 X; C107 D: 4441 an..17 M (fältnr, obligatoriskt när koden inte är 100), 1131 X, 3055 `260` R; C108/4440 an..512 M. `FTX+AAO+++OK'` · `FTX+AAO++209::260+MANDATORY FIELD MISSING'` · `FTX+AAO++509::260+INCORRECT DATA BY'` (XXX = det felaktiga fältets innehåll) |
| SG5 RFF | 2 R | `RFF+DM:<eget APERAK-transaktionsnr>'` (unikt inom APERAK-meddelandet), `RFF+ACW:<UTILTS-transaktionsnr>'` |
| UNT | 1 M | |

Regler (§5.2): positivt och negativt blandas aldrig; ett APERAK får avse alla, några eller en transaktion; APERAK besvaras aldrig med APERAK; positivt APERAK = mottagen och lagrad (undantag regel 36); äldre transaktion efter nyare får inte avvisas.

### 5.7 §3.6.13 UTILTS efter PRODAT Z06F (s. 41–43)

Utlösare: ändrad (1) mätmetod, (2) tidslängd på mätvärdena, (3) avräkningsmetod, (4) mätarkonstant, (5) antal siffror (om mätaren varvat sedan föregående avläsning), (6) installationsstatus, (7) produktkod, (8) räkneverkskod. Generellt: efter avläsningen sänds så snart som möjligt en transaktion med energin mellan föregående mätarställning (närmast föregående månads- eller dygnsskifte) och aktuell; `RFF+TN` till PRODAT-transaktionen i alla transaktioner där föregående eller senaste mätarställning är avläst p g a Z06F (icke dygnsavräknade); all energi rapporteras även om den är noll; bara till aktuell leverantör.

| Fall | Regel |
|---|---|
| 1 Mätmetod | Byte E66-S↔E66-T; två olika meddelanden. S→T mitt i månad: S-transaktionen slutar vid bytet. T→S mitt i månad: högupplöst rapportering upphör, första S-meddelandet omfattar inte hel månad. `RFF+TN` i det E66-S-meddelande som sänds efter ändringen. |
| 2 Tidslängd | Som fall 1. |
| 3 Avräkningsmetod | Syns inte i E66. Två avräkningsmetoder får inte blandas i en transaktion men får ligga i samma meddelande (samma -T/-S). Tim→schablon: varje dygn egen transaktion fram till ändringen, därefter resten av månaden. Schablon→tim: månad (eller dygn) per transaktion före, dygn per transaktion efter. Sänds högupplösta värden både före och efter: ingen `RFF+TN`. Byts även upplösning → fall 1. |
| 4 Mätarkonstant (R) | En transaktion så snart som möjligt efter ändringen (första ställning från månadens början, sista vid ändringen); efter månadsskiftet (eller dygnsskiftet) en transaktion med resten. Ingen konstant i UTILTS. Båda med `RFF+TN`. |
| 5 Antal siffror | Som fall 4. |
| 6 Installationsstatus (R) | Avläsning vid frånkoppling och tillkoppling; en transaktion efter varje avläsning. Mätarställningen under frånkopplingsdygnet registreras som ställningen kl 00.00 kommande dygn; under tillkopplingsdygnet som ställningen kl 00.00 aktuellt dygn. Vid daglig rapportering omfattar transaktionerna ett dygn. Nollor, inte NULL, eftersom energin är känd. |
| 6, ex. 1 | Frånkoppling 17/4 09.50, tillkoppling 19/4 08.37 → tre transaktioner: (a) ställningar 1/4 00.00 och 18/4 00.00 (= ställningen 17/4 09.45), nollor 17/4 10.00–18/4 00.00, inom fem vardagar; (b) 18/4 00.00 och 19/4 00.00 (samma ställning), nollor, inom fem vardagar; (c) 19/4 00.00 (= ställningen 19/4 08.30) och 1/5 00.00, nollor 00.00–08.30 den 19/4, sänds som vanligt efter månadsskiftet. `RFF+TN`: (a) → frånkopplingsärendet; (b) och (c) → tillkopplingsärendet. |
| 6, ex. 2 | Frånkoppling 27/4 09.53, tillkoppling 2/5 08.31 → fyra: (a) 1/4 00.00 och 28/4 00.00 (= ställningen 27/4 10.00), nollor 27/4 10.00–28/4 00.00, inom fem vardagar; (b) 28/4 00.00 och 1/5 00.00 (samma ställning), nollor, efter månadsskiftet; (c) 1/5 00.00 och 2/5 00.00, nollor, inom fem vardagar; (d) 2/5 00.00 (= ställningen 2/5 08.30) och 1/6 00.00, nollor 00.00–08.30 den 2/5, efter månadsskiftet. `RFF+TN`: (a), (b) → frånkoppling; (c), (d) → tillkoppling. Sänds i kronologisk ordning. |
| 7 Produktkod (R) | Två transaktioner, före och efter; för kvartsmätt knyts energin till närmaste kvartsskifte. |
| 8 Räkneverkskod (R) | Ändring mitt i månad → två transaktioner; första så snart som möjligt, andra efter månadsskiftet; båda med `RFF+TN`. Exempel: 11 maj, två register → ett: första 1–11 maj med fyra mätarställningar + en energivolym, andra 11 maj–1 juni med två mätarställningar + en energivolym. |

### 5.8 Bilaga 1 – anvisningskontroll (s. 121–129)

Saknat obligatoriskt fält/dataelement → ERC 41; fel kod/innehåll → ERC 42. Kolumnen "Fältnr" är det som anges i FTX C107 4441. "(om möjligt)" = ange helst fältnumret, annars EDIFACT-väg som `DTM/2005` eller `SG5/DTM+324/2005` (max 17 tecken, utelämna sammansatta element). Fält 311–509 är huvud (hela meddelandet avvisas); 505 och framåt är transaktion.

| Element | Fältnr i APERAK | Tillåtet / kontroll |
|---|---|---|
| UNB/0026 | 311 | giltig Application Reference enligt §3.7 |
| UNH/0065, 0052, 0054, 0051 | – (inget fältnr) | `UTILTS`, `D`, `02B`, `UN` |
| UNH/0057 | 312 | `E5SE5A`; föregående version två veckors övergång |
| BGM/1001 | 202 | E30, E31, E66, E72, E73, E74, S01–S07, ERR |
| BGM/1131 | 202 | `SVK` om 1001 = S01–S07 |
| BGM/3055 | 202 | `260` |
| BGM/1004 | 203 | ej blankt; unikt över tid, annars 42 |
| BGM/1225 | 204 | 5, 9 |
| BGM/4343 | 313 | AB, NA |
| DTM+137/2005 | 205 (om möjligt) | 137 |
| DTM+137/2380 | 205 | format 203; ej framtida |
| DTM+137/2379 | 205 | 203 |
| DTM+735/2005 | 206 (om möjligt) | 735 |
| DTM+735/2380 | 206 | `+0100` (annan offset kan förekomma från andra länder) |
| DTM+735/2379 | 206 | 406 |
| MKS/7293 | 501 | 23, 27 |
| MKS/3496 | 502 | E02, E03, E04 |
| MKS/3055 | 502 | 260 |
| SG2/NAD/3035 | 207 eller 208 (om möjligt) | MS, MR |
| SG2/NAD/3039 | 207 eller 208 | 1131 = SVK: femsiffrigt Ediel-id; 3055 = 9 eller 305: kontrollsiffra |
| SG2/NAD/1131 | 207 eller 208 | `SVK` om 3055 = 260 |
| SG2/NAD/3055 | 207 eller 208 | 260, 9, 305 |
| SG2/NAD/3035 (roll) | 509 | DDK, DDQ, DDX, DEA, DEC, DER, DGG, DGI, EZ, MDR, PQ (DGG behöver bara kontrolleras om sådan trafik finns) |
| SG5/IDE/7495 | 505 | 24 |
| SG5/IDE/7402 | 505 | ej blankt; unikt över tid, annars 42 |
| SG5/LOC+172/3227 | 209 (om möjligt) | 172 |
| SG5/LOC+172/3225 | 209 | ej blankt; GS1-kontrollsiffra om GS1-nr |
| SG5/LOC+172/3055 | 209 | 9, 89 |
| SG5/LOC+175/3227 | 533 (om möjligt) | 175 |
| SG5/LOC+175/3225 | 533 | ej blankt; GS1-kontrollsiffra om GS1-nr |
| SG5/LOC+175/3055 | 533 | 9, 89 |
| SG5/LOC+232/233/239 /3227 | 260a, 260b, 260c (om möjligt) | 232, 233, 239 |
| SG5/LOC…/3225 | 260a, 260b, 260c | ej blankt, alltid tre tecken |
| SG5/LOC…/1131 | 260a, 260b, 260c | SVK |
| SG5/LOC…/3055 | 260a, 260b, 260c | 260 |
| SG5/NAD/3035 | 262, 510, 524, 525, 526 (om möjligt) | DDK, DDQ, BY, SE, EZ |
| SG5/NAD/3039 | 262, 510, 524, 525, 526 | femsiffrigt Ediel-id |
| SG5/NAD/1131 | 262, 510, 524, 525, 526 | SVK |
| SG5/NAD/3055 | 262, 510, 524, 525, 526 | 260 |
| SG5/LIN/7140 | 506 | 14 koder: 8716867000016, …023, …030, …047, …054, …061, …078, …085, …139, …146, 5410000100016, 7331507000013, …020, …051 (…105 värmevärde saknas här, jfr §3.9) |
| SG5/LIN/3055 | 506 | 9 |
| SG5/PIA/4347 | 511 | 1 |
| SG5/PIA/7140 | 511a–511e | ej blankt |
| SG5/PIA/7143 (källan skriver "PIS") | 511a–511e | PC, PT, OT, LOD, BAP |
| SG5/PIA/1131 | 511a–511e | SVK |
| SG5/PIA/3055 | 511a–511e | 260 |
| SG5/DTM+324/2005 | 245 (om möjligt) | 324 |
| SG5/DTM+324/2380 | 245 | format 719; ej framtida för E30, E31, E66, S01, S05, S07; framtida tillåtet för S02, S03, S04 |
| SG5/DTM+324/2379 | 245 | 719 |
| SG5/DTM+354/2005 | 508 (om möjligt) | 354 |
| SG5/DTM+354/2380 | 508 | `1` om 2379 = 801, 802, 804; `15` (kvartsvärden) eller `60` om 2379 = 806 (60 bara efter överenskommelse för värden efter 2023-11-01) |
| SG5/DTM+354/2379 | 508 | 801, 802, 804, 806 (801 och 804 bara efter överenskommelse) |
| SG5/DTM+597/2005 | 512 (om möjligt) | 597 |
| SG5/DTM+597/2380 | 512 | format 203; ej framtida |
| SG5/DTM+597/2379 | 512 | 203 |
| SG5/DTM+368/2005 | 532 (om möjligt) | 368 |
| SG5/DTM+368/2380 | 532 | format 203; ej framtida |
| SG5/DTM+368/2379 | 532 | 203 |
| SG5/STS+7/9015 | 223 (om möjligt) | 7 |
| SG5/STS+7/9013 | 223 | E03, E20, E23, E24, E25, E43, E44, E64, E67, E77, E88, Z01 |
| SG5/STS+7/C556/1131 | 223 | SVK om 9013 = Z01 |
| SG5/STS+7/C556/3055 | 223 | 260 |
| SG5/STS+E01/9015 | 528 (om möjligt) | E01 |
| SG5/STS+E01/C601/3055 | 528 | 260 |
| SG5/STS+E01/4405 | 528 | 41 |
| SG5/STS+E01/9013 | 531 | E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98 |
| SG5/STS+E01/C556/3055 | 531 | 260 |
| SG5/MEA/6311 | 264 | AAZ |
| SG5/MEA/6411 | 264 | KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, HTZ (SEC och CEL saknas här, jfr §3.9) |
| SG6/RFF/1153 | 503 | E30, E31, E66, E72, E73, E74, S01–S07 |
| SG6/RFF/1154 | 504 | ej blankt om BGM 1001 = ERR |
| SG6/RFF/1153 | 529 | TN |
| SG6/RFF/1154 | 529 | ej blankt |
| SG6/RFF/1153 | 226 | ska vara TN men INGEN avvisning om koden är fel |
| SG6/RFF/1154 | 226 | inga kontroller (§3.6.12) |
| SG7/CCI/7037 | 507a (om möjligt) | E02, E12, Z01 |
| SG7/CCI/1131 | 507a | SVK om 7037 = Z01 |
| SG7/CCI/3055 | 507a (om möjligt) | 260 |
| SG7/CAV/7111 | 254 | E01, E02 om CCI = E02 |
| SG7/CAV/7111 | 513 | E17, E18, E19, E20 om CCI = E12 |
| SG7/CAV/3055 | 254 eller 513 | 260 om CCI = E02 eller E12 |
| SG7/CAV/7110 | 507a | heltal ≥ 0 om CCI = Z01 |
| SG8/SEQ/1050 | 514 | ej blankt |
| SG8/RFF/1153 | 224 (om möjligt) | MG, SE |
| SG8/RFF/1154 | 224 | SE: GS1-nr, kontrollsiffra kontrolleras; MG: ingen kontroll |
| SG8/RFF/1153 | 527 (om möjligt) | AES |
| SG8/RFF/1154 | 527 | ej blankt (kod mot strukturinformation prövas i funktionskontrollen) |
| SG8/MOA/5025 | 522 | 9 |
| SG8/MOA/5004 | 522 | numeriskt |
| SG8/MOA/6345 | 269a | tre bokstäver A–Z |
| SG10/PRI/5125 | 523 | CAL |
| SG10/PRI/5118 | 523 | numeriskt |
| SG10/CUX/6347 | 269b | 2 |
| SG10/CUX/6345 | 269b | tre bokstäver A–Z |
| SG11/QTY/6063 | 516, 515, 517 eller 521 (om möjligt) | 135, 136, 220, 42, 194, 195 |
| SG11/QTY/6060 | 516, 515, 517 eller 521 | numeriskt eller `NULL` |
| SG11/DTM/2005 | 530a, 530b | 597 |
| SG11/DTM/2380 | 530a, 530b | format 203; ej framtida |
| SG11/DTM/2379 | 530a, 530b | 203 |
| SG11/STS/9015 | 520 (om möjligt) | 8 |
| SG11/STS/4405 | 520 | 21, 46, 56, 113, 125 |
| SG12/CCI/7037 | 259 (om möjligt) | E07 |
| SG12/CCI/3055 | 259 | 260 |
| SG12/CAV/7111 | 259 | E12 |
| SG12/CAV/3055 | 259 | 260 |
| SG12/CCI/7037 | 309 (om möjligt) | E22 |
| SG12/CCI/3055 | 309 | 260 |
| SG12/CAV/7111 | 309 | E26, E27, E28 |
| SG12/CAV/3055 | 309 | 260 |
| SG12/CCI/7037 | 507b (om möjligt) | Z01 |
| SG12/CCI/1131 | 507b | SVK om 7037 = Z01 |
| SG12/CCI/3055 | 507b | 260 |
| SG12/CAV/7110 | 507b | heltal ≥ 0 |

Kursiverade fältnummer i källan (fältet har egentligen inte numret men felet pekas ut med det) går inte att urskilja i textversionen.

GS1-kontrollsiffra (s. 129): summera varannan siffra från höger (utan kontrollsiffran) ×3, addera övriga siffror, kontrollsiffra = närmaste högre tiotal − summan (0 om jämnt tiotal). Exempel 730001100001 → 7.

### 5.9 Bilaga 2 – funktionskontroll, UTILTS-ERR (s. 130–132)

Gäller transaktioner som klarat Bil. 1; även "andra kontroller enligt Handboken som gör att mottagaren inte kan lagra informationen". Kod i fält 531.

| Kontroll | Kod |
|---|---|
| Avsändare (207; källan anger mappningen `SG2/NAD+MR`) giltig mot nätområde, anläggning och strukturinformation: felaktig nätägare | E55 Unauthorised metered data responsible |
| felaktig leverantör (typiskt svar på UTILTS-Request) | E16 Unauthorised Balance supplier |
| felaktig balansansvarig (typiskt svar på UTILTS-Request) | E18 Unauthorised Balance responsible party |
| Anläggning (209) / reglerobjekt (533) okänd eller ogiltig mot nätområdesid | E10 Metering point not identifiable |
| Nätområdesid (260a/b/c) fel mot strukturinformation | E49 Metering grid area not identifiable |
| Produkt id (506) fel mot strukturinformation; tidsserieproduktens instans (511 + 262, 510, 260a–c, 524, 525, 526, 533) stämmer inte mot strukturen eller har överflödiga fält | E29 Product code unknown or not related to metering point |
| Leveransperiod (245) / tidpunkter (530a, 530b): negativ period; stämmer inte med avståndet mellan första och sista mätarställning per register; stämmer inte med upplösningen (regel 25); slut senare än registrerings-/uppdateringstidpunkt (utom planering); period "från framtiden" för uppmätta värden; anläggningen känd men perioden fel; värden insända för sent enligt Handboken | E50 Invalid period |
| Avtal startdatum (210): inget leverantörsbyte på angivet datum | E47 No ongoing switch for metering point |
| Enhet (264) fel mot strukturinformation | E73 Incorrect measure unit |
| Mätarnummer (224) fel mot erhållen strukturinformation | E61 Meter not identifiable |
| RegisterId (527) fel mot erhållen strukturinformation; register saknas eller fler än väntat jämfört med PRODAT | E62 Register not identifiable |
| Decimaler (515, 516, 517): kvartsmätt 0–3; aggregerat per kvart 0–3; månadsavräknat (upplösning år/månad) hela kWh; mätarställning månadsmätt utan decimaler, tim-/kvartsmätt med mätarens upplösning | E51 Invalid number of decimals |
| Antal observationer stämmer inte med period och upplösning | E87 Number of observations does not fit observation period/resolution |
| Volym (515, 516) / maxeffekt (521) får inte vara noll – bara E30 och aggregerade värden | E97 Measurement should not be zero |
| Fel tecken – bara E30 och aggregerade värden | E98 Measurement has a wrong sign |
| Orimlig storlek – bara E30 och aggregerade värden | E90 Measurement beyond plausible limits |
| Annat fel som hindrar lagring; ska undvikas | E14 Other reason |

### 5.10 Bilaga 7 – GS1-nummer (s. 134–135)

- Elmätare: GIAI, upp till 30 tecken (vissa nätföretag använder 16); företagsprefix + serienummer + (i Sverige) kontrollsiffra; AI 8004 lagras inte med identiteten. Exempel `73 1234567 123456 7`, brittiskt `50 551428 1234567 4`. Mätare får aldrig märkas om; behåller identitet vid överlåtelse av nät. Mätarnummer kan vara längre än 16 tecken (§1.8 19.B.5).
- Anläggning: GSRN, 18 siffror = företagsprefix (typiskt nio siffror, `735999XXX`) + löpnummer + kontrollsiffra; AI 8018 lagras inte; alla 18 siffror lagras. Exempel `735999888777777778`. Anläggningen behåller identiteten när nätet byter ägare – nätföretagets Ediel-id kan alltså ändras för samma anläggnings-id.

### 5.11 Övrigt

- Statuskoder kvalitet, rangordning enskilda värden: ingen kod (godkänt) > 125 (bara E30) > 56 > 21 (bara högupplöst dygnsavräkning) > 46. Aggregerat: ingen > 56 > 21 > 113 > 46 (§3.6.9 s. 39).
- Datumexempel (§3.6.2 s. 35): år `DTM+324:201001150000201101180000:719`; månad `DTM+324:201001010000201002010000:719`; dygn `DTM+324:201001020000201001030000:719`.
- Registreringstidpunkt för uppmätt värde = tiden i mätsystemet (mätarställning 11.54 → 12.00); för saknat/beräknat = när det registrerades i nätägarens databas (§3.6.14 s. 44). Avsändarens kvalitetskontroll: registreringstid ≥ leveransperiodens slut (utom S02, S03, S04).

## 6. MOTSÄGELSER

Inom U:
1. Framtida leveransperiod: Bil. 1 (s. 125) → negativt APERAK 42/245; Bil. 2 (s. 131) listar samma sak under E50. Anvisningskontrollen går först, så APERAK gäller; E50-raden blir i praktiken död för rena framtidsperioder.
2. Upplösning dygn: §3.6.18 (s. 48) "ska leveransperioden vara ett dygn. Flera dygn får inte skickas i samma transaktion"; Bil. 2 (s. 131) "minst ett dygn och högst en hel kalendermånad"; ändringslogg 11.B.1 "för upplösning dygn är perioden längst en kalendermånad".
3. Bil. 2 nämner "Activated reserve" och "skede drift (accepterade bud)" trots att Z03, S08 och E05 utgått (25-A-4). §3.6.18 har samma kvarleva. QTY-kvalificerarna 194/195 står kvar i §3.9 och Bil. 1 utan fält. Modellfigurerna (s. 21, 104, 105) visar fortfarande S08, "Version = E5SE3B" och saknar DGI i rollistan.
4. Bil. 2 första raden: "Avsändare (fält 207)" mappas till `SG2/NAD+MR` (mottagaren); fält 207 är NAD+MS enligt §3.7.
5. Bil. 2 har en rad "Avtal, startdatum (fält 210)" med mappning DTM+324, fast ändringsloggen 19.B.7 säger att uppgiften om "Avtal, startdatum" strukits ur Bil. 1; fält 210 finns inte i någon UTILTS-fälttabell.
6. Kodlistor: LIN i §3.9 har 15 koder (inkl. 7331507000105 värmevärde), Bil. 1 har 14. MEA i §3.9 har SEC och CEL, Bil. 1 saknar dem. Bil. 1 skriver "SG5/PIS" för PIA.
7. §3.6.4 hänvisar för kontroll mätarställning↔energi till Bil. 2, där avsnittet tagits bort (25-A-4).
8. §3.6.9 hänvisar för aggregerade värden till "kapitel 3.6.19" (som handlar om antal transaktioner); §5.2 hänvisar till "kapitel 3.6.5" för aviseringsregeln som står i §3.6.6; ändringsloggen (11.B.4, 19.B.3) gör samma felhänvisning.
9. Exemplet `LOC+172+735999133300121655::9` (§3.9 s. 78) klarar inte den kontrollsifferkontroll Bil. 1 föreskriver.
10. §3.6.13 ex. 1a: ställningen 18/4 00.00 "= mätarställningen den 17/4 kl 09.45" men nollvärden först från 10.00 och frånkoppling 09.50; ex. 2a anger i motsvarande läge "27/4 kl 10.00" vid frånkoppling 09.53.
11. SEQ: §3.7.1 "starta alltid på 1", §3.7.2 och §3.9 "starta normalt alltid på 1".

Svenska U mot engelska UE (sakliga skillnader; kapitelstrukturen är densamma, bara sidnummer skiljer):
1. UE har kvar S08: "Phase: Operation – S08 … will cease to be used after April 14th 2026" i §3.1 (rad 719–720), raden för fält 534 Bid number och "S08: Activated reserve" i §3.7.2; Appendix 1 tillåter BGM 1001 = S08 och "SVK if 9013=Z01 or Z03"; QTY-fältnamnen inkluderar accepterad/ej accepterad budvolym. U har strukit allt detta.
2. Appendix 2, E97/E98/E90: UE kontrollerar energivolym och maxeffekt generellt; U begränsar till E30 och aggregerade värden (25-A-4). Följ U.
3. Appendix 2, E51: UE har kvar "check the constant against master data" och "(if the constant is 1 … whole kWh)"; U har strukit det.
4. Appendix 2, E55: UE "Unauthorised metered data collector"; U "Unauthorised metered data responsible".
5. §1.8: 25.A.4 dateras 2025-03-31 i UE, 2026-03-31 i U (U:s datum ligger rätt i tidsföljden mellan 25.A.3 2025-10-01 och 25-A-5). 11.B.9: 2018-05-30 i UE, 2018-06-01 i U. UE 25.A.1 har två extra rader (DOC C002 ändrad från R till D; stavfel). UE 19.B.8 saknar raderna om borttagna fält 507a/507b i S01/S04 och rättad text om 530a/530b.
6. §3.6.13 ex. 1a: UE "April 1st at 09:50", U "1/4 kl 00.00" (UE är fel).
7. UE: kap. 1 "Möjliga framtida ändringar", figurerna och Appendix 7 är inte översatta (svensk text står kvar).
8. Tidzon i Appendix 1: UE "if UTILTS comes from another time zone the value should correspond with that time zone"; U "kan annan tidzon förekomma" – samma innebörd.
