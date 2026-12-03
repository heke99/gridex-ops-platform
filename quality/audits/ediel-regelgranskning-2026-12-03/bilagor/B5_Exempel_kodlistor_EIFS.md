# R5 – Exempelsamlingar, kodlistor, EIFS 2025:1

> **Läsanvisning.** Detta är en läsrapport; kravspecifikationens avsnitt 1 gäller där de skiljer sig. Rättat efter att bilagan skrevs: fråga Q12 är besvarad (ellagen 9 kap. 2 §) och Q21 likaså (EIFS 11 kap. 11 §). Kontrollpunkterna i EL-N6 är i huvuddokumentet uppdelade per paragraf.

Förkortningar: **UX** = exempelsamling per objekt (E5SE5A rev 1, 2025-04-30, 57 s.). **UA** = exempelsamling aggregerade serier (E5SE5A rev 2, 2025-10-01, 37 s.). **TSP** = Tidsserieprodukter_20260928.xls. **FOT** = Foreskrifterna_och_tidsserieprodukter_130124.xls. **RVK** = räkneverkskoder v1.7 (2023-02-20). **EIFS** = EIFS 2025:1. Sidnummer i UX/UA är hämtade ur att/-filerna (sidfot "Sida N av M"); sidnummer i EIFS ur textens löpande sidnummer.

## 1. LÄSKVITTO

| Dokument | Omfång | Läst | Delvis / anmärkning |
|---|---|---|---|
| Utkastet KRAVSPEC_OCH_SYSTEMDESIGN.md | 1052 rader | 1–1052 | — |
| UX clean/97e7d878-… | 2981 rader | 1–700, 700–1479, 1480–2239, 2240–2981 | Inga figurer. Exemplen innehåller "..." (utelämnade observationer) och "UNT+xxx" – källans egna luckor |
| UA clean/52174472-… | 1689 rader | 1–850, 850–1689 | S01-4 transaktion 3–7 visar bara IDE+PIA (källans egen förkortning) |
| TSP (13 blad) | Tidsserieprodukter 134 rader; Borttagna 546; Kommentarer 26; Description 42; Processtyper 13; PC o PT 993; OT 182; LOD o BAP 60; Objekttyper 30; Områdestyper 18; Aktörstyper 26; UnitType 39; Formatmakron 22 | Alla blad, alla rader (xlrd-dump). Borttagna rad 1–461 lästa i komprimerad form (kod, namn, PC/PT/OT/LOD/BAP, meddelandetyp, anmärkning; en rad per kod – värderaderna 2..n för samma kod ej visade); rad 462–546 i fulltext. PC o PT lästa grupperade per PC | Cellfärg (ändringsmarkering "avvikande färg") syns inte i dumpen – ändringar kan bara utläsas ur anmärkningskolumnen |
| FOT (4 blad) | TSP 79, PC och PT 26, OT 20, LOD och BAP 12 rader | Alla. De tre zip-kopiorna (…​.xls, (1), (2)) är byte-identiska | Daterad 2013-01-24; hänvisar till äldre föreskrift (kap. 4, 5, 7, 8; timvärden) – historik |
| RVK (3 blad) | Kodlista v1.7 145 rader, 800-serien 1 cellrad, Helgtabell 29 rader | Alla celler | Bladet "800-serien" har texten i en textruta, inte i celler. Rubrik, avsnitt 1 och 2 fram till "Rapporteringen för en uttagspunkt för november 1999 kan då göras på följande sätt: Kod…" kunde utvinnas ur filens råsträngar; det efterföljande räkneexemplet kunde inte läsas |
| EIFS ei/ec.txt | 1385 rader | 1–700, 700–1385 (kap. 1–12, allmänna råd, ikraftträdande) | — |

## 2. REGLER SOM SAKNAS I UTKASTET

Format: ID-prefix | typ | källa | roll | villkor → utfall.

### 2.1 Ur EIFS 2025:1 (B = föreskrift, R = allmänt råd)

| # | Prefix | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|---|
| **GOV-N1** | GOV | B | EIFS 1 kap. 3 § (s. 2) | EL (A) | Mätvärden/beräkningsunderlag lagras | Underlag för andelstal och mätvärden som är räkenskapsinformation arkiveras enligt bokföringslagen; annat beräkningsunderlag för andelstal och övriga mätvärden minst sex år. Paragrafen är passivt formulerad, inte uttryckligen begränsad till nätföretag (jfr Q8) |
| **GOV-N2** | GOV | B | EIFS 1 kap. 4 § 3 st. (s. 2) | EL | Egen sändning enligt 7–11 kap. | Bevisregeln (sänt i tid + kontrollerat kvittens) och "tre vardagar" gäller uttryckligen "avsändaren av Ediel-meddelanden enligt 7–11 kap." – inte 12 kap. (ESCO:s Z13/Z18). Se fel F1 |
| **GOV-N3** | GOV | B | EIFS 1 kap. 4 § 4 st. (s. 2) | A | Nätföretag lämnar information | Ska ske på lika villkor oavsett mottagare (grund för att EL och ES får samma format/tider) |
| **EL-N4** | EL | B | EIFS 11 kap. 18 § 3 st. (s. 26) | EL | Elanvändare påbörjar uttag utan att anmälan enligt 10 kap. 1 § kommit nätföretaget tillhanda **senast samma dag** | Anvisad elleverantör anses automatiskt vara leverantör. Detta är föreskriftsgrunden för att Z03LK måste vara framme senast inflyttsdagen (utkastets EL-05 anger bara H) |
| **EL-N5** | EL | B | EIFS 11 kap. 1 § sista strecksatsen (s. 20) | EL | Annan elleverantör har tidigare anmält påbörjande/övertagande i mätpunkten med samma startdatum | Nätföretaget kontrollerar detta; anmälan nr 2 är inte "fullständig" → besked enligt 11 kap. 5 § tredje strecksatsen (felaktig, med angivna fel). Systemet ska förvänta avvisning, inte Z04 |
| **EL-N6** | EL | B | EIFS 11 kap. 1–4 §§ (s. 20–21) | EL | Nätföretagets kontroll av Z03 / Z09B / Z09F-G / Z09D | Kontrollpunkter: Ediel-id finns; balansansvarig angiven; inkommit i tid; rätt anläggnings-id; rätt områdes-id; rätt kundidentitet (person-/org.nr "om sådant kan användas"); för 10:5 att tidslängd angetts; för 10:6 även nätföretagets id, hänvisning till ingånget/avslutat avtal, datum för ändring. Byggaren (M13) ska kontrollera samma punkter före sändning |
| **EL-N7** | EL | R | EIFS 10 kap. 1 § allmänna råd (s. 18–19) | EL | Elanvändare med skyddad identitet eller utländsk medborgare utan personnummer | Företrädesvis nätföretagets registrerade kundidentitet; i annat fall födelsedatum |
| **EL-N8** | EL | R | EIFS 11 kap. 1 § allmänna råd (s. 20–21) | EL | Nätföretaget misstänker att giltigt avtal saknas | Nätföretaget bör säkerställa avtal innan bytet genomförs och meddela elleverantören vad som krävs → bytet kan dröja utan negativ kvittens; handläggningsfall |
| **EL-N9** | EL | B | EIFS 10 kap. 2 § (s. 19) | EL | Avtal om att ta emot inmatad produktion | Anmälan **innan** mottagandet påbörjas/övertas, via Ediel, med: eget Ediel-id, nätföretagets id, anläggnings-id, områdes-id, balansansvarig, elproducentens identitet, namn och adress, orsak (påbörjande/övertagande), startdatum. Får inte sändas vid tvist om avtalets giltighet. Gäller inte mottagningspliktig leverantör som redan tar emot inmatningen (då 10:6) |
| **EL-N10** | EL | B | EIFS 10 kap. 6 § (s. 20) | EL | (a) Mottagningspliktig leverantör ingår/avslutar avtal om inmatning; (b) icke mottagningspliktig leverantör avslutar inmatningsavtal med elanvändare som har rätt till skattereduktion för mikroproduktion | **Omgående** anmälan med: anmälande leverantör, balansansvarig, nätföretag, anläggnings-id, områdes-id, "ingånget eller avslutat avtal", datum för ändring. (Utkastets EL-13 saknar "omgående", fältlistan och fall b) |
| **EL-N11** | EL | B | EIFS 11 kap. 7 § (s. 22) | EL | Fullständig anmälan om mottagen produktion | Bekräftelse senast tredje dagen med: anläggningsadress, producentens namn/adress, mätar-id, heltalssiffror, konstant, antal register och räkneverkskoder, tidslängd (kvart), rapporteringsfrekvens, avräkningsmetod, mätvärdesidentitet, tidpunkt, **beräknad nettoinmatning**. Ändrad start-/sluttid meddelas omedelbart |
| **EL-N12** | EL | B | EIFS 11 kap. 10 § (s. 23) | EL | Ny leverantör återtar övertagande | Befintlig leverantör får besked att leveransen behålls **senast dagen före den dag leveransstart skulle ha skett** (frist saknas i EL-10) |
| **EL-N13** | EL | B | EIFS 11 kap. 11 § (s. 23); 3 kap. 5 § 5 st. (s. 6) | EL | **Elanvändaren själv** begär ändrad tidslängd hos nätföretaget | Leveransskyldig elleverantör får samma meddelande (tidslängd, avräkningsmetod dygn/månad, ändringstidpunkt) omedelbart och senast inom 40 kalenderdagar – utan egen Z09F. Systemet ska ta emot oanmäld Z06F |
| **EL-N14** | EL | B | EIFS 7 kap. 1 § 3 st. (s. 10) | EL | Månadsavräknad punkt får kvartsmätning p.g.a. avtal/begäran | Avräkningsmetoden ska ändras till dygnsavräkning → rapporteringen går från månad (E66-S) till dygn (E66-T); jfr UX 2h |
| **EL-N15** | EL | B | EIFS 11 kap. 12 § (s. 23) | EL (anvisad) | Uttag påbörjat utan anmälan | Meddelande inom tre kalenderdagar **efter att nätföretaget fått kännedom**; innehåll: id:n, kundidentitet "om sådant kan användas", orsak = anvisningsleverans, startdatum, adress, kund, mätare, heltalssiffror, konstant, register/räkneverkskoder, tidslängd, frekvens, avräkningsmetod, mätvärdesidentitet, beräknad årsförbrukning. Kund-id kan alltså saknas i Z04A |
| **EL-N16** | EL | B | EIFS 11 kap. 13 § (s. 24) | EL | (a) El matas in första gången från anläggning med mottagningsplikt; (b) Z03 enligt 10:1 har inkommit för uttagspunkt **med tillhörande inmatningspunkt**; (c) anvisning enligt 12 § i sådan punkt | Inom tre kalenderdagar meddelande till mottagningspliktig leverantör med samma uppgifter som N15 + **referens till uttagspunkt** + beräknad nettoinmatning. Gäller inte om meddelande enligt 10:1 eller 10:6 anger att inmatningsavtal redan finns. → Efter eget Z03 på en uttagspunkt kan ett oombett Z04D komma för den knutna inmatningspunkten (RFF+Z07) |
| **MV-N17** | MV | B | EIFS 7 kap. 3 § (s. 11) | EL, ES | Inmatningspunkt | Enskilda mätvärden senast kl. 09.00 dagen efter mätdygnet till elleverantören som tar emot inmatningen, och till berättigade parter som elanvändaren godkänt. (MV-01 nämner bara uttagspunkt) |
| **MV-N18** | MV | B | EIFS 7 kap. 5 § 3 st. (s. 12) | EL, ES | Mätvärde saknades vid ordinarie tidpunkt | Korrigerade mätvärden rapporteras **inom en vardag efter att mätvärdet är tillgängligt** till mottagare enligt 3, 4 och 7 §§ |
| **MV-N19** | MV | B | EIFS 7 kap. 5 § 5 st. (s. 12) | EL | Månadsavräknad punkt, värde saknas | Nätföretaget ska kunna rapportera senast vid nästkommande rapporteringstillfälle (bevakning: nästa femte vardag) |
| **MV-N20** | MV | B | EIFS 7 kap. 7 § 2–4 st. (s. 13) | EL | Månadsavräknad: (a) värde saknas vid registreringstidpunkten; (b) värde registrerat vid annan tid än periodslut 00.00; (c) anläggning frånkopplad | (a) senast insamlade mätvärde rapporteras med uppgift att mätvärdet saknas (UX 1g, 1j: `QTY+220:NULL`, `QTY+136:NULL`, `STS+8+46`); (b) beräknas enligt 4 kap. 2 § och märks beräknat (UX 1f, 1k: `CAV+E28`, `STS+8+56`); (c) senast kända mätarställning rapporteras; allmänt råd: energin bör bli 0 |
| **MV-N21** | MV | B | EIFS 3 kap. 5 § 2–3 st. (s. 6) | EL | Månadsmätt månadsavräknad punkt | Registrering kl. 00.00 första dagen i månaden samt när leverans övertas, påbörjas eller avslutas vid annan tidpunkt → E66 med delperiod inom månad är normalfall (UX 1e, 1f) |
| **MV-N22** | MV | B | EIFS 7 kap. 10 § (s. 14); 4 kap. 4 § (s. 7) | EL | S02 | Avser energin för de **tolv följande månaderna**; värdet per månad = registrerad energi samma period föregående år (nyansluten: beräknad). Fristen gäller även anvisad elleverantör. (EL-18 saknar tolvmånadersinnehållet; UX 4a visar 12 observationer) |
| **MV-N23** | MV | B | EIFS 9 kap. 1–4 §§ (s. 17) | EL | Preliminära andelstal (S03) | Senast **den 24:e i månaden före leveransmånaden**: förbrukning per balansansvarig (9:2), nätförluster för leverantörens försäljning till nätföretaget (9:3), totalt preliminärt andelstal i området (9:4). Hela kWh, antal uttagspunkter per andelstal för förbrukning, registreringstidpunkt |
| **MV-N24** | MV | B | EIFS 9 kap. 5–6 §§ (s. 17–18) | EL | Slutliga andelstal (E31) | Senast **sista dagen i andra månaden efter leveransmånaden**: förbrukning per balansansvarig; nätförluster |
| **MV-N25** | MV | B | EIFS 9 kap. 7 § (s. 18); 6 kap. 7 § (s. 10) | EL | Slutliga andelstal rättas | Korrigerade andelstal rapporteras omedelbart, och före beräkningen av preliminära andelstal för samma månad tolv månader senare → rättelser kan komma upp till ~11 månader efter |
| **MV-N26** | MV | B | EIFS 8 kap. 1 §, 5 §, 7 § (s. 15–16) | EL (förlustleverantör) | Elleverantören levererar nätförluster | Samlat kvartsmätvärde för nätförlusterna senast kl. 09.00 dagen efter mätdygnet; ersatta värden märks "ska korrigeras"; korrigerade senast tolfte dagen efter mätdygnet (tidsserieprodukt L919Q) |
| **ES-N27** | ES | B | EIFS 7 kap. 8 § (s. 13–14) | ES | Månadsavräknad uttagspunkt | Mätvärden till berättigad part bara **på begäran**, senast vid nätföretagets debitering; därutöver mätarställning vid varje månadsskifte om debiteringsperioden > 1 månad, samt årsförbrukning |
| **ES-N28** | ES | R | EIFS 12 kap. 8 § allmänna råd (s. 30) | ES | Fältet "tidsplan för överföring" i Z13 | Anger önskad rapporteringsfrekvens: dygn eller månad. Begärs kvartsmätvärden rapporteras de varje dygn och punkten dygnsavräknas (6 c § mätförordningen) → begäran kan utlösa byte av avräkningsmetod (40 kalenderdagar, ES-10) och påverkar elleverantören (N13) |
| **ES-N29** | ES | B | EIFS 12 kap. 8 § 3 st. (s. 30) | ES | Kodvärden i Z13 | Riktning: import, export, ej specificerat. Energiprodukt: aktiv energi. Syfte: Samtycke, Avtal, Rättslig förpliktelse, Skydd av grundläggande intresse, Myndighetsutövning, Intresseavvägning, **Giltigt tillstånd saknas** (sju värden; utkastet anger B71–B76 = sex koder – kontrollera mot PRODAT fält 323). Elanvändarens identitet: personnummer, samordningsnummer, organisationsnummer |
| **ES-N30** | ES | B | EIFS 12 kap. 9 § 1 st. (s. 30–31) | ES | Löpande rapportering | Nätföretaget kontrollerar giltigt tillstånd även vid varje löpande rapportering → rapportering kan upphöra utan föregående Z15 om nätavtalet upphört; bevakning ska inte anta att uteblivna värden är fel |
| **ES-N31** | ES | B | EIFS 12 kap. 7 § p. 6–9 (s. 29) | ES | Onboarding hos ett nätföretag | Nätföretaget publicerar på sin webbplats: tidsfrist för kundens godkännande, hur berättigad part onboardas, **avgifter** för begäran, avslut och tillgång (6 kap. 7 a § ellagen), format. Motpartsregistret bör bära dessa uppgifter per nätföretag |
| **ES-N32** | ES | B | EIFS 7 kap. 12 § 3–4 st. (s. 15); 1 kap. 1 § (s. 1) | ES | **Elproducent** har utsett ett företag (6 kap. 3 a § ellagen) | Nätföretaget rapporterar producentens mätvärden via Ediel till det utsedda företaget och tar emot dess anmälningar via Ediel om start och avslut av rapporteringen. Skilt spår från elanvändarens tillstånd i 12 kap.; inget godkännandeflöde, ingen treveckorsfrist anges. Utkastet behandlar inte detta fall |
| **ES-N33** | ES | B | EIFS 12 kap. 8 § 1 st.; 2 kap. "Onboardas" (s. 4, 30) | ES | Begäran om tillgång | Ska göras via Ediel-meddelanden; för berättigad part är "onboarding" = de åtgärder som krävs för att kunna använda Ediel-systemet |
| **MV-N34** | MV | B | EIFS 7 kap. 1 § 4 st.; 2 kap. "Slutgiltiga mätvärden" (s. 5, 10) | A | Publicering till faktura | "Slutgiltiga mätvärden" = insamlade och klassificerade som slutgiltiga och **därmed godkända för slutgiltig fakturering**; "Preliminära mätvärden" = beräknade av nätföretaget och ska ersättas. Stöd för utkastets 4.5 (kvalitet 21 hålls utanför fakturaunderlag) – bör anges som B-förankring |

### 2.2 Ur exempelsamlingarna och kodlistorna (T)

| # | Prefix | Typ | Källa | Roll | Villkor | Utfall |
|---|---|---|---|---|---|---|
| **UTL-N40** | UTL | T | UX 1b–1n, 2a–2h (s. 8–47) | EL, ES | Application Reference för E66 | `23-<roll>-E66-S` när energin har månadsupplösning (`DTM+354:1:802`); `23-<roll>-E66-T` när energin har kvartsupplösning – även för **månadsavräknad** kvartsmätt anläggning (1h, 1m; ändringslogg rev 6: "Rättat E66-S till E66-T i exempel 1m"). 1n kallar dem "E66-SCH" resp. "E66-TIM" |
| **UTL-N41** | UTL | T | UX 1c, 1d, 1i, 1m (s. 9, 10, 21, 30); UA ändringslogg rev 14 | A | Segmentordning | Tolken får inte bero på: ordningen DTM+324/597/354 (varierar mellan exempel); ordningen NAD+MS/MR/roll ("ordningen spelar ingen roll", UA rev 14; APERAK-exempel har NAD+roll först); ordningen RFF+MG/RFF+AES inom SEQ; om mätarställningar kommer före eller efter energivärdena ("ordningen har ingen betydelse så länge de inte blandas om vartannat", 1i) |
| **UTL-N42** | UTL | T | UX 1b, 1c (s. 8–9) | A | Mätarnummer | `RFF+MG` anges bara en gång per register (vid första mätarställningen); övriga observationer för registret bär bara `RFF+AES` |
| **UTL-N43** | UTL | T | UX 1c, 1d (s. 9–10) | EL | Flera register | Två mätarställningar (föregående, senaste) per register, **en** gemensam energiobservation för transaktionen. Mätvärdeslagret måste skilja mätarställning per register från energi per transaktion |
| **UTL-N44** | UTL | T | UX 1e, 1f, 1i (s. 12–15, 21) | EL | Delperiod inom månad (leverantörsbyte, flytt, mätarbyte) | Upplösning anges ändå som månad (`1:802`) med **en** energiobservation. Kontrollen "antal observationer mot period/upplösning" (UTL-05) får inte kräva hel kalendermånad |
| **UTL-N45** | UTL | T | UX 1h, 1m, 1n, 2h (s. 20, 30–33, 46) | EL | Kvartsvärden i transaktion längre än ett dygn | Tillåtet för månadsavräknad kvartsmätt anläggning (hel månad, 2880 värden; delperioder 1306/1574/1632 värden) och för dygnen före byte månads→dygnsavräkning (2h: 1–7 dec, 672 värden). Precisering av UTL-04 |
| **UTL-N46** | UTL | T | UX 2c (s. 37–38) | EL, ES | Mätarbyte, kvartsmätt dygnsavräknad | Dygnet delas i två transaktioner (00:00–08:15, 08:15–00:00) eftersom mätarnumret skiljer; 33 + 63 värden. Kontroll ska godta period < dygn. Samma meddelande eftersom anledningen är densamma |
| **UTL-N47** | UTL | T | UX 2h (s. 46–47) | EL | Mätarbyte samtidigt med byte månads→dygnsavräkning | Mätarbytesdygnet sänds som **en** transaktion med bara den nya mätarens id |
| **UTL-N48** | UTL | T | UX 1i, 1n, 2e (s. 21, 32, 41); ändringslogg rev 4 | EL | Mätarbyte där anläggningen är månadsavläst före och/eller efter | Avläsningstidpunkten vid bytet anges som kl. 00.00 bytesdagen; vid övergång till kvartsmätning fylls kvartarna före bytet med 0 kWh (58 nollor för byte 14:30) |
| **UTL-N49** | UTL | T | UX 1m, 2c (s. 30, 37) | EL | Mätarbyte kvartsmätt→kvartsmätt | Bytestid avrundas till kvartsgräns (14.35 → 14.30); transaktionsperioden bryts vid den kvarten |
| **MV-N50** | MV | T | UX 1g, 1j, 1k, 1l (s. 17–29) | EL | Saknat värde vid månadsskifte | Först `QTY+220:NULL` / `QTY+136:NULL` + `STS+8+46`; senare ny transaktion för **samma period** med nyare registreringstid (`DTM+597` = tidpunkten då värdet ändrades/interpolerades) och `CAV+E28` + `STS+8+56` eller utan kvalitetskod. 1g: perioden kan vara uppdelad (godkänd del + NULL-del) i två transaktioner i samma meddelande; ersättningen gäller bara NULL-delen. 1l: en sen avläsning kan ge **två** rättelsemeddelanden (två månader) |
| **MV-N51** | MV | T | UX 1g, 1l (s. 17–19, 27–29) | A | Koppling mellan original och rättelse | Rättelsen har inte samma transaktions-id som den transaktion den ersätter (1g: rättelsen bär `MD…134`, den ersatta `MD…135`); ersättning ska avgöras på serie + period + registreringstid, aldrig på transaktions-id |
| **MV-N52** | MV | T | UX 2c, 2e (s. 37–38, 41–42) | EL, ES | Temporärt värde | `STS+8+21` per observation; ersätts av omsändning av hela transaktionen utan flaggan, med ny registreringstid |
| **MV-N53** | MV | T | UX 2d (s. 39–40) | EL | Produktion och förbrukning med **samma anläggnings-id** (efter överenskommelse; normalfallet är skilda id) | Två transaktioner som skiljs enbart av `CAV+E18` / `CAV+E17`. Mätseriens nyckel måste innehålla typ av anläggning (riktning) – saknas i utkastets 4.4 |
| **UTL-N54** | UTL | T | UX 2f (s. 43–44) | EL | Reaktiv energi | Egen transaktion, `LIN+++8716867000047:::9`, `MEA+AAZ++K3`. Enhetskontroll (UTL-07/E73) ska göras per produktkod, inte "alltid KWH" |
| **UTL-N55** | UTL | T | UX 2d, 3a (s. 39, 48) | EL | Anledning i E66 till elleverantör | Utöver `E88` förekommer `E44` (avräkning; 2d) och `E23` (maxeffekt efter bilateral överenskommelse; 3a). UTL-09 bör inte avvisa annan anledning än E88 för rollen DDQ |
| **UTL-N56** | UTL | T | UX 1b, 1e, 1f, 1i, 4a (s. 8–15, 21, 51) | EL | `RFF+TN` | Bär ärendereferensen ur `RFF+LI` i PRODAT: Z05-ärendet till tidigare leverantör, Z03-ärendet till ny, Z10-ärendet vid mätarbyte, Z04-ärendet i S02; alternativt koden `P`. "Ska fyllas i när E66 kan knytas till ett PRODAT-ärende" (1b) |
| **UTL-N57** | UTL | T | UX 4a (s. 51) | EL | S02 | `23-DDQ-S02-S`; `BGM+S02:SVK:260`; `MKS+23+E04`; `DTM+368` (senaste uppdateringstidpunkt) i stället för `DTM+597`; `STS+7++Z01:SVK:260`; `QTY+135` (prognos), 12 månadsobservationer, `STS+8+56` på beräknade; ingen typ av anläggning, inga mätarställningar. Ombud i UNB, juridisk avsändare i NAD |
| **UTL-N58** | UTL | T | UA S03-1 (s. 23–24) | EL | S03 | `23-DDQ-S03-S`; `BGM+S03:SVK:260`; `MKS+23+E04`; per transaktion `LOC+239`, [`NAD+DDK+<BA>`], `NAD+DDQ+<lev>`, `LIN`, `PIA+1+…` (tidsserieprodukt), `DTM+324/368/354:1:802`, `STS+7++Z01:SVK:260`, `MEA`, `CCI+++E02`/`CAV+E01`, `CCI+++E12`/`CAV+E17`, [`CCI+++Z01:SVK:260`/`CAV+:::<antal>`], `SEQ`, `QTY+135:<negativt>`. Tre produkter: L915, L916 (ingen BA), M350 (inga aktörer) |
| **UTL-N59** | UTL | T | UA E31-4 (s. 9–10) | EL | E31 slutliga andelstal | `23-DDQ-E31-S`; `BGM+E31::260`; `MKS+23+E02`; `STS+7++E43`; `QTY+136:<negativt>`; produkter L917 (med antal mätpunkter) och L918 (utan). Avvikande faktiskt antal anges som `CCI+++Z01:SVK:260`/`CAV+:::<n>` efter QTY i observationen (E31-2) |
| **UTL-N60** | UTL | T | TSP kolumn ValueNo-SignConv | EL | Tecken | Aggregerad förbrukning och andelstal negativa (−), aggregerad produktion positiv (+); enskilda mätvärden per mätpunkt (UT304Q/UT305Q) positiva (+). Tecken ska kontrolleras per tidsserieprodukt |
| **UTL-N61** | UTL | T | TSP Description; FOT blad OT | EL | Tidsseriens identitet i aggregerade meddelanden | Fem nycklar PC+PT+OT+LOD+BAP i `PIA+1+<PC>:PC:SVK:260+<PT>:PT:SVK:260+<OT>:OT:SVK:260+<LOD>:LOD:SVK:260+<BAP>:BAP:SVK:260` + de parametrar OT kräver: nätområde 260a (`LOC+239`) eller 260b/260c (`LOC+232`/`LOC+233`), balansansvarig 262 (`NAD+DDK`), elleverantör 510 (`NAD+DDQ`), köpare 524 (`NAD+BY`), säljare 525 (`NAD+SE`), mätpunkt 209 (`LOC+172`). E66/S02 bär ingen PIA |
| **ACK-N62** | ACK | T | UX Bil. 4 ex. 2–4 (s. 56–57); UA Bil. 6 ex. 1–4 (s. 32–37) | A | APERAK på UTILTS byggs | Se struktur 5.3. Tillägg mot utkastet: `BGM+<312/313>+<eget id>+9` (ingen AB); `DTM+735`; `DOC+<typ>::260+<originalets BGM-id>`; `NAD+MS`, `NAD+MR`, `NAD+<roll>`; per transaktion `ERC`, `FTX`, **`RFF+DM:<eget unikt id per kvittensrad>`**, `RFF+ACW:<originalets transaktions-id>`. Application Reference = originalets. Flera negativa transaktioner i samma APERAK "i enlighet med rekommendationerna" (ex. 4) |
| **ACK-N63** | ACK | T | UA Bil. 6 ex. 4 (s. 37) | A | Fel i UTILTS-huvudet | Ett negativt APERAK med `ERC+41/42`, `FTX+AAO++<fältnr>::260+<text>`, `RFF+DM`; **ingen** `RFF+ACW` och (när fältet som saknas är rollen) ingen `NAD+<roll>` |
| **ACK-N64** | ACK | T | UX Bil. 4 ex. 3–4; UA Bil. 6 ex. 2–3 | A | FTX-text i negativt APERAK på UTILTS | Kod 42: `FTX+AAO++<fält>::260+INCORRECT DATA <felaktigt värde>`; kod 41: `FTX+AAO++<fält>::260+MANDATORY FIELD MISSING`. Fältnummer kan ha bokstavssuffix (`264a`) |
| **ACK-N65** | ACK | T | UX Bil. 4 ex. 1 (s. 55); UA Bil. 6 ex. 3 (s. 35–36) | A | UTILTS-ERR byggs | Se struktur 5.4. Tillägg mot utkastet: Application Reference och `MKS` = originalets; seriens nycklar återges (LOC, och för aggregerade även `NAD+DDK` och `PIA`); `DTM+324` = originalets period; `STS+7` = originalets anledning; `STS+E01::260+41+<orsak>::260`; `RFF+TN` = originalets transaktions-id; `RFF+<originalets dokumenttyp>:<originalets BGM-id>` (`RFF+E66:` resp. `RFF+E31:`). Eget transaktions-id i IDE |
| **UTL-N66** | UTL | T | UX Bil. 4 ex. 1 (s. 55) | A | Mätarställningarnas tidpunkter ligger utanför leveransperioden | UTILTS-ERR `E50` (ogiltig period) – ytterligare utlösare för UTL-04 |
| **UTL-N67** | UTL | T | UA Bil. 6 ex. 3 (s. 35) | A | Energivärde saknas i mottagen transaktion | UTILTS-ERR `E87`; okänd enhet ger däremot negativt APERAK 42 fält 264a (anvisningsfel) – jfr UTL-07 som anger E73 för fel enhet (se F8) |
| **UTL-N68** | UTL | T | RVK kodlista, rad 3–7 | EL | `RFF+AES` | Värdet ska vara en kod ur Svenska kraftnäts räkneverkskodlista (5.6). Koderna avser normaltid året om. Fiktivt räkneverk (402, 412) rapporteras alltid = 0. Kod 901 = timmätt/kvartsmätt förbrukning |
| **GOV-N69** | GOV | T | UA ändringslogg rev 2 (s. 2); S01-3, S08-1 | — | FCR-bud/avrop i UTILTS | Exemplen S01-3 och S08-1 inaktuella efter 2026-04-14 (ersatta av XML-anvisning, Document/3277). Utanför EL/ES – bekräftar avgränsningen |

## 3. FEL ELLER OSÄKERHETER I UTKASTET

| # | Utkastet | Källan | Rättelse |
|---|---|---|---|
| F1 | GOV-05 (roll A): "Mottagaren uppmärksammas inom tre vardagar; avsändaren ska kunna visa…" | EIFS 1 kap. 4 § 3 st. (s. 2): gäller "avsändaren av Ediel-meddelanden enligt 7–11 kap.". ESCO:s meddelanden regleras i 12 kap. | Märk GOV-05 som B för EL; för ES är samma hantering ett designbeslut (D), inte föreskrift. Startpunkten för "tre vardagar" anges inte i källan |
| F2 | MV-05 typ B | EIFS 7 kap. 1 § (s. 11): står i **allmänna råd** ("innebär en skyldighet för elleverantörer att ta emot och behandla kvartsmätvärden"; ska visas för elanvändare enligt EIFS 2024:2) | Märk som allmänt råd (R), som MV-10. Lägg till visningskravet mot EIFS 2024:2 (ej läst) |
| F3 | MV-02 roll "EL, ES"; "slutliga senast tolfte dagen efter mätdygnet" | EIFS 7 kap. 5 § (s. 12): 1 st. gäller rapportering "till elleverantören"; 12-dagarsregeln gäller "slutgiltiga kvartsmätvärden som är **dygnsavräknade**"; 30 dagar kräver både platsbesök för felavhjälpning och huvudsäkring ≤ 63 A. 3 st. (en vardag) gäller mottagare enligt 3, 4 och 7 §§ | Begränsa 12/30 dagar till dygnsavräknade; för månadsavräknade gäller N19. För ES följer preliminärmärkningen av lika-villkor (N3), inte av 7:5 1 st. |
| F4 | ES-16: "kvartsmätta punkter senast kl 09.00 dagen efter mätdygnet" | EIFS 7 kap. 3–4 §§ (s. 11): gäller inmatningspunkt och "kvartsmätt **dygnsavräknad** uttagspunkt". Kvartsmätt månadsavräknad uttagspunkt faller under 7:8 (på begäran, vid debitering) tills avräkningsmetoden bytts (N28) | Skriv "dygnsavräknade punkter (uttag och inmatning)" |
| F5 | EL-06: fyra kalenderdagar för övertagande, samma dag för påbörjande | EIFS 10 kap. 3 § (s. 19): 1 st. nämner **både** påbörjande och övertagande med fyra kalenderdagar; 2 st. ger "samma dag" för påbörjande | Utkastets läsning stöds av 11 kap. 8 §, men källan är internt otydlig – notera som tolkning (se 6.1) |
| F6 | EL-13: "Anmälan (Z03 respektive Z09D)" | EIFS 10 kap. 2 § och 6 § (s. 19–20) | Komplettera med N9/N10 (innan start; omgående; undantag; fall med mikroproducent) |
| F7 | UTL-09: "Anledning E88 till elleverantör" | UX 2d (s. 39): E66 till DDQ med `STS+7++E44`; 3a (s. 48): `E23` | Se N55. Behåll "en anledning per meddelande" (stöds av 2c s. 37) |
| F8 | UTL-07: "Fel enhet → E73" | UX Bil. 4 ex. 4 (s. 57): enhet `KW` → negativt APERAK `ERC+42`, `FTX+AAO++264a::260+INCORRECT DATA KW`. UA Bil. 6 ex. 3 (s. 35): okänd enhet `Z02` → APERAK 42/264a | Okänd/ogiltig enhetskod är anvisningsfel (APERAK 42, fält 264a). E73 kan bara avse giltig kod som inte passar serien – kontrollera mot U Bil. 2 |
| F9 | Exempel E, förväntat APERAK: "`BGM+312`, `DOC+E66::260+N-E66-9001`, `ERC+100::260`, `RFF+ACW:N-TX-0001`" | UX Bil. 4 ex. 2 (s. 56) | Lägg till `FTX+AAO+++OK`, `RFF+DM:<eget id>`, `DTM+137`, `DTM+735`, `NAD+MS/MR`, `NAD+DGI`; BGM = `BGM+312+<id>+9` |
| F10 | §3.6 tabell: enhet "`KWH`", "DTM+597 … R" för alla | UX 2f, 3a; UA | Gäller E66 aktiv energi. Reaktiv: `K3`; effekt: `KWT`. S02/S03/E31 har `DTM+368` i stället för `DTM+597` |
| F11 | §3.6 tabell: "SG8 RFF+AES / RFF+MG … vid mätarställning" | UX 1b (s. 8) | RFF+MG en gång per register (N42) |
| F12 | 4.4 mätserie: nyckel (bolag, miljö, roll, mätpunkt, produkt, register) | UX 2d (s. 39) | Lägg till typ av anläggning (E17/E18/E20); "register" hör till mätarställningen, inte till energiserien (N43, N53). Mätarbyte ger nytt mätarnummer inom samma energiserie (2c) |
| F13 | MV-11 / Exempel H bygger på unika dokument- och transaktions-id | UX: nästan alla exempel återanvänder BGM-id `205436160319`, UNB-ref `3314` och `MD200205832134`, även mellan original och rättelse (1g, 1j, 1i) | Exempelsamlingen får inte användas som testvektor för unikhet; den är inte normerande där (se Q7) |
| F14 | 1.1 källregister | — | Saknar UA (exempelsamling aggregerade serier, E5SE5A rev 2, 2025-10-01) och FOT. Behövs för etapp 12 |
| F15 | §2.1 rollmatris: "Ta emot avräkningsvärden (S05) … balansansvarig" | TSP: ingen produkt har meddelandetyp S05; endast anmärkning "Kan även skickas i UTILTS S05" på 5031 och M346Q; L126 (S05) utgick 2018-01-19. UA har rubriken "S05 – Aggregerade värden för avräkning (från Balansansvarig)" men **inget S05-exempel** | S05 saknar både produkt och exempel i de lästa källorna; nedprioritera eller märk som obelagt |
| F16 | Läsanvisning: uppdraget antog att bladet "Formatmakron" beskriver hur tidsserieidentiteter byggs | TSP blad Formatmakron: beskriver Excel-kortkommandon (Ctrl+f/m/e/t formaterar tabellen) | Identiteten byggs enligt N61 (blad Description + OT) |
| F17 | ES-01/2.4: syfte = fält 323 "B71–B76" | EIFS 12 kap. 8 § (s. 30): sju syften | Se N29 |
| F18 | 2.5: "Månadsavräknad … till energitjänsteföretag: på begäran, senast vid nätföretagets debitering" | EIFS 7 kap. 8 § (s. 13) | Korrekt. Tillägg: UX saknar exempel på E66 till DGI med månadsvärden; enda DGI-exemplet (2g) är kvart/dygn |
| F19 | Inga fel funna i | EIFS | GOV-01, GOV-03, GOV-04, ID-08, EL-01–03, EL-07–12, EL-14, EL-18, ES-01, ES-02, ES-05, ES-06, ES-10–12, MV-01, MV-03, MV-04, MV-10 stämmer med lydelsen (med tilläggen ovan). "Tredje dagen" (11:6), "tolfte dagen" (7:5) är i källan utan precisering kalenderdag/vardag |

## 4. SVAR PÅ ÖPPNA FRÅGOR

| Fråga | Svar ur mina dokument |
|---|---|
| Q1 | Inget svar. UX anger bara "Anvisningsversion E5SE5A, revision 1, giltig fr o m 2025-06-01"; UA "Juni 2025" |
| Q2 | Berörs inte |
| Q3 | Inget svar. Samtliga exempel har ett UNH per UNB (`UNZ+1`) |
| Q4 | EIFS 11 kap. 6 § 2–3 st. och 7 § (s. 22): bara "ska omedelbart meddela elleverantören den nya tidpunkten"; ingen meddelandeform |
| Q5 | Regleras inte i EIFS. 12 kap. 11 § (s. 31) gäller nätföretagets register över tillgång (tas bort när det inte fyller syfte; allmänt råd tolv månader) – inte den berättigade partens lagring |
| Q6 | Ingen paragraf ger elleverantören historiska mätvärden före leveransstart. Elleverantören får: mätvärden för leveransen (7:3, 7:4, 7:7), uppskattad förbrukning för tolv kommande månader = föregående års månadsvärden (7:10, 4:4; S02) och beräknad årsförbrukning i bekräftelsen (11:6). Historik (minst tre år) finns för elanvändaren själv via Mina sidor i maskinläsbart format (12:4–5, s. 28) och för berättigad part via tillstånd (12:9, s. 31) |
| Q7 | Inget normerande svar; exemplen återanvänder id:n (F13) |
| Q8 | Delvis: EIFS 1 kap. 3 § (s. 2) – räkenskapsinformation enligt bokföringslagen, övrigt beräkningsunderlag minst sex år. Adressat anges inte; kapitlets övriga skyldigheter riktas till nätföretag. Mätvärden som ligger till grund för elhandelsföretagets fakturor är räkenskapsinformation oavsett denna paragraf |
| Q9 | EIFS 12 kap. 10 § 3 st. (s. 31): utan godkännande inom tre veckor "ska tillståndet betraktas som ogiltigt". Inget undantag för sent godkännande → ett Z14 efter tre veckor saknar stöd; ny begäran krävs |
| Q10 | Delvis: UA Bil. 6 ex. 4 (s. 37) – saknad underordnad roll ger negativt APERAK `ERC+41`, `FTX+AAO++509::260+MANDATORY FIELD MISSING`. Fallet "roll och Application Reference oförenliga" visas inte |
| Q11 | EIFS använder tre uttryck: "kalenderdagar" (7:10, 10:3, 11:8–9, 11:11–13, 11:16, 12:8), "vardagar/vardag" (definierat 1:2; 1:4, 3:5, 7:3, 7:5, 7:7, 7:10, 12:5, 12:11, 12:14) och obestämt "dagen" (11:6–7 och 11:14–15 "tredje dagen"; 7:5 och 8:7 "tolfte dagen"; 7:5 "trettionde dagen"; 9:5–6 "sista dagen i andra månaden"), samt "tre veckor" (12:10) och "en kalendervecka" (12:8). Eftersom vardag är särskilt definierat och annars skrivs ut, är obestämd "dag" kalenderdag – men det sägs inte uttryckligen. Handbokens 14 och 21 dagar finns inte i EIFS |
| Q12 | 14-dagarsregeln finns inte i EIFS 2025:1. EIFS 10 kap. 1 § (s. 18) hänvisar till 9 kap. 2 § första stycket ellagen; 11 kap. 1 § kräver bara att "anmälan inkommit i tid" utan att ange tiden. Regeln måste alltså sökas i ellagen (ej läst) |

## 5. STRUKTURER

### 5.1 Exempel per objekt (UX) – alla exempel

Gemensam segmentföljd E66: `UNA, UNB, UNH+1+UTILTS:D:02B:UN:E5SE5A, BGM+E66::260+<id>+9+AB, DTM+137, DTM+735:?+0100:406, MKS+23+E02::260, NAD+MS, NAD+MR, NAD+<roll>` | per transaktion `IDE+24, LOC+172, LOC+239, LIN, DTM+324:…:719, DTM+597, DTM+354, STS+7, MEA+AAZ, [RFF+TN], CCI+++E12::260, CAV+<E17/E18/E20>` | per observation `SEQ++n, [RFF+MG], [RFF+AES], QTY+220 eller QTY+136, [DTM+597], [CCI+++E22::260, CAV+E26/E27/E28], [STS+8+<kval>]` | `UNT, UNZ`. Avvikelser anges per rad. Relevans: **EL** = elhandelsföretag (DDQ), **ES** = energitjänsteföretag (DGI), — = annan roll.

| Ex. (sida) | Förutsättning | App.ref | Anl. | Uppl. | Särskilt | Rel. |
|---|---|---|---|---|---|---|
| 1b (8) | Månadsavräknad, ett register 101, leverantörsbyte 1 sept, till ny leverantör | 23-DDQ-E66-S | E88 | 1:802 | `RFF+TN:890123` (PRODAT-ärende). SEQ1–2 mätarställning (föreg./senaste), SEQ3 energi 1000. `UNT+36` | EL |
| 1c (9) | Två register 203/204 | 23-DDQ-E66-S | E88 | 1:802 | SEQ1–4 = 2 ställningar × 2 register, SEQ5 en energi (75). UNB-avsändare 66666 (ombud), NAD+MS 33333 | EL |
| 1d (10) | Tre register 800/801/802 (total, höglast, låglast) | 23-DDQ-E66-S | E88 | 1:802 | SEQ1–6 ställningar, SEQ7 en energi | EL |
| 1e (12) | Komplett kundflytt med leverantörsbyte 15 okt, verklig avläsning | 23-DDQ-E66-S ×2 | E88 | 1:802 | Två meddelanden: tidigare leverantör 1–15 okt (sänt 23 okt, `RFF+TN` = Z05-ärendet), ny leverantör 15 okt–1 nov (sänt 8 nov, `RFF+TN` = Z03-ärendet). Delperiod med upplösning månad, en energi | EL |
| 1f (14) | Kundflytt, värde saknas flyttdygnet → beräknat | 23-DDQ-E66-S ×2 | E88 | 1:802 | Tre mätarställningar (1 okt, 14 okt avläst `E27`, 15 okt beräknad `E28`); energi med `STS+8+56`; registreringstid = interpoleringstidpunkten. Ny leverantör: `RFF+TN:P` | EL |
| 1g (17) | Värde saknas vid månadsskifte, senaste ställning mitt i månaden | 23-DDQ-E66-S ×2 | E88 | 1:802 | Medd. 1 (10 nov): två transaktioner – 1–15 okt godkänd energi; 15 okt–1 nov `QTY+220:NULL`, `QTY+136:NULL`, `STS+8+46`. Medd. 2 (13 nov): 15 okt–1 nov med interpolerad ställning `E28`, energi 200 `STS+8+56`, `DTM+597` = 13 nov 03:00 | EL |
| 1h (20) | Månadsavräknad med kvartsvärden hel månad | 23-DDQ-E66-**T** | E88 | 15:806 | Register 901; SEQ1–2 ställningar, SEQ3–2882 = 2880 kvartsvärden (heltal) | EL |
| 1i (21) | Mätarbyte (Z10), månadsavläst före och efter | 23-DDQ-E66-S ×2 | E88 | 1:802 | Energi först, sedan ställningar. Medd. 1: 1–10 nov gamla mätaren `M-3333-OLD`; medd. 2: 10 nov–1 dec nya `M-5677-NEW`. Bytestid 14.30 rapporteras som 00.00. `RFF+TN` = Z10-ärendet | EL |
| 1j (23) | Värde saknas vid månadsskifte, ingen energi; värdet kommer senare | 23-DDQ-E66-S ×2 | E88 | 1:802 | Medd. 1: NULL + `STS+8+46`; medd. 2 (14 nov): samma period, ställning 2434, energi 1201 utan kvalitetskod, `DTM+597` = 14 nov 01:00 | EL |
| 1k (25) | Interpolerat värde vid månadsskifte, verkligt kommer senare | 23-DDQ-E66-S ×2 | E88 | 1:802 | Medd. 1: tre ställningar (1 okt, 14 okt, 1 nov `E28`), energi 1199 `STS+8+56`; medd. 2: energi 1200 utan kod; mellanställningen sänds inte om | EL |
| 1l (27) | Värde saknas vid två månadsskiften | 23-DDQ-E66-S ×3 | E88 | 1:802 | Medd. 10 dec: båda ställningar NULL, energi NULL `46`. 14 dec: två meddelanden (okt resp. nov) med interpolerad 1 nov-ställning `E28`, energi `STS+8+56` | EL |
| 1m (30) | Mätarbyte, kvartsmätt före och efter, månadsavräknad | 23-DDQ-E66-**T** ×2 | E88 | 15:806 | Medd. 1: 1 nov 00:00–14 nov 14:30, 1306 kvartsvärden, sedan två ställningar (901, gamla mätaren). Medd. 2: 14 nov 14:30–1 dec, 1574 värden + ställningar nya mätaren. Bytestid 14.35 → 14.30 | EL |
| 1n (32) | Mätarbyte månadsmätt → kvartsmätt, fortfarande månadsavräknad | 23-DDQ-E66-S, sedan -T | E88 | 1:802, sedan 15:806 | Medd. 1: 1–14 nov 00:00, månad, register 101. Medd. 2: 14 nov 00:00–1 dec, 1632 kvartsvärden varav de 58 första = 0; startställning kl 00:00 | EL |
| 2a (34) | Dygnsavräknad, ett dygn kvartsvärden | 23-DDQ-E66-T | E88 | 15:806 | SEQ1–2 ställningar (901), SEQ3–98 = 96 värden med upp till 3 decimaler | EL |
| 2b (35) | Utbytespunkt, två energiriktningar | 23-DEA-E66-T | E44 | 15:806 | `NAD+DEA`; `LOC+232` (source) och `LOC+233` (sink) i stället för `LOC+239`; `CAV+E20`; två transaktioner, samma anläggning, olika mätare | — |
| 2c (37) | Mätarbyte, dygnsavräknad kvartsmätt | 23-DDQ-E66-T | E88 | 15:806 | Två transaktioner i samma meddelande: 00:00–08:15 (33 värden, `M-3333`) och 08:15–00:00 (63 värden, `M-7777`); första värdet efter bytet `STS+8+21`; rättas genom omsändning med ny registreringstid. Ingen `RFF+TN` | EL |
| 2d (39) | Produktion och förbrukning med samma anläggnings-id (efter överenskommelse) | 23-DDQ-E66-T | **E44** | 15:806 | Två transaktioner: `CAV+E18` och `CAV+E17`; samma mätarnummer | EL |
| 2e (41) | Mätarbyte efter byte från månadsmätning | 23-DDQ-E66-T | E88 | 15:806 | Hela dygnet 10 nov: startställning 0 satt till 00:00; 58 kvartar = 0; kvart 59 `STS+8+21` | EL |
| 2f (43) | Aktiv och reaktiv energi | 23-DDQ-E66-T | E88 | 15:806 | Transaktion 2: `LIN+++8716867000047:::9`, `MEA+AAZ++K3`; egna mätarställningar | EL |
| **2g (45)** | Som 2a, till energitjänsteföretag | **23-DGI-E66-T** | **E23** | 15:806 | `NAD+DGI`; i övrigt identisk struktur (två mätarställningar + 96 värden) | **ES** |
| 2h (46) | Mätarbyte + byte månads→dygnsavräkning | 23-DDQ-E66-T ×2 | E88 | 15:806 | Medd. 1 (8 dec): 1–8 dec 00:00, 672 värden, gamla mätaren, `RFF+TN` = Z10. Medd. 2 (9 dec): hela 8 dec i en transaktion, bara nya mätarens id | EL |
| 3a (48) | Maxeffekt (endast efter bilateral överenskommelse) | 23-DDQ-E66-S | E23 | 1:802 | `LIN+++8716867000016:::9`, `MEA+AAZ++KWT`, `QTY+42:100`, [`DTM+597` tidpunkt], `CCI+++E07::260`/`CAV+E12::260` (Peak). Fragment | EL (bilateralt) |
| 3b (49) | Komplex anläggning utan mätare, till angränsande nätägare | 23-DEA-E66-T | E23 | 15:806 | Inga mätarställningar, ingen RFF+MG; SEQ1–96 | — (visar att E66 utan mätarställning är giltigt) |
| 3d (50) | Till Cesar (elcertifikat) | 23-PQ-E66-T | E23 | 15:806 | UNB-mottagare 82140, NAD+MR 66800; `NAD+PQ`; `CAV+E18`; anläggning `HULT::89` i icke koncessionspliktigt nät. `UNT+127` | — |
| 4a (51) | S02 förbrukningsprognos 12 månader | 23-DDQ-S02-S | Z01:SVK:260 | 1:802 | Se N57. `LOC+172+ANLID33333::89`; `RFF+TN:445566` (Z04-ärendet) | EL |
| 6a (52) | E30 en mätarställning | 23-MDR-E30-S | E23 | — | `NAD+MDR`; ingen period, ingen upplösning, ingen LIN/MEA. `UNT+20` | — |
| 6b (53) | E30 ett dygn kvartsvärden utan ställningar | 23-MDR-E30-T | E23 | 15:806 | Ingen LIN/MEA | — |
| 6c (54) | E30 kvartsvisa mätarställningar, 191 av 192 | 23-MDR-E30-T | E23 | — | Lucka behöver inte signaleras | — |

**DGI:** exakt ett exempel (2g). Inget DGI-exempel finns för månadsvärden, mätarbyte, rättelse, produktion, eller för kvittens/ERR i rollen DGI. Alla kvittensexempel är i rollen DDQ.

### 5.2 Aggregerade serier (UA) – alla exempel

| Ex. (sida) | Från → till | App.ref | BGM / skede | Anl. | Uppl. | Produkt(er) (PC/PT/OT/LOD/BAP) | Rel. |
|---|---|---|---|---|---|---|---|
| E31-1 (6) | Nätägare → eSett | 23-DDX-E31-T | E31::260 / E02 | E44 | 15:806 | M904Q Z04/Z51/Z02/Z54/Z04; negativa värden; `STS+8+56` | — |
| E31-2 (7) | Nätägare → eSett | 23-DDX-E31-S | E31 / E02 | E43 | 1:802 | U917 (Z04/U85/Z04/Z58/Z04), U918 (PT Z86); antal mätpunkter + avvikande antal | — |
| **E31-4 (9)** | Nätägare → elleverantör | **23-DDQ-E31-S** | E31 / E02 | E43 | 1:802 | L917 Z04/U85/Z06/Z58/Z04 (`NAD+DDK`+`NAD+DDQ`, antal 453, `QTY+136:-1204`); L918 Z04/Z86/Z05/Z58/Z04 (endast `NAD+DDQ`, inget antal) | **EL** |
| E31-5 (11) | Nätägare → nätägare (bilateralt) | 23-DEA-E31-T | E31 / E02 | E44 | 15:806 | L120Q Z02/U70/Z07/Z54/Z04; `LOC+232/233`; tecken per riktning | — |
| S01-1 (12) | eSett → nätägare | 23-DEA-S01-T | S01:SVK:260 / E03 | E44 | 15:806 | M346Q Z04/Z51/Z02/Z54/Z05 | — |
| S01-3 (13) | SvK → balansansvarig | 23-DDK-S01-A52 | S01 / E03 | E44 | 60:806 | S402; `MOA+9:<belopp>:EUR` + `QTY+136`. Inaktuellt efter 2026-04-14 | — |
| S01-4 (14) | eSett → balansansvarig | 23-DDK-S01-S | S01 / E03 | E43 | 1:802 | L354, L355, L359, L479, L480, L363, L208, L209, L210 (`NAD+BY`/`NAD+SE`, `MOA+9:…:SEK`), L427 (`PRI+CAL:888.12345`, `CUX+2:SEK`), L517, L518 | — |
| S01-6 (18) | SvK → balansansvarig | 23-DDK-S01-A52 | S01 / E03 | E44 | 15:806 | S307; `LIN+++7331507000051`, `MEA+AAZ++HTZ`. `UNT+212` | — |
| S01-7 (19) | SvK → balansansvarig | 23-DDK-S01-A51 | S01 / E03 | E44 | 60:806 | S427, S428; `LIN …0016`, `MEA+AAZ++MAW` | — |
| S01-8 (21) | SvK → balansansvarig | 23-DDK-S01-A47 | S01 / E03 | E44 | 60:806 | S446, S447 | — |
| **S03-1 (23)** | Nätägare → elleverantör | **23-DDQ-S03-S** | S03:SVK:260 / E04 | Z01:SVK:260 | 1:802 | L915 Z04/U82/Z06/Z58/Z01; L916 Z04/Z83/Z05/Z58/Z01; M350 Z04/Z84/Z02/Z58/Z01; `QTY+135` negativt; `DTM+368` | **EL** |
| S03-2 (25) | Nätägare → eSett | 23-DDX-S03-S | S03 / E04 | Z01 | 1:802 | U915, U916 | — |
| S03-3 (27) | Nätägare → balansansvarig | 23-DDK-S03-S | S03 / E04 | Z01 | 1:802 | U916, L915, M350 | — |
| S04-2 (29) | eSett → balansansvarig | 23-DDK-S04-S | S04:SVK:260 / E04 | Z01 | 1:802 | L131, L132, L349 | — |
| S08-1 (31) | SvK → balansansvarig | 23-DDK-S08-A52 | S08:SVK:260 / E05 | Z03:SVK:260 | 60:806 | S420; `RFF+BD`, `PRI+CAL`, `CUX+2:EUR`, `QTY+194/195`, `STS+14++S16:::<text>`. Inaktuellt efter 2026-04-14 | — |

Application Reference har alltså formen `23-<roll>-<typ>-<S|T|processtyp>`; sista ledet är en processtypskod (A47/A51/A52) för reservserier från Svenska kraftnät.

### 5.3 APERAK på UTILTS – alla exempel

Segmentföljd: `UNB+…+<originalets Application Reference>++1`, `UNH+1+APERAK:D:04A:UN:E5SE5A`, `BGM+<312|313>+<eget id>+9`, `DTM+137`, `DTM+735:?+0100:406`, `DOC+<E66|E31>::260+<originalets BGM-id>`, `NAD+MS`, `NAD+MR`, `NAD+<roll>` (ordningen varierar), sedan per transaktion `ERC+<kod>::260`, `FTX+AAO…`, `RFF+DM:<eget id>`, `RFF+ACW:<originalets IDE-id>`, `UNT`, `UNZ`.

| Källa | Fall | BGM | ERC / FTX | Referenser |
|---|---|---|---|---|
| UX ex. 2 (56); UA ex. 1 (32) | Båda transaktionerna godkända | 312 | 2 × `ERC+100::260`, `FTX+AAO+++OK` | `DOC+E66::260+205436160319` / `DOC+E31::260+…`; `RFF+DM:APE12345/6`; `RFF+ACW:MD832134/5`. `UNT+17` |
| UX ex. 3 (56) | Tx 1 okänd kod för typ av anläggning, tx 2 rätt → **två** APERAK | 313 och 312 | `ERC+42::260`, `FTX+AAO++513::260+INCORRECT DATA E71`; resp. `ERC+100`, `OK` | `UNT+13` vardera |
| UX ex. 4 (57) | Båda fel → ett APERAK | 313 | `ERC+42`, `FTX+AAO++264a::260+INCORRECT DATA KW`; `ERC+41`, `FTX+AAO++223::260+MANDATORY FIELD MISSING` | `UNT+17` |
| UA ex. 2 (34) | Tx 1 saknar leveransperiod, tx 2 rätt → två APERAK | 313 och 312 | `ERC+41`, `FTX+AAO++245::260+MANDATORY FIELD MISSING` | — |
| UA ex. 3 (35) | Tx 1 okänd enhet (anvisningsfel) + tx 2 funktionsfel | 313 + UTILTS-ERR | `ERC+42`, `FTX+AAO++264a::260+INCORRECT DATA Z02` | — |
| UA ex. 4 (37) | Fel i huvudet (underordnad roll saknas) | 313 | `ERC+41`, `FTX+AAO++509::260+MANDATORY FIELD MISSING`, `RFF+DM` | Ingen `RFF+ACW`, ingen `NAD+<roll>`. `UNT+11` |

### 5.4 UTILTS-ERR – alla exempel

| Källa | Fall | Segment i ordning |
|---|---|---|
| UX ex. 1 (55) | Mätarställningarnas tidpunkter utanför leveransperioden → `E50` | `UNB … 23-DDQ-E66-S++1`, `UNH+1+UTILTS:D:02B:UN:E5SE5A`, `BGM+ERR::260+<id>+9+AB`, `DTM+137`, `DTM+735`, `MKS+23+E02::260` (samma som avvisat), `NAD+MS`, `NAD+MR`, `NAD+DDQ`, `IDE+24+<eget id>`, `LOC+172`, `LOC+239`, `DTM+324` (originalets period), `STS+7++E88::260` (originalets), `STS+E01::260+41+E50::260`, `RFF+TN:MD832134`, `RFF+E66:205436160319`, `UNT+17`. Därtill positivt APERAK för den andra transaktionen |
| UA ex. 3 (35–36) | Energivärde saknas → `E87` | Som ovan men `LOC+239`, `NAD+DDK+11111`, `PIA+1+…` (seriens nycklar), `DTM+324`, `STS+E01::260+41+E87::260`, `STS+7++E43::260`, `RFF+E31:<BGM-id>`, `RFF+TN:<tx-id>`, `UNT+18` |

### 5.5 Tidsserieprodukter (TSP 2026-09-28)

**Uppbyggnad.** Kortkod (t.ex. L917) är Svenska kraftnäts beteckning för en unik kombination av fem nycklar: ProductCharacteristic (PC), ProductType (PT), IdentityType (OT), LevelOfDetails (LOD), BusinessActivityPhase (BAP). Suffix Q = kvartsupplösning (ersatte timvarianterna hösten 2023). Kolumnerna TILL_SVK/FRAN_SVK: J/N, E = eSett. Listan täcker enligt bladet Kommentarer bara det Svenska kraftnät identifierat; serier mellan nätägare, balansansvariga och leverantörer "finns ej säkert beskrivna".

**Produkter där elleverantör (SU) är part eller mottagare**

| Kod | Namn | PC/PT/OT/LOD/BAP | Medd. | Uppl. | Typ av anl. | Anl. | Avr.metod | Skede | Identitet (fält) | Värden (fält) | Enhet | Tecken | Till/Från SvK | Anm. |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| UT304Q | Uppmätt inmatning per mätpunkt och NA | Z01/U65/X28/Z54/Z04 | E66 | 15:806 | E18 | E88 | — | E02 | MP 209, NA 260a, BR 262, SU 510 | 1 kvantitet (516), 2 mätarställning (517) | Energi Z52 (264) | + | N/J | Ny hösten 2023, ersätter UT304 |
| UT305Q | Uppmätt utmatning per mätpunkt och NA | Z04/U65/X28/Z54/Z04 | E66 | 15:806 | E17 | E88 | — | E02 | som ovan | som ovan | Energi | + | N/J | Ny hösten 2023, ersätter UT305 |
| L915 | Preliminära andelstal per BR, SU och NA | Z04/U82/Z06/Z58/Z01 | S03 | 1:802 | E17 | Z01 | E01 | E04 | NA 260a, BR 262, SU 510 | 1 kvantitet (515), 2 totalt antal mätp. (507a), 3 antal ingående mätp. (507b) | Energi | − | N/N | UA S03-1 tx 1 |
| L916 | Preliminära andelstal förluster per SU och NA | Z04/Z83/Z05/Z58/Z01 | S03 | 1:802 | E17 | Z01 | E01 | E04 | NA 260a, SU 510 | kvantitet (515) | Energi | − | N/N | S03-1 tx 2 |
| M350 | Summa preliminära andelstal per NA | Z04/Z84/Z02/Z58/Z01 | S03 | 1:802 | E17 | Z01 | E01 | E04 | NA 260a | kvantitet (515) | Energi | − | N/N | S03-1 tx 3 |
| L917 | Slutliga andelstal per BR, SU och NA | Z04/U85/Z06/Z58/Z04 | E31 | 1:802 | E17 | E43 | E01 | E02 | NA, BR, SU | 1 kvantitet (516), 2 (507a), 3 (507b) | Energi | − | N/N | E31-4 tx 1 |
| L918 | Slutliga andelstal förluster per SU och NA | Z04/Z86/Z05/Z58/Z04 | E31 | 1:802 | E17 | E43 | E01 | E02 | NA, SU | kvantitet (516) | Energi | − | N/N | E31-4 tx 2 |
| L919Q | Uppmätta förluster per SU och NA, 15 min | Z04/Z76/Z05/Z54/Z04 | E31 | 15:806 | E17 | E44 | E02 | E02 | NA, SU | kvantitet (516) | Energi | − | N/N | Ny hösten 2023 |
| L920Q | Schablonleverans förluster per SU och NA, 15 min | Z04/Z91/Z05/Z54/Z04 | E31 | 15:806 | E17 | E44 | E02 | E03 | NA, SU | kvantitet (516) | Energi | − | N/N | Ny hösten 2023 |
| L633Q–L638Q, L641Q, L642Q | Produktion per NA, BR och SU, 15 min: ospec. (U65), vatten (U04), vind (U02), kärnkraft (U03), övr. värme (U72), gasturbin/diesel (U73), sol (U84), våg (U05) | Z01/&lt;PT&gt;/Z06/Z54/Z04 | E31 | 15:806 | E18 | E44 | E02 | E02 | NA, BR, SU | kvantitet (516) | Energi | + | N/N | "Anges i PRODAT", ny 2023-10-01 |
| L639Q, L640Q | Uppmätt förbrukning (U65) / avkopplingsbar last (U78) per NA, BR och SU, 15 min | Z04/&lt;PT&gt;/Z06/Z54/Z04 | E31 | 15:806 | E17 | E44 | E02 | E02 | NA, BR, SU | kvantitet (516) | Energi | − | N/N | "Anges i PRODAT", ny 2023-10-01 |
| L651Q | Havsbaserad vindkraftprod. | Z01/Z87/Z06/Z54/Z04 | E31 | 15:806 | E18 | E44 | E02 | E02 | NA, BR, SU | kvantitet | Energi | + | N/N | **Ny 2025-06-01** |
| L652Q | Energilager produktion | Z01/X91/Z06/Z54/Z04 | E31 | 15:806 | E18 | E44 | E02 | E02 | NA, BR, SU | kvantitet | Energi | + | N/N | **Ny 2025-06-01** |
| L653Q | Energilager förbrukning | Z04/X91/Z06/Z54/Z04 | E31 | 15:806 | E17 | E44 | E02 | E02 | NA, BR, SU | kvantitet | Energi | − | N/N | **Ny 2025-06-01** |
| L654Q | Uppmätt industriförbrukning > 50 MW | Z04/Z02/Z06/Z54/Z04 | E31 | 15:806 | E17 | E44 | E02 | E02 | NA, BR, SU | kvantitet | Energi | − | N/N | **Ny hösten 2026** |

Ingen produkt i listan har meddelandetyp S02 eller S05. Ingen produkt är särskilt avsedd för energitjänsteföretag; närmast E66 med anledning E23 är U1009Q/U1010Q (Z01 resp. Z04/U01/X55/Z54/Z04, objekt i fält 533, till Svenska kraftnät) – annan identitetstyp än 2g, som använder mätpunkt/nätområde.

**Övriga aktuella produkter (inte till elleverantör):** 5031, 5032, 5033 (priser, S01, tim); K120Q, L120Q (utbyte, E31); L131, L132, L349 (S04); L208, L209, L210, L354, L355, L359, L363, L420Q, L427, L479, L480, L517, L518, L562Q, L563Q, L768 (S01 till BA); M346Q (S01), M904Q, M908 (E31; M908 fortfarande 60:806); S1027_5, S1027_6, S195, S196, S197, S307, S337_1, S338_1, S342_2, S398, S399, S402, S403, S427–S430, S437, S444–S447 (S01); S419, S420, S423, S424, S431, S432 (S08); U1009Q, U1010Q, U1011Q, U108Q, UT306Q, UT307Q, UT308Q, V1009Q, V1010Q (E66); U915–U918 (till eSett).

**Tillkommet/utgått 2025–2026** (anmärkningskolumnen och bladet Borttagna):
- Nytt 2025-06-01: L651Q, L652Q, L653Q. Nytt hösten 2026: L654Q. S431/S432: "Rättat meddelandetyp maj 2025" (nu S08).
- "Utgick i listan publicerad maj 2025" (flyttade till Borttagna; flertalet upphörde hösten 2023): timvarianterna K120, L120, L336, L420, L562, L563, L633–L642, L919, L920, M346, M904, N346, U1009, U1010, U1011, U108, UT304–UT308, V1009, V1010; samt antalsvärdena (507a/507b) i L131, L354, L479.
- "Utgick i listan publicerad september 2026": L336Q (Total uppmätt förbrukning per CO och BR exkl. nätförluster, 15 min; Z12/Z04/U05/Z59/Z54/Z05, S01).
- Tidigare (ur Borttagna): 2023-04-28-listan – 5039, 5040, S400, S401, S404, S405, S421, S422, S425, S426, S433, S434, S438 (utgick juni 2023); maj 2022 – S321–S324, S327, S328; 2020 – L403–L405, L407, L408, L410, L417, L418, S365–S368; kv. 2 2019, april 2019, april 2018 och 2018-01-19 (eSett-införandet, bl.a. L126 = enda S05-produkten) samt äldre.

**Processtyper:** A01 Day ahead · A05 Metered data aggregation · A06 Imbalance settlement · A08 Central reconciliation · A17 Schedule day · A27 Reserve resource process · A40 Intraday process · A47 Manual frequency restoration reserve · A51 Automatic frequency restoration reserve · A52 Frequency containment reserve · Z05 Bilateral trade (nordisk kod) · Z12 Billing (preliminär kod).

**PC** (28 st.): Z01 Elektrisk produktion (E18) · Z02 Elektriskt utbyte (E20) · Z03 Elhandel · Z04 Elförbrukning (E17) · Z06 Reaktiv effekt · Z07 Hydrologi · Z08 Meteorologi · Z09 Elektrisk kapacitet · Z51 Momentan reserv · Z52 Snabb frekvensreserv · Z53 Effektreserv · Z54 Snabb reserv · Z55 Långsam reserv · Z56 Reaktiv reserv · Z57 Reglerstyrka · Z58 Priser · Z59 Värde på kraft · Z60 Elektrisk balans · Z61 Kvarkraft · Z62 Transitering · Z63 Balansreglering · Z64 Effektkraft · Z65 Avräknad kraft · Z66 Övrigt · Z67 Fakturering · Z68 Abonnemang · Z69 Gas · Z70 Överföringsförluster. PT-koderna (963 rader) är beroende av PC; de som används mot elleverantör: Z01: U65 uppmätt, U02 vind, U03 kärnkraft, U04 vatten, U05 våg, U72 termisk, U73 gasturbin/diesel, U84 sol, Z87 vind havsbaserad, X91 energilager. Z04: U65 uppmätt utmatning, U78 avkopplingsbar, U82 prel. andelstal förbr., U85 slutl. andelstal förbr., Z02 effektintensiv industri, Z76 uppmätta förluster, Z83 prel. andelstal förl., Z84 prel. andelstal total, Z86 slutl. andelstal förl., Z91 prel. schablonlev. förl., X91 energilager.

**OT som används mot elleverantör:** X28 Mätpunkt/Nätområde/Balansansvarig/Elleverantör (209, 260a, 262, 510) · Z02 Nätområde (260a) · Z05 Nätområde/Elleverantör (260a, 510) · Z06 Nätområde/Balansansvarig/Elleverantör (260a, 262, 510). Hela listan: X01–X93, Z01–Z99, ZCO (181 koder).

**LOD:** Z54 kvart fast 15:806 · Z55 timme fast 60:806 · Z56 dygn 1:804 · Z57 vecka 7:804 · Z58 månad fast 1:802 · Z59 år 1:801 (hela listan Z50–Z97: minut/5 min/10 min/kvart/timme/dygn/vecka/månad/år i varianterna fast, punkter, index, variabel, höglast/låglast). **BAP:** Z51 Strukturering (1) · Z01 Planering/Handel (2) · Z03 Drift (3) · Z04 Mätning/Rapportering (4) · Z05 Avräkning (5) · Z56 Fakturering (6).

**UnitType (kod, värdetyp, namn, UTILTS-produkt-id):** Z51 kvantitet effekt 8716867000016 · Z52 energi 8716867000030 · Z53 energi/tid 8716867000030 · Z55 temperatur 7331507000037 · Z56 global solinstrålning 7331507000044 · Z57 frekvens 7331507000051 · Z58 volym 7331507000068 · Z59 längd 7331507000075 · Z60 flöde 7331507000082 · Z61 hastighet 7331507000099 · Z62 procent · Z63 tid 7331507000013 · Z64 reglerstyrka 8716867000016 · Z65 delar · Z66 vinkel · Z67 ingen · Z68 kod · Z69 tryck · Z70 belopp valuta 7331507000020 · Z71 reaktiv effekt 8716867000023 · Z72 skenbar energi · Z73 reaktiv energi 8716867000047 · Z74 reaktiv energi/tid 8716867000047 · Z75 värmevärde 7331507000105 · Z76 datum · Z81 pris valuta/energi 8716867000030 · Z82 valuta/effekt 8716867000016 · Z83 valuta/reglerstyrka 8716867000016 · Z84 valuta/styck · Z85 valuta/valuta 7331507000020 · Z86 valuta/tid 7331507000013 · Z87 valuta/reaktiv effekt 8716867000023 · Z88 valuta/skenbar effekt · Z90 text · Z91 skenbar effekt · Z92 antal · Z93 antal per transaktion · Z95 mätarställning. Enhetskoder i MEA ur exemplen: KWH, K3 (kVArh), KWT (kW), MAW (MW), HTZ (Hz).

**Objekttyper:** * objekt · AB abonnemang · AN anläggning · AP abonnemangspunkt · BD bud · CO korridor · CT kontrakt · CU valuta · EF effektgräns · FF felfall · FN fiktivt reglerobjekt NBS · IN faktura/utanordning · LV gränsvärdesobjekt · MO meteorologiskt objekt · MP mätpunkt · OB generell identitet · OR avrop · PR produktslag · PS kraftsystemobjekt · RO reglerobjekt · SP specialreglering · ST station · TG transitgrupp · TL transmissionsförbindelse · TO transiteringsobjekt · TS specifik tidsserieidentitet · UA Emfip prod/cons unit · UB Emfip gen unit · UN aggregat. **Områdestyper:** * · BA börsområde · CA snittområde · CO kontrollområde · CR valutaområde · CU land · GA gasnätområde · GO gaskontrollområde · HA HVDC-område · MA meteorologiskt · NA nätområde · NE utländskt nätområde · PA prisområde · RA reservområde · SY synkronområde · ZN zon · ZO driftzon. **Aktörstyper:** * företag · AB stamnätsabonnent · BR balansansvarig · CO ombud · ED Edielanvändare · EN entreprenör · EU elanvändare · GB gasbalansansvarig · GG gasnätägare · GO nätägare · GS gasleverantör · GT gastransportör · HP trader · LS förlustleverantör stamnätet · MI meteorologiskt institut · OW anläggningsägare · PQ certifikatsutfärdare · PR producent · PX marknadsorganisatör · SG gassystemansvarig · SO systemansvarig · SR balansavräkningsansvarig · SU elleverantör · UB utländsk balansansvarig · XX dummy. (Ingen aktörstyp för energitjänsteföretag finns i listan.)

**Formatmakron:** inte en identitetsregel – bladet beskriver Excel-makron (se F16).

**FOT (2013):** kopplar äldre föreskrifts kap. 4 (samlade timmätvärden) och kap. 5 (andelstal) till produkter och mottagare: till leverantör L633, L639, L403, L919, L915, L916, M350, L917, L918. Av dessa finns i dagens lista bara Q-varianterna respektive andelstalsprodukterna; L403 utgick 2020. Regeln "antal mätpunkter anges, utom för nätförluster, förbrukningsprofil och totalt preliminärt andelstal" och aktörsplacering (BA fält 262, leverantör 510, köpare 524, säljare 525) gäller fortfarande enligt TSP.

### 5.6 Räkneverkskoder v1.7 (fältet "Meter Time Frame"; `RFF+AES` i UTILTS, register i PRODAT)

Kolumner: kod = räkneverk (tim, dag, månad, helglista). Udda kod = höglast/första räkneverket, följande kod = "låglast övrig tid" om inget annat anges.

| Tarifftyp | Koder |
|---|---|
| Enkeltariff, 1 räkneverk | **101** ett räkneverk 00–24 mån–sön jan–dec |
| Tidstariff, 2 räkneverk (nov–mar, mån–fre) | 201/202 06–22 lista 0 · 203/204 06–22 lista 1 · 205/206 06–22 lista 2 · 207/208 06–22 lista 3 · 209/210 06–22 lista 4 · 211/212 06–21 lista 0 · 213/214 06–21 lista 1 · 215/216 06–21 lista 2 · 221/222 06–20 lista 0 · 223/224 06–20 lista 1 · 225/226 06–20 lista 2 · 227/228 06–20 lista 5 · 231/232 06–19 lista 0 · 241/242 07–22 lista 0 · 251/252 07–21 lista 0 · 253/254 07–21 lista 1 · 261 total förbrukning 00–24 jan–dec lista 0 / 262 varav vinter höglast 07–21 mån–fre nov–mar |
| Tidstariff, 2 räkneverk (jan–dec, mån–fre) | 271/272 06–22 lista 0 · 273/274 06–22 lista 1 · 281/282 07–21 lista 0 · 293/294 06–20 lista 1 |
| Dygnstariff, 2 räkneverk (mån–sön, jan–dec) | 301/302 06–22 · 321/322 06–20 · 351/352 07–21 · 371/372 08–22 |
| Bevattningstariff, 2 räkneverk varav 1 fiktivt | 401 höglast 00–24 apr–sep / 402 fiktivt okt–mar · 411 höglast apr–okt / 412 fiktivt (källan anger "Sep–Mar") |
| Säsongstariff, 2 räkneverk (00–24 mån–sön) | 421/422 nov–mar · 431/432 dec–feb · 441/442 16 nov–14 mar |
| Tidstariff, 3 räkneverk (endast högspänning) | 501 vinter höglast 06–22 mån–fre okt–apr lista 0 · 502 vinter låglast · 503 sommar 00–24 maj–sep |
| Tidstariff, 4 räkneverk | 601–604 (vinter HL 06–22 nov–mar lista 0, vinter LL, vår/höst apr+sep–okt, sommar maj–aug) · 605–608 samma med lista 1 · 611–614 samma med lista 2 · 621–624 (vinter HL lista 0, vinter LL, sommar HL 06–22 mån–fre apr–okt, sommar LL) · 625–628 samma med lista 1 |
| (6 räkneverk, se 6.3) | 631 vinter HL lista 0 · 632 vinter LL · **632** vår/höst HL · 633 vår/höst LL · **633** sommar HL · 634 sommar LL – koderna 632 och 633 förekommer två gånger i källan |
| Tidstariff, 6 räkneverk (endast högspänning) | 701–706 (vinter HL/LL, vår/höst HL/LL, sommar HL/LL; lista 0) · 711–716 samma med lista 1 |
| 800-serien (register) | 800 total förbrukning (lista 0) / 801 HL (andelstal) 06–22 mån–fre jan–dec / 802 LL (andelstal) · 810 total / 811 höglast 06–22 mån–fre nov–mar / 812 låglast · 813 total (lista 1) / 814 / 815 · 820 total / 821 vinter höglast / 822 vinter låglast / 823 sommar apr–okt · 890 total / 891 varav förbrukning > effektgräns |
| Kvartsmätt | **901** timmätt (kvartsmätt) förbrukning 00–24 mån–sön jan–dec |

Regler i listan: koderna gäller normaltid året om (räkneverk som går i sommartid anges med samma kod); fiktivt räkneverk rapporteras alltid = 0; nya koder beställs hos Svenska kraftnät (struktur@svk.se). **800-serien** (textruta): första koden avser räkneverket för total förbrukning, följande koder register för delförbrukningar utan eget räkneverk; summan av delförbrukningarna = totalförbrukningen. Kvartsmätta värden som ingår i dygnsavräkningen ska alltid rapporteras som kvartsserier; kvartsmätta värden i schablonlasten får rapporteras antingen som kvartsserier eller månadsvis med 800-koder, där saknade räkneverk får en beräknad fiktiv mätarställning. Jfr UX 1d (800/801/802) och 1h (901).

**Helgtabellen** anger för varje helglista (lista 0–5, som räkneverkskoden hänvisar till) vilka helgdagar som alltid registreras som låglast (L) även om de infaller under höglasttid: 31/12, 1/1, 5/1, 6/1, skärtorsdag, långfredag, annandag påsk, 30/4, 1/5, onsdag före och Kristi himmelsfärdsdag samt fredagen efter, nationaldagen 6/6 (från 2005-01-01; dessförinnan annandag pingst), midsommarafton, Alla helgons-fredag, 24–26/12. Lista 0 = inga helgdagar; lista 5 = alla utom fredagen efter Kristi himmelsfärd. Systemet behöver tabellen bara om det självt ska fördela kvartsvärden på höglast/låglast-register eller rimlighetskontrollera registerenergier; för mottagning räcker kodlistan.

### 5.7 EIFS 2025:1 – paragrafer som rör elleverantör och berättigad part

Definitioner (2 kap. 1 §, s. 2–5). **Finns:** aktiv energi; aktuell tid (CET med sommartid); anläggningsidentitet; avräkningsmetod (dygns-/månadsavräkning; rapporteringsfrekvens dygnsvis resp. månadsvis); dygnsavräkning (per kvart i nätavräkningsområdet); Ediel; elanvändare; elproducent; energiupplösning; frånkopplad mätpunkt; förbrukning; kvartsmätt dygnsavräknad mätpunkt (ingår inte i förbrukningsprofilen, rapporteras dygnsvis); kvartsmätt månadsavräknad uttagspunkt (ingår i förbrukningsprofilen, rapporteras månadsvis); kvartsmätvärde (el under 15 minuter); **leveransperiod** (den tidsperiod som mätvärden ska rapporteras för); månadsavräkning; månadsmätt månadsavräknad uttagspunkt; mätarställning; mätdygn (dygnet i normaltid); mätpunkt (gräns-, inmatnings- och uttagspunkt); **mätvärde** (mätarställning eller registrerat energiflöde per tidsperiod); normaltid; nätavräkningsområde; områdesidentitet; **onboardas**; preliminära andelstal; **preliminära mätvärden** (beräknade, ska ersättas); produktion; rapporteringsfrekvens; **slutgiltiga mätvärden** (insamlade, klassificerade som slutgiltiga, godkända för slutgiltig fakturering); slutliga andelstal. **Definieras inte i EIFS:** berättigad part (följer av EU 2023/1162), uttagspunkt och inmatningspunkt (följer av ellagen/mätförordningen), elleverantör, energitjänsteföretag (ordet förekommer inte i EIFS).

| Kap. § (sida) | Riktar sig till / gynnar | Innehåll och frist |
|---|---|---|
| 1:2 (2) | alla | Mätvärden i normaltid; rapporteringstidpunkter i aktuell tid; vardagsdefinition |
| 1:3 (2) | (passiv) | Arkivering: bokföringslagen resp. minst sex år |
| 1:4 (2) | EL, nätföretag, BA, SvK | Ediel; kvittens inom 30 minuter; bevisregel + tre vardagar (7–11 kap.); lika villkor; godkända format |
| 7:1 (10–11) | EL (mottagare) | Mätarställning vid periodens början och slut med tidpunkter (ej vid ström-/spänningstransformator); slutgiltiga märks beräknat/uppmätt; bibehållen energiupplösning. Råd: elleverantör ska ta emot och behandla kvartsvärden |
| 7:3 (11) | EL, ES | Inmatningspunkt: senast kl. 09.00 dagen efter mätdygnet |
| 7:4 (11–12) | EL, ES | Kvartsmätt dygnsavräknad uttagspunkt: senast kl. 09.00 dagen efter mätdygnet |
| 7:5 (12) | EL (1 st.); mottagare enl. 3, 4, 7 §§ (3 st.) | Preliminära värden med märkning; korrigerade inom en vardag efter att värdet är tillgängligt; slutgiltiga dygnsavräknade kvartsvärden senast tolfte dagen efter mätdygnet (trettionde vid platsbesök för felavhjälpning och huvudsäkring ≤ 63 A); månadsavräknad: senast nästa rapporteringstillfälle |
| 7:7 (13) | EL | Månadsavräknad uttagspunkt: senast femte vardagen i månaden efter leveransperiodens slut; saknat/beräknat/frånkopplad enligt N20 |
| 7:8 (13–14) | ES (på begäran) | Månadsavräknad: senast vid nätföretagets debitering; månadsskiftesställningar; årsförbrukning |
| 7:9 (14) | EL, ES | Fel: orsak, energimängd, period, berörda redovisas inom skälig tid; korrigerade värden inom skälig tid (råd: normalt fjorton kalenderdagar) |
| 7:10 (14) | EL | Uppskattad förbrukning tolv månader: senast tre kalenderdagar före övertagande; senast fyra vardagar efter att (anvisad) leverantör påbörjat leverans |
| 7:12 (15) | ES | Mätvärden och informationsutbyte med berättigade parter via Ediel i godkända format; producentens utsedda företag – rapportering och start/avslut via Ediel |
| 8:1, 8:5, 8:7 (15–16) | EL (förlustleverans) | Samlade kvartsvärden för nätförluster kl. 09.00 dagen efter; korrigerade senast tolfte dagen |
| 9:1–4 (17) | EL | Preliminära andelstal senast den 24:e i månaden före leveransmånaden |
| 9:5–7 (17–18) | EL | Slutliga andelstal senast sista dagen i andra månaden efter; korrigerade omedelbart |
| 10:1 (18) | **EL (skyldighet)** | Anmälan påbörjande/övertagande: tio uppgifter; via Ediel; inte vid tvist; omedelbart efter konsuments skriftliga accept |
| 10:2 (19) | EL | Anmälan mottagen produktion, före start |
| 10:3 (19) | EL | Återtagande omedelbart; så långt möjligt fyra kalenderdagar före start resp. samma dag |
| 10:4 (19) | EL | Byte av balansansvarig: sex uppgifter |
| 10:5 (20) | EL | Avtal som kräver kvartsmätning ingås/avslutas: sex uppgifter |
| 10:6 (20) | EL | Ändrade förutsättningar inmatningspunkt: omgående |
| 11:1–4 (20–21) | EL (utsätts för kontroll) | Nätföretagets kontroller (N5, N6) |
| 11:5 (21) | EL (rätt till besked) | Tre utfall: fullständig; fullständig men bevakas; felaktig med angivna fel |
| 11:6 (21–22) | EL | Bekräftelse senast tredje dagen efter fullständig anmälan; ändrad tidpunkt omedelbart |
| 11:7 (22) | EL | Samma för produktion |
| 11:8 (22) | EL | Bekräftat återtagande: senast dagen före leveransstart (övertagande); inom tre kalenderdagar (påbörjande) |
| 11:9 (22–23) | EL (befintlig) | Besked om upphörande inom tre kalenderdagar: orsak och sluttidpunkt |
| 11:10 (23) | EL (befintlig) | Leveransen behålls: senast dagen före |
| 11:11 (23) | EL | Ändrad tidslängd: omedelbart, senast 40 kalenderdagar |
| 11:12 (23) | EL (anvisad) | Inom tre kalenderdagar efter kännedom |
| 11:13 (24) | EL (mottagningsplikt) | Inom tre kalenderdagar efter första inmatning; även vid Z03 för uttagspunkt med inmatningspunkt |
| 11:18 (26) | EL | Anvisad leverantör automatiskt om anmälan inte framme senast samma dag |
| 12:5 (28) | elanvändare | Tre års mätvärden, maskinläsbart, inom en vardag |
| 12:6 (29) | ES | Identifiering via Ediel-systemets kontaktvägar; godkänd Ediel-aktör |
| 12:7 (29) | ES | Nätföretagets publicerade information: gränssnitt, tidsfrist, onboarding, avgifter, format |
| 12:8 (30) | **ES (skyldighet och rätt)** | Begäran via Ediel med nio uppgifter; rapportering inom en kalendervecka från godkännande eller från startdatum; vid byte av avräkningsmetod omedelbart, senast 40 kalenderdagar |
| 12:9 (30–31) | ES | Giltigt tillstånd: godkänt av elektroniskt identifierad behörig elanvändare; giltigt elnätsavtal för perioden; kontroll vid varje rapportering; minst tre års historik eller från avtalsstart |
| 12:10 (31) | ES | Avslut av elanvändare eller berättigad part → rapportering upphör vid nästkommande dygnsskifte; avslutas när elnätsavtalet avslutats; ogiltigt om inget godkännande inom tre veckor |
| 12:11 (31) | elanvändare | Register över vem som fått tillgång |
| Övergång (32) | alla | I kraft 2025-06-01; EIFS 2023:1 upphävd men gäller för mätvärden som avser tid före 2025-06-01 |

## 6. MOTSÄGELSER

1. **EIFS 10 kap. 3 § (s. 19):** första stycket anger fyra kalenderdagar för återtagande av både "påbörjande eller övertagande"; andra stycket anger "samma dag som leveransstart" för påbörjande.
2. **EIFS 8 kap. 3–4 §§ mot TSP/FOT:** föreskriften kräver rapportering av samlade kvartsvärden per elleverantör bara till Svenska kraftnät/eSett (till elleverantören endast nätförluster, 8:5). TSP har ändå L633Q–L654Q som E31 med både TILL_SVK och FRAN_SVK = N ("Anges i PRODAT"), och FOT (2013) anger "Lev" som mottagare av L633/L639. Oklart om dessa E31 fortfarande sänds till elleverantör.
3. **RVK:** koderna 632 och 633 står på två rader vardera (rad 111–115), med olika betydelse; sex räkneverk har bara fyra unika koder (631–634). Sannolikt skrivfel för 631–636.
4. **RVK:** kod 411 = apr–okt men det fiktiva räkneverket 412 = "Sep–Mar" (överlapp sep–okt).
5. **UX internt:** 1m andra meddelandet – startställningens tid `202511101430` (10 nov) fast bytet var 14 nov; 1n – texten säger bytet 14.35 men kommentaren 14:30; 2b – `SEQ++26` kommenterad som observation 98; 2h – `DTM+597:202512010000` kommenterad som 2025-11-01; Bil. 4 ex. 1 – `UNB+UNO3:3` (ska vara UNOC), `DTM+324…:710` (ska vara 719), parter 11111→22222 fast originalet gick 33333→44444; APERAK ex. 3 andra meddelandet har UNB-ref 1415 men `UNZ+1+1414`.
6. **UA internt:** E31-4 – UNB-mottagare 44444 och transaktionens leverantör 44444, men `NAD+MR+33388`; E31-1 och S01-3 – UNB-tid och DTM+137 skiljer en timme åt fel håll för årstiden; S01-1 `SEQ++24` för observation 96; S03-3 `DTM+368:20250231502` (en siffra saknas); ERR-exemplet har PT `U65` i PIA men anger produkten L917 (PT U85); felkommentarer hänvisar till `MD832134` medan RFF bär `MD200205832134`.
7. **UX mot UA:** utbyte mellan nätområden redovisas i UX 2b som två transaktioner med positiva värden per riktning, i UA E31-5 som en summerad serie med tecken per riktning (källan påpekar själv skillnaden).
8. **UA rubrik mot innehåll:** meddelandetypen S05 listas under Bilaga 5 men saknar exempel; TSP saknar S05-produkt.
9. **EIFS 12 kap. 8 § mot utkastets kodlista:** sju syften i föreskriften mot sex koder (B71–B76) i utkastet (källa P, ej mitt dokument) – ska stämmas av.
10. **TSP mot UA:** S402, S419–S424, S431, S432 står kvar som aktuella i listan 2026-09-28 fast UA anger att FCR-exemplen blev inaktuella efter 2026-04-14 (flytt till XML).
