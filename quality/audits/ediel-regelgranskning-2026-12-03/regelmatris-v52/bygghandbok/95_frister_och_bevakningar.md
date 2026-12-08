Källa: regelmatris v52 (SHA-256 a65892201fd983d3…), flikar EIFS krav per paragraf (kolumnerna Utlösande händelse, Startpunkt, Fristvärde, Enhet, Räknesätt, Helgflytt, Avsändare → mottagare, Ediel-meddelande, Vid utebliven eller negativ kvittens, Gäller roll), Flöden och byggregler (TD-01–TD-08, TF-01–TF-28, TM-01–TM-21, TE-01–TE-09, VT-11, VT-16, VT-22, VT-27, FT-01–FT-17, RT-02, RT-09, GT7-01–GT7-11, T-01, T-17, T-25, T-34, T-37–T-39, CT-06, VC-06), CONTRL (CONTRL-SÄND-FRIST, CONTRL-LARM), Certifikat och kryptering, Versionsval, Avräkning och rapportering, Källbesked för byte v46, Källbesked energidelning v48.

# 95 Frister och bevakningar

Alla frister som Gridex OPS ska hålla (egen sändning) eller bevaka (motpartens sändning till oss) i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI). Förkortningar för källor som i 00_kuvert_och_transport.md.

## 1. Räkneregler

| Begrepp | Regel | v52-ID | Källa |
|---|---|---|---|
| Mätdygn och mätperiod | Fast svensk normaltid UTC+01:00. Ett mätdygn har alltid 96 kvartar. | TD-01, VT-11 | E 1 kap. 2 § s. 2 |
| Tidpunkt för insamling, beräkning, rapportering | **Aktuell svensk tid** (sommartid när den gäller). "Kl. 09.00 dagen efter mätdygnet" räknas i aktuell tid. | TD-02, RT-03 | E 1 kap. 2 § s. 2 |
| Vardag | Alla dagar utom lördag, söndag, allmän helgdag, midsommarafton, julafton och nyårsafton. | TD-02 | E 1 kap. 2 § s. 2 |
| Kalenderdag | Varje dag; ett kalenderdygn kan ha 23 eller 25 timmar. | TD-02 | E 1 kap. 2 § |
| Obestämd "dag" ("tredje dagen", "tolfte dagen") | Kalenderdag; dagen efter händelsen är dag 1; mottagningsdagen räknas inte. | EIFS-D-07-05-004, Q11 | E 7 kap. 5 §, 11 kap. 6 § |
| Minuter | Löpande minuter, alla dagar, ingen helgflytt. Kvittensfristen enligt EIFS (30 min, rad 3) räknas från **tillhandatid** (ankomst till mottagarens postserver), aldrig från avsändarens DTM. Gränsen för CONTRL enligt T (30 min, rad 2) räknas från **avsändarens sändning**. Båda bevakas; den som går ut först styr larmet. | T-34, GT7-06, FT-14, CONTRL-SÄND-FRIST | E 1 kap. 4 §; T §2 s. 11, §2.1 s. 12 |
| Vecka | Slutdag = samma veckodag (lag 1930:173 1 §). | EIFS-D-12-08-002 | |
| Helgflytt | Lag 1930:173 2 § flyttar en sista åtgärdsdag som infaller på lördag, söndag, helgdag, midsommar-, jul- eller nyårsafton till nästa vardag. Om den gäller EIFS-frister är öppet (Q11). **Gridex: ingen flytt** – egna sändningar görs senast på den oflyttade dagen; bevakning av motpart larmar på den oflyttade dagen. Inga marknadsscheman flyttas automatiskt. | VT-27, Q11 | lag 1930:173 |
| Bevakning | Varje frist i tabellen får ett förlarm (designval: när få minuter/timmar återstår) och ett larm vid passerad frist. Tidpunkter för händelse, mottagning, sändning och kvittens sparas separat. | T-40, KRAV-29E356A | design |

Kolumnen **Helg** anger: `nej` = ingen flytt (frist i minuter/timmar/klockslag eller källan säger nej), `nej (Q11)` = ingen flytt tills Q11 är besvarad, `—` = ej tillämpligt.

## 2. Fristtabell

| Nr | Händelse | Startpunkt | Frist | Räknesätt | Helg | Avsändare → mottagare | Meddelande | Åtgärd vid missad frist | Källa | v52-ID |
|---|---|---|---|---|---|---|---|---|---|---|
| **Kvittens och transport** | | | | | | | | | | |
| 1 | Mottaget EDIFACT-utbyte ska syntaxkvitteras | Ankomst till EDI-konverteraren | Normalt **3 min** | Löpande minuter | nej | mottagare → avsändare | CONTRL | Driftlarm hos Gridex | T §2.1 s. 12 | CONTRL-SÄND-FRIST, TD-03 |
| 2 | Samma | Avsändarens sändning | Senast **30 min** | Löpande minuter | nej | mottagare → avsändare | CONTRL | Avsändaren larmar och utreder | T §2.1 s. 12 | CONTRL-SÄND-FRIST, CONTRL-LARM |
| 3 | Mottaget Ediel-meddelande ska kvitteras (föreskrift) | Meddelandet kom mottagaren tillhanda | **30 min** | Löpande minuter | nej | mottagare → avsändare | CONTRL och APERAK (PRODAT); CONTRL, APERAK och UTILTS-ERR (UTILTS) | Avsändaren uppmärksammar mottagaren | E 1 kap. 4 § 2 st. s. 2 | EIFS-D-01-04-002, T-34 |
| 4 | Kvittens saknas för eget meddelande enligt E 7–11 kap. | Utgången av 30-minutersfristen (öppen, Q-D-01) | **3 vardagar** | Vardag | nej | avsändare → mottagare (kontakt utanför Ediel) | – | Brott mot E 1 kap. 4 § 3 st.; eskalera | E 1 kap. 4 § 3 st.; H §10.1.10 s. 190 | EIFS-D-01-04-003, TD-04, RT-09 |
| 5 | Samma för DGI (Z13, Z18) | som 4 | 3 vardagar | Vardag | nej | DGI → nät | – | Gridex gör samma som DDQ (beslut D14) | OPPNA_FRAGOR D14 | EIFS-D-01-04-003 |
| 6 | Negativt CONTRL eller negativ APERAK mottaget | Mottagning | Omgående | – | — | – | – | Automatiskt larm; rätta och sänd om (nytt UNB/0020; nytt BGM-id efter negativ APERAK) | T §2.1 s. 12; P §3.2 s. 89–90 | CONTRL-LARM, KRAV-3086540, KRAV-E58C9FB |
| 7 | Färdigt Ediel-meddelande ska sändas | Meddelandet färdigt | Skyndsamt | – | — | avsändare → mottagare | alla | Risk att struktur, fält 205, adress eller certifikat ändrats | T §3.1 s. 20 | T-18 |
| 8 | PRODAT kan inte sändas i föreskriven tid | Fristen | – | – | — | avsändare → mottagare | annan överenskommen väg | Kontakta mottagaren; bevara orsak och spårbarhet | H §10.2.1 s. 192 | TD-05 |
| **Leverantörsbyte och flytt (DDQ)** | | | | | | | | | | |
| 9 | Kontroll inför byte | – | Före Z03L/Z03LK | – | — | DDQ → nät | PRODAT Z01L/Z01LK | – | H §10.2.1 s. 192 | TF-01 |
| 10 | Svar på Z01 | Mottagen Z01 | **30 min** | Löpande minuter | nej | nät → DDQ | PRODAT Z02L/Z02LK eller negativ APERAK | Kontakta nätet | H §10.2.1 s. 192; P bilaga 1 s. 111 | TF-02 |
| 11 | Giltigt avtal om övertagande (leverantörsbyte) | Avsedd leveransstart, räknat bakåt | Anmäl omedelbart; **senast 14 dagar** och **tidigast 14 månader** före start | Kalenderdag | nej (Q11) | DDQ → nät | PRODAT Z03L | Senare start; kunden informeras | Värdena: H §10.2.1 s. 192 (14 dagar/14 månader) och P bilaga 4 s. 123 (fält 210 högst 14 månader framåt). "Omedelbart": E 10 kap. 1 § s. 18–19 (anger ingen dagsfrist) | EIFS-D-10-01-001, TF-03 |
| 12 | Distansavtal med konsument | Kundens skriftliga accept | Omedelbart efter accept | Händelse | — | DDQ → nät | Z03L/Z03LK | – | E 10 kap. 1 § | EIFS-D-10-01-013 |
| 13 | Pågående tvist om avtalets giltighet | – | Anmälan **får inte** sändas | – | — | – | Z03 | Spärra byggaren | E 10 kap. 1 § | EIFS-D-10-01-012 |
| 14 | Påbörjande vid inflytt | Inflyttsdagen | Senast **inflyttsdagen**; tidigast 14 månader före | Kalenderdag | nej (Q11) | DDQ → nät | PRODAT Z03LK | Annars blir anvisad leverantör leverantör | E 10 kap. 1 §, 11 kap. 18 §; H §10.2.1 s. 192 | TF-04, EIFS-D-11-18-009 |
| 15 | Avtal ångrat / leverans ska inte ske (övertagande) | Leveransstart, räknat bakåt; tidpunkt = tillhanda hos nätet | Omedelbart; så långt möjligt **senast 4 kalenderdagar** före start | Kalenderdag | nej (Q11) | DDQ → nät | PRODAT Z03C | Sen gren: kontakt enligt H, tidpunkten skrivs inte om | E 10 kap. 3 § s. 19 | EIFS-D-10-03-001, TF-05, VT-23 |
| 16 | Avtal ångrat (påbörjande) | Leveransstart | Så långt möjligt **senast samma dag** | Kalenderdag | nej (Q11) | DDQ → nät | PRODAT Z03C | som 15 | E 10 kap. 3 § | EIFS-D-10-03-002 |
| 17 | Konsumentens ångerrätt (distans) | Avtalsingående, tidigast efter föreskriven information | **14 dagar** | Dagar | (lag 1930:173) | kund → DDQ | – (därefter Z03C enligt 15) | – | Lag 2005:59 2 kap. | TM-21, FT-12 |
| 18 | Fullständig anmälan om påbörjande/övertagande mottagen (t.o.m. 2026-12-31) | Mottagande av fullständig Z03 | Senast **tredje dagen** | Kalenderdag, mottagningsdagen räknas inte | nej (Q11) | nät → DDQ | PRODAT Z04L/Z04LK | Kontakta nätet omgående | E 11 kap. 6 § s. 21–22 | EIFS-D-11-06-001, TF-08 |
| 19 | Godkänd Z03L (från 2027-01-01) | Nätets mottagning av Z03L. Gridex bevakar från egen sändtid för Z03L (tidigaste kända tidpunkt) | **24 timmar** (APERAK fortsatt 30 min) | Löpande timmar | nej (öppen fråga, larm bokstavligt) | nät → DDQ | PRODAT Z04L | Kontakta nätet. Z03L som nätet tog emot t.o.m. 2026-12-31 följer rad 18; om 24 h från sändtid går ut 2027-01-01 eller senare larmas på det tidigaste av de två | Energiföretagen 2026-09-04; EU 2026/855 art. 3 | GT7-02, V46-B01, BD-03, V46-SV-HELG-OCH-CUT-OFF, V46-SV-ARSSKIFTE |
| 20 | EU-referensmodellen, tekniskt byte steg 1.13–1.19 | Ny elhandlares registreringsbegäran (1.13) | **24 timmar**, varje arbetsdag, även framtidsdaterat 1.19 | Timmar | nej | nät ↔ parter | Z03L/APERAK/Z04L/Z05L (svensk mappning öppen) | Utredning | EU 2026/855 art. 3, 12, bilaga III.1 | FT-01, GT7-01 |
| 21 | Fullständig anmälan om övertagande mottagen | Mottagande av fullständig Z03L | **3 kalenderdagar** | Kalenderdag | nej (Q11) | nät → befintlig DDQ | PRODAT Z05L | Kontakta nätet | E 11 kap. 9 § s. 22–23 | EIFS-D-11-09-001, TF-10 |
| 22 | Återtagande av övertagande (Z03C) mottaget | Ursprunglig leveransstart, räknat bakåt | Senast **dagen före** leveransstart | Kalenderdag | nej (Q11) | nät → ny DDQ / befintlig DDQ | PRODAT Z04C / Z05C | Kontakta nätet | E 11 kap. 8, 10 §§ s. 22–23 | EIFS-D-11-08-001, EIFS-D-11-10-001, TF-09, TF-12 |
| 23 | Återtagande av påbörjande mottaget | Mottagandet av Z03C | **3 kalenderdagar** | Kalenderdag | nej (Q11) | nät → DDQ | PRODAT Z04C | Kontakta nätet | E 11 kap. 8 § | EIFS-D-11-08-002 |
| 24 | Ändrad start- eller sluttid från kund med nätavtal | Nätets mottagande | Omedelbart | Händelse | — | nät → DDQ | Z04C + nytt Z04LK; Z05C + nytt Z05 | Kontakta nätet | E 11 kap. 6–7 §§ | EIFS-D-11-06-008 |
| 25 | Hinder efter positiv APERAK på Z03 | Upptäckt | **3 dagar** via annan väg | Dagar | nej | nät → DDQ | – | DDQ kontaktar nätet om Z04 uteblir | H §4.1.8 s. 88, §4.1.9 s. 91 | TD-07 |
| 26 | Uttag påbörjat utan anmälan | Utgången av dagen för påbörjat uttag; nätets kännedom | **3 kalenderdagar** från kännedom | Kalenderdag | nej (Q11) | nät → anvisad DDQ | PRODAT Z04A (tidigast dagen efter inflytt) | Kontakta nätet | E 11 kap. 12 och 18 §§ s. 23, 26 | EIFS-D-11-12-001, TF-06, VT-16 |
| 27 | Första inmatning, mottagningsplikt | Första inmatningen | **3 kalenderdagar** (H: tidigast 3 dagar före, senast 3 efter) | Kalenderdag | nej (Q11) | nät → mottagningspliktig DDQ | PRODAT Z04D | Kontakta nätet | E 11 kap. 13 § s. 24 | EIFS-D-11-13-001, TF-07 |
| 28 | Avtal om mottagen produktion | Start av mottagandet | Innan mottagandet påbörjas eller övertas | Händelse | — | DDQ → nät | Z03L/Z03LK för inmatningspunkten | – | E 10 kap. 2 § | EIFS-D-10-02-001 |
| 29 | Mottagningspliktig ingår/avslutar inmatningsavtal | Avtalet ingås/avslutas | Omgående; H: senast dagen för avtalsstart/-slut; planerat slut tidigast 10 dagar före | Händelse | nej (Q11) | DDQ → nät | PRODAT Z09D | – | E 10 kap. 6 §; H §4.1.13 s. 95 | EIFS-D-10-06-001, TF-18 |
| 30 | Hävning | Hävningsdatum | Senast det datum hävningen ska gälla | Kalenderdag | — | DDQ → nät | PRODAT Z08H | – | H §10.2.1 s. 193 | TF-16 |
| 31 | Svar på Z08H | Mottagen Z08H | **3 dagar** | Kalenderdag | nej (Q11) | nät → DDQ | PRODAT Z05L (samma LI) | Kontakta nätet | H §10.2.1 s. 193 | TF-10 |
| 32 | Uppsägning av uttagsavtal (från 2027-01-01) | Dag för uppsägningen | **Samma dag** | Kalenderdag | nej | DDQ → systemansvarig | Inget meddelande definierat (Q28) – registrera dag | Dokumentera; vänta på besked | Elmarknadslagen 12 kap. 12 § | FT-04, Q28 |
| 33 | Avtal med ny balansansvarig | Bytesdagen (alltid den 1:a), räknat bakåt | Senast **en kalendermånad** före (byte 1 sep → senast 31 jul) | Månad | nej (Q11) | DDQ → nät | PRODAT Z09B (ett per anläggning) | Senare bytesdag | E 10 kap. 4 §; H §4.2 s. 100–101 | EIFS-D-10-04-001, TF-17 |
| 34 | Avtal som kräver kvartsmätning ingås/avslutas | Avtalsdagen | I samband med och senast avtalsstart/-slut | Händelse | — | DDQ → nät | PRODAT Z09F / Z09G | – | E 10 kap. 5 §; H §10.2.1 s. 193–194 | EIFS-D-10-05-001, TF-19 |
| 35 | Fullständig Z09F/Z09G eller kundens begäran mottagen | Mottagande | Omedelbart och senast **40 kalenderdagar**; om önskat giltighetsdatum är senare gäller det | Kalenderdag; bevakningsdag = max(mottagning + 40, giltighetsdatum) | nej (Q11) | nät → DDQ | PRODAT Z06F (eller bara positiv APERAK om ingen ändring) | Kontakta nätet | E 11 kap. 11 § s. 23; H §4.1.14 s. 96 | EIFS-D-11-11-001, TF-15 |
| 36 | Dödsfall känt | Kännedom | Så snart känt | Händelse | — | DDQ ↔ nät | PRODAT Z09E / Z06E | – | H §10.2.1 s. 193 | TF-13 |
| 37 | Strukturändring hos nät | Ändringen | Normalt senast **10 dagar** efter | Dagar | nej (Q11) | nät → DDQ | PRODAT Z06F/Z06G | – | H §4.3.5 s. 106 | TF-14 |
| 38 | Mätarbyte med nytt mätarnummer | Bytet | Senast **10 vardagar** | Vardag | nej | nät → DDQ | PRODAT Z10M | – | Fristen: H §10.2.1 s. 194. Avläsning på bytesdagen: E 3 kap. 4 § s. 6 (anger ingen frist för Z10) | TF-20 |
| 39 | Återställa balansansvar (2027-01-01 – 2027-06-30) | Dagen efter att DDQ tog/kunde ta del av första underrättelsen | **10 vardagar**, högst 15 kalenderdagar | Vardag | nej | DDQ → systemansvarig/nät | Z09B enligt process | Tillfällig anvisning enligt införandelagen | Ellagen 8 kap. 32–34 §§; elmarknadslagen 11 kap. 21–22 §§ | TF-26, FT-05 |
| 40 | Ny nätområdesstruktur | Strukturen gäller den 1:a | Tidig BI senast dagen före preliminär andelstalsrapportering; N3 normalt senast den 22:a månaden före | Datum | nej (Q11) | nät → DDQ | BI-lista | Utredning | H §4.3.6 s. 107–111 | ST-03, TF-28 |
| **Mätvärden till elhandelsföretaget (bevakas av Gridex)** | | | | | | | | | | |
| 41 | Mätdygnet slut, kvartsmätt dygnsavräknad uttagspunkt | Mätdygnets slut | **Kl. 09.00** dagen efter mätdygnet | Klockslag, aktuell tid | nej | nät → DDQ (och DGI med tillstånd) | UTILTS E66 (`23-DDQ-E66-T`) | Efterlys hos nätet | E 7 kap. 4 § s. 11–12 | EIFS-D-07-04-001, TM-04 |
| 42 | Mätdygnet slut, inmatningspunkt | Mätdygnets slut | **Kl. 09.00** dagen efter | Klockslag | nej | nät → DDQ som tar emot inmatningen | UTILTS E66 | Efterlys | E 7 kap. 3 § s. 11 | EIFS-D-07-03-002, TM-04 |
| 43 | Slutgiltiga kvartsvärden (dygnsavräknad punkt) | Mätdygnet; dagen efter = dag 1 | Senast **dag 12**; **dag 30** om platsbesök för felavhjälpning krävs och huvudsäkring ≤ 63 A | Kalenderdag | nej (Q11) | nät → DDQ, DGI | UTILTS E66 med slutgiltiga värden | Efterlys; E50 vid sent värde enligt U | E 7 kap. 5 § s. 12 | EIFS-D-07-05-004, TM-06, RT-02 |
| 44 | Tidigare saknat kvartsvärde blir tillgängligt | Värdet tillgängligt | **1 vardag** | Vardag | nej | nät → DDQ, DGI | UTILTS E66 | Efterlys | E 7 kap. 5 § | TM-06, VT-10 |
| 45 | Leveransperioden (månaden) slut, månadsavräknad punkt | Periodens slut; första vardagen i nästa månad = vardag 1 | Senast **5:e vardagen** | Vardag | nej | nät → DDQ | UTILTS E66 (`23-DDQ-E66-S`) | Efterlys efter 5:e vardagen; NULL-värde efterlyses efter nästa rapporttillfälle | E 7 kap. 7 § s. 13; H §7.2.5 s. 155–156 | EIFS-D-07-07-001, TM-08, TM-09 |
| 46 | Mätvärde saknas för månadsavräknad punkt | Ordinarie rapporttillfälle | Senast **nästa rapporttillfälle** (5:e vardagen nästa månad) | Vardag | nej | nät → DDQ | UTILTS E66 | Efterlys | E 7 kap. 5 § | EIFS-D-07-05-005, TM-07 |
| 47 | Fel i tidigare rapporterat mätvärde | Upptäckt fel (öppen, Q-D-02) | Skälig tid; normalt **14 kalenderdagar** (allmänt råd) | Kalenderdag | nej | nät → DDQ, DGI | UTILTS E66 rättelse | Kontakta nätet | E 7 kap. 9 § s. 14 | TM-11, RT-08 |
| 48 | Förbrukningsprognos vid övertagande | Leveransstart, räknat bakåt | Senast **3 kalenderdagar före** övertagande | Kalenderdag | nej (Q11) | nät → DDQ | UTILTS S02 (efter Z04L/LK) | Efterlys | E 7 kap. 10 § s. 14 | EIFS-D-07-10-001, TM-12 |
| 49 | Förbrukningsprognos vid påbörjande | Leveransstart | Senast **4 vardagar efter** | Vardag | nej | nät → DDQ | UTILTS S02 | Efterlys | E 7 kap. 10 § | EIFS-D-07-10-001 |
| 50 | Samlade kvartsvärden (nätförluster m.m.) | Mätdygnets slut | **Kl. 09.00** dagen efter | Klockslag | nej | nät → DDQ, eSett | UTILTS E31 | Efterlys | E 8 kap. 1, 5 §§ s. 15–16 | EIFS-D-08-01-001, EIFS-D-08-05-001, TM-13 |
| 51 | Rättade samlade värden | Mätdygnet | Senast **dag 12** | Kalenderdag | nej (Q11) | nät → DDQ, eSett | UTILTS E31 | – | E 8 kap. 7 § s. 16 | TM-13, RT-03 |
| 52 | Preliminära andelstal | Kommande leveransmånad | Senast **den 24:e** i månaden före | Datum | nej (Q11) | nät → DDQ, BRP, eSett | UTILTS S03 (`23-DDQ-S03-S`) | Efterlys | E 9 kap. 2–4 §§ s. 17 | EIFS-D-09-02-001, TM-14 |
| 53 | Slutliga andelstal | Leveransmånadens slut | Senast **sista dagen i andra månaden** efter | Datum | nej (Q11) | nät → DDQ, BRP, eSett | UTILTS E31 (L917/L918) | Efterlys | E 9 kap. 5–6 §§ s. 17–18 | EIFS-D-09-05-001, TM-14 |
| 54 | Rättat slutligt andelstal | Rättningen | Omedelbart | Händelse | — | nät → DDQ | UTILTS E31 | – | E 9 kap. 7 § | TM-14 |
| 55 | Kontroll av antal uttagspunkter | Mottagna andelstal | Ingen frist | – | — | DDQ → nät (begäran); nät → DDQ | AI-lista | Kontakt | H §7.5.4 s. 168 | H-7.5.4-04 |
| **Energitjänsteföretag (DGI)** | | | | | | | | | | |
| 56 | DGI vill ha tillgång till mätvärden | Avtal med elanvändaren | Ingen frist; Z13V start senast dagens datum; Z13VH start senast gårdagens datum, högst 3 år bakåt, inget framtida datum | Datum | — | DGI → nät | PRODAT Z13V / Z13VH | – | E 12 kap. 8 §; H §10.2.1 s. 194, §11.3 | EIFS-D-12-08-001, TF-21 |
| 57 | Kundens godkännande saknas | Nätets mottagning av Z13 (inte positiv APERAK) | **3 veckor** (H: 21 dagar) | Vecka | nej (Q11) | nät → DGI | Z14V/Z14VH vid godkännande; Z14N `A76` om inget godkänts; `A13` vid aktivt nej | Tillståndet ogiltigt; ny Z13 krävs | E 12 kap. 10 § s. 31; H §§11.3.1–11.3.6 s. 201–202 | EIFS-D-12-10-003, TF-22, TE-04 |
| 58 | Ej godkänd Z13 får begäras på nytt | Ursprunglig Z13 (öppen, Q18) | Tidigast efter **21 dagar** | Kalenderdag | nej | DGI → nät | PRODAT Z13 | Byggaren spärrar | H §11.3.6 s. 202 | TE-09, Q18 |
| 59 | Anläggning tillkommer under väntetiden | – | Prövas i ny Z13; vid inflytt tidigast inflyttsdagen | Datum | — | DGI → nät | PRODAT Z13 | – | H §§11.3.6–11.3.7 s. 202–203 | TE-09 |
| 60 | Kunden har godkänt tillståndet | Godkännandet eller angivet senare startdatum | Rapportering startar inom **1 kalendervecka**; **40 kalenderdagar** om avräkningsmetoden måste bytas | Vecka / kalenderdag | nej (Q11) | nät → DGI | Z14V/Z14VH, därefter UTILTS E66 (`23-DGI-E66-*`) | Kontakta nätet | E 12 kap. 8 § s. 30 | EIFS-D-12-08-002, TE-01, VT-22 |
| 61 | Före varje delning | – | Kontroll av giltigt tillstånd och nätavtal före första överföringen och vid varje rapport | – | — | nät | E66 eller Z15 (E37) | – | E 12 kap. 9 § | EIFS-D-12-09-001, TE-02 |
| 62 | Tillstånd avslutas av kund eller DGI | Avslutet | Rapporteringen upphör vid **nästa dygnsskifte** | Dygnsskifte | nej | DGI → nät (Z18V); nät → DGI (Z15 `B80`, eller `B79` vid kundens återkallelse) | PRODAT Z18V, Z15V | Ta inte emot/använd värden efter brytpunkten | E 12 kap. 10 § s. 31 | EIFS-D-12-10-001, TE-03, FT-15 |
| 63 | DGI:s avtal med kunden avslutat | Avtalsslut | Så snart som möjligt | Händelse | — | DGI → nät | PRODAT Z18V (Z18S från 2027-04-01 vid energidelning) | – | H §10.2.1 s. 194 | TF-25 |
| 64 | Elnätsavtalet avslutat (utflytt) | Utflyttsdatum | **Dagen efter** utflyttsdatum | Kalenderdag | nej | nät → DGI | PRODAT Z15 med `E37` | – | H §11.4.3 s. 203 | EIFS-D-12-10-002, TF-23 |
| 65 | Rapportering faktiskt avslutad | Avslutet | Snarast | Händelse | — | nät → DGI | PRODAT Z15V / Z15VH | – | H §10.2.1 s. 194 | TF-23 |
| **Kund och avtal (DDQ, utanför Ediel men styr Ediel)** | | | | | | | | | | |
| 66 | Kunden begär byte av elleverantör | Kundens begäran | **3 veckor** (byte genomfört) | Vecka | (lag 1930:173) | – | leder till Z03L | – | Ellagen 9 kap. 11 §; elmarknadslagen 12 kap. 7 § | V46-B02, TM-18 |
| 67 | Övertagande möjligt | Anmälan | Senast **dag 14** från anmälan | Dagar | – | – | Z03L | – | Elmarknadslagen 12 kap. 3 § | GT7-03, FT-03 |
| 68 | Slutfaktura vid leverantörsbyte | Faktiskt leveransslut | **6 veckor** | Vecka | (lag 1930:173) | DDQ → kund | – | – | Förordning 2023:242 / elsystemförordningen | TM-18, FT-11 |
| 69 | Tidsbestämt avtal löper ut | Avtalsslut | Information inom fönstret **90–60 dagar** före | Dagar | – | DDQ → kund | – | – | Ellagen 9 kap. 15 § | TM-20, VT-24 |
| 70 | Ändrade villkor i tillsvidareavtal | Tillämpningsdag | Avisering senast **2 veckor** före; konsument **2 månader** | Vecka/månad | – | DDQ → kund | – | – | Ellagen 9 kap. 18 b § | TM-20 |
| 71 | Anvisad kund – information om villkor | Anvisning | Utan dröjsmål | Händelse | — | DDQ → kund | – | – | Ellagen 9 kap. 5–6 §§ | TF-27 |
| 72 | Anvisat avtal 30 juni 2027 | 2027-07-01 | Villkor byts till erbjudande i marknadsfört utbud; information snarast efter juni | Datum | — | DDQ → kund | – | – | SFS 2026:1282 25–26 §§ | FT-06, V14 |
| **Teknik, certifikat och test** | | | | | | | | | | |
| 73 | Byte av egen SMTP-adress | Bytesdagen | Anmäl minst **14 dagar** i förväg; byte på **vardag**; ta emot på båda adresserna den dagen | Kalenderdag / vardag | nej | Gridex → Edielportalen | – | Byt inte | T §3.1 s. 21 | T-17, RW-03 |
| 74 | Planerad systemändring som påverkar EDI | Ändringsdagen | Anmäl minst **2 veckor** före; nytt format godkänns inom 2 veckor från införandet | Veckor | nej | Gridex → SvK | – | SvK kan förelägga rättelse (EDI-avtal 2026 §13) | EDI-avtal 2026 §§3.4, 3.6–7 | T-01 (REV4-FLOW-03) |
| 75 | Systemcertifikat går ut | Signerad `notAfter` | Beställ nytt minst **2 veckor** före; installera snarast | Kalenderdag | nej | Gridex → CA | – | Dekrypteringsfel hos motparter; larm | T §7.4 s. 37, A.4.8 s. 54 | T-25, CERT-VID-FÖRNYELSE |
| 76 | Nytt systemcertifikat utfärdat från 2027-01-07 | Utfärdandet | Giltigt **2 år** (äldre 5 år) | År | — | CA → Gridex | – | Planera förnyelse | T A.3.3 s. 45–46 | V15, CERT-NYUTFÄRDANDE |
| 77 | CA-certifikat går ut (V2 2028-01-14) | Signerad `notAfter` | Marginal **3 månader** | Månad | — | CA | – | Installera ny rot i tid | T A.3.3, A.4.8 | CERT-CA-GILTIGHET |
| 78 | CRL | Signerad `nextUpdate` | Giltighet **1 dygn**; hämtning inom marginal tillåten | Timmar | nej | CA → Gridex | – | Använd föregående CRL och larma | T A.3.2.1, A.3.5, A.4.8 | T-24, CERT-CRL-FEL |
| 79 | Katalogsökning efter mottagarcertifikat | Senaste sökning | Högst **1 gång per timme** per mottagare | Timmar | nej | Gridex → LDAP | – | – | T A.3.2.2 s. 44 | T-23, VW-11 |
| 80 | Utväxlingslogg | Överföringen | Spara minst **30 dagar** | Dagar | nej | – | – | – | T §7.7.1 s. 38 | T-37 |
| 81 | Klocksynkronisering | Kontinuerligt | Avvikelse högst **±2 sekunder** | Sekunder | nej | – | – | Larm | T §7.8 s. 38 | T-37 |
| 82 | Ny Ediel-version | Ikraftträdandet | Ta emot föregående version i **2 veckor** (PRODAT: 2027-04-01 – 2027-04-14) | Kalenderdag | nej | motpart → Gridex | PRODAT E2SE6A | Efter dag 14: fel 312 | T §1.4 s. 4 | V04, PV-002, FT-09 |
| 83 | Aktörstest efter publicering i Edielportalen | Publiceringsdagen | Godkännande inom **90 dagar** | Dagar | nej | Gridex ↔ portalen | AGT | Kan leda till avslag | EDI-avtal 2026 §3.3 | T-39 (REV4-FLOW-02) |
| 84 | NBS-TGT slutgodkännande | Start av körningen | **24 timmar** | Timmar | nej | – | – | Ny körning | NBS TGT §§2.11–2.14 | VC-06 |
| **Lagring** | | | | | | | | | | |
| 85 | Beräkningsunderlag för andelstal och mätvärden | Startpunkt anges inte (Q8) | Räkenskapsinformation enligt bokföringslagen; övrigt **minst 6 år** | År | — | – | – | – | E 1 kap. 3 § s. 2 | EIFS-D-01-03-001, TD-08 |

## 3. Öppna frågor om frister

| # | Fråga | Tills vidare | Hänvisning |
|---|---|---|---|
| 1 | Flyttas EIFS-frister i dagar vid helg? Räknas mottagningsdagen? | Ingen flytt; mottagningsdagen räknas inte | Q11 |
| 2 | Startpunkt för tre vardagar vid saknad kvittens | Utgången av 30-minutersfristen | Q-D-01 |
| 3 | Startpunkt för skälig tid / 14 dagar vid mätvärdesfel | Upptäckt fel | Q-D-02 |
| 4 | Startpunkt för 21 dagar innan ny Z13 | Ursprunglig Z13 tillhanda hos nätet | Q18, Q-D-05 |
| 5 | Meddelande för anmälan av uppsägning samma dag (2027) | Registrera uppsägningsdag; inget meddelande | Q28 |
| 6 | Svensk mappning av EU 2026/855 steg 1.13–1.19 | Z03L → APERAK 30 min → Z04L 24 h; övrigt utreds | V46-B03, V46-B04 |
| 7 | NULL-värde före eller efter femte vardagen | Bevaka E:s frist; NULL efterlyses efter nästa rapporttillfälle | VT-28 |
| 8 | Lagringstider för råfiler, kvittenser och ärenden | Inget gallras | Q8 |
