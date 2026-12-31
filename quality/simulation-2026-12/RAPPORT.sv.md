# Simulering 2026-12: samlad rapport

Allt är påhittade uppgifter i en avskild lokal miljö. Ingen produktkod, migrering, prov eller CI-fil är ändrad. Inget riktigt meddelande är sänt.

- **Provad version:** steg 1 på main `206e96ea`, steg 2 och framåt på main `f2a8b02f` (med #1649).
- **Källor för rätt svar:** `FACIT-steg1.sv.md`, `FACIT-steg2.sv.md`, `FACIT-steg3-5.sv.md`. Facit skrevs före körningen.
- **Bevis:** en fil per fall i `bevis/`. Proven finns i `sim/`. Uppsättning och steg 1 i detalj: `RAPPORT-steg0-1.sv.md`.
- **Lokala tider är inte produktionstider.**
- Rapporten skapas av `fynd.py`. "Rör öppen PR" gäller filerna i #1647, #1648 och #1649.

## Läget

| Steg | Läge |
|---|---|
| 0 Uppsättning | klart |
| 1 Tjugo fall | klart: 12 godkända, 8 fel |
| 2 Ediel, alla fall | klart så långt det går lokalt. Fall som inte är provade står nedan |
| 3 Avtal, mätvärden, faktura | klart så långt det går lokalt |
| 4 Inloggning, API, sidor | klart så långt det går lokalt |
| 5 Femtio kunder | klart. Två körningar från tom databas, 9 minuter var |
| 6 Effektivitet | klart. Inget är ändrat eller borttaget |

## Godkända fall
**Steg 2:** AT-02 (styrtecken, fel antal, saknat slut), AT-03, AT-05 och AT-06 (gemensam brevlåda), AT-15, AT-16, AT-20, AT-22, AT-27, AT-29, AT-30b, AT-36, AT-37, AT-38/N18, AT-39, AT-42, AT-43, AT-46, AT-54, AT-55 (Z04D utan 319), AT-56, AT-58, AT-60, AT-63, AT-67, AT-68, AT-69, EDIEL02.01, EDIEL02.02 (gemensam brevlåda), EDIEL02.05, EDIEL03.01, 03.02, 03.03, 03.05, N05, N23, N24.

**Steg 3:** BILLNEG01.01, 01.02, 01.04, TERM01 (utom SIM-20), TERM02 (utom SIM-21), TERM02.02 (minuspris), TERM02.03 (0 kWh ger bara fast avgift), TERM02.08, TERM03.02 (avslut mitt i månaden), TERM03.05 (leverantörsbyte utan dubbel faktura), preliminärt dygn stoppar fakturan, MAIN04.03, 04.04, 04.05 (pris per timme, summa, moms, behörighet, ingen dubblett), MAIN05.02–05.06 (en fil, samma innehåll vid ny hämtning, annat bolag nekas), DELIVERY01.05, CUSTODY01.03, PROV.A26, fakturafilen och dess nummer. En kredit kan inte överstiga fakturan.

**Steg 4:** AUTH01.01, 01.03, 01.05, 01.06, API01.03, 01.04, 01.05, EVENT01.01, 01.03, 01.04, 01.05, N21. Jobbadresser kräver nyckel. Ingen tabell visar ett annat bolags rader för en handläggare. Mina sidor räknar månadsförbrukning rätt vid överlapp och sommartid.

## Prövat med repots egna prov, inte som eget helt flöde
| Fall | Underlag |
|---|---|
| AT-44 äldre certifikat, AT-72 klartext med larm | r4456-certificate-in-service, ediel-recipient-readiness |
| AT-61 Z03LK | r4456-z09d-plan |
| AT-64 Z13 utan nätavtal | ediel-grid-owner-utilts-agreement |
| AT-65 tidsgräns 21 dagar | ediel-r443-smode-repeat, -responses, -retroactive |
| AT-72 klartext utan certifikat | ediel-prodat-plaintext-no-certificate-native |
| EDIEL01.05, 02.03 rättelse, samma innehåll, avbrott | ediel-utilts-consumption-native: 158 av 159 prov. Det sista kräver en miljövariabel som jag inte satte |
| AT-71 AI-lista | ediel-ai-list-format, ediel-ai-bi-inbound-registration, r4456-bi-list |
| N14, N15 osäker bilaga och text som försöker styra AI | manual-mail-ai-reader, manual-mail-ai-resume, manual-mail-document-routing |

De 18 enhetsprovsfilerna gav 475 godkända prov och inget fel.

## Inte provat, med skäl
| Fall | Skäl |
|---|---|
| **Riktig certifikatkontroll när Z03 skickas** (tillagt 2026-12-31) | Aldrig provad. Alla Z03 i simuleringen skickades i testmiljö till en lokal brevlåda, innan aktörsregistret var inläst. Certifikatet lades direkt i databasen, och inget utfärdarbeslut fanns. Att "Z03 skickades" visar alltså inte att sändningen fungerar i drift. Hela kedjan provas i ett eget fall i följdvågen |
| N04, N06 (E73) | Mitt upplägg saknar mätarens strukturperiod. Utan avtal nekas E73 rätt |
| AT-26 | Provdatan slutar 2026-12-31 och perioden måste ha passerat. Kan köras tidigast 2027-01-01 |
| AT-70 | Gäller efter 2027-04-14. Klockan i databasen har inte ändrats |
| N03 med mandat | Kräver ett registrerat ombudsmandat. Utan mandat täcks av AT-12 |
| UI01.01, UI01.04, AUTH01.04 | Bara delvis provade. Kundkortet visar rätt anläggning. Fakturan syns inte på Mina sidor innan den är utfärdad, vilket är rätt |
| N16 solel hela vägen till faktura | Räknereglerna är provade (TERM02, SIM-21). Ingen hel kedja med produktion är körd |
| N13 automatisk signering | Signeringen byggs om i #1647, som inte är på main |
| API01.01, 01.02 | Kräver adressuppslag hos en extern tjänst |
| MAIN06.01–03 | Fakturapartnerns filformat är inte känt |

## Sidtider lokalt
En sida i taget, en användare, produktionsbygge på denna dator. Alla tal finns i `steg6/sidtider.txt`.

| Sida | 50 kunder | 5 000 kunder |
|---|---|---|
| Översikt | 195 ms | 238 ms |
| Kundlista | 155 ms | 213 ms |
| Kundsökning | 137 ms | 452 ms |
| Kundkort | 185 ms | 190 ms |
| Arbetskö | 243 ms | 261 ms |
| Mätvärden | 118 ms | 128 ms |
| Fakturor | 139 ms | 140 ms |
| Superadmin: alla bolag (138 bolag) | 1,7 s | 1,9 s |
| Superadmin: bolagsstatistik (138 bolag) | 12,3 s | 12,6 s |

**Slutsats:** handläggarens sidor klarar 5 000 kunder. Superadmins sidor växer med antalet bolag (SIM-72). Sparande av mätvärden är det långsammaste i Ediel-flödet (SIM-65). Alla sidor svarade utan serverfel.

## Femtio kunder, två körningar
Tre påhittade bolag med 20, 15 och 15 kunder. Varje kund: avtal, Z03, Z04, sedan 24 timvärden (E66). Tre fel var inlagda: dubbel Z04, okänd anläggning och värde med fyra decimaler. Planen sa två bolag, men uppsättningen gav tre.

| Kontroll | Rätt | Körning 1 | Körning 2 |
|---|---|---|---|
| Z03 sända | 50 | 50 (se not) | 50 |
| Bekräftade leveranser | 49 | 48 | 48 |
| Sparade timvärden | 1 152 | 1 200 | 1 200 |
| Data i fel bolag | 0 | 0 | 0 |
| Utgående brev som inte kom iväg | 0 | 0 | 0 |
| Tid för alla 50 | | 8 min 44 s | 9 min 17 s |

- Resultatet blev lika i båda körningarna.
- **En leverans saknas** i körning 2 på grund av SIM-32. I körning 1 är antalet detsamma, men orsaken är inte kontrollerad.
- **För många timvärden:** värden sparas också för kunder utan bekräftad leverans (SIM-03) och för värdet med fyra decimaler (SIM-31).
- **Not:** i körning 1 låg tre äldre brev kvar i den lokala brevlådan, så mitt prov räknade 53. Körning 2 började med tom brevlåda.

## Version
Allt är kört på main f2a8b02f. Under körningen kom #1648 (tom underadress) in på main. Den är inte provad här och ändrar ingen fil i fynden nedan.

## Alla fynd, viktigast först

| Id | Allvar | Typ | Fynd | Säkerhet | Arbete | Rör öppen PR |
|---|---|---|---|---|---|---|
| SIM-01 | kritisk | fel | E66 från fel nätägare tas emot och sparas | bekräftat | litet | nej |
| SIM-02 | kritisk | fel | Z04 från ett okänt ombud utan mandat startar en leverans | bekräftat | medel | nej |
| SIM-25 | kritisk | fel | Kunden ångrar sig på Mina sidor och får kvitto, men bytet sänds ändå | bekräftat | medel | ja |
| SIM-03 | hög | fel | E66 utanför leveranstiden sparas | bekräftat | medel | nej |
| SIM-04 | hög | fel | E66 med EN serie och ett fel får bara CONTRL, och arbetet fastnar för alltid | bekräftat | medel | nej |
| SIM-05 | hög | fel | Nätägarens stopp av ett tillstånd (Z15) genomförs inte när Z15 har egen ärendereferens | bekräftat | litet | nej |
| SIM-06 | hög | fel | Knappen "sänd" saknar gränserna för startdag | bekräftat | litet | ja |
| SIM-07 | hög | fel | Rättat mätvärde efter fakturautkast stoppar utkastet men ingen får veta det | bekräftat | litet | nej |
| SIM-08 | hög | fel | Bolagets egen brevlåda: filer med flera meddelanden får inget eller bara halva svaret, och fel i kuvertet får inget CONTRL 4 | bekräftat | medel | nej |
| SIM-09 | hög | fel | Z04 som saknar fält 214, 218 eller 259 får inget APERAK | bekräftat | litet | nej |
| SIM-10 | hög | fel | PRODAT med trasigt segment eller utan BGM får inget svar alls | bekräftat | medel | nej |
| SIM-11 | hög | fel | E66 som ska avvisas godkänns: två dygn i en serie, tidszon +0200, fel ansvarig (DGI i en DDQ-fil) | bekräftat | litet | nej |
| SIM-12 | hög | risk | Åtta vanliga svarsfall kräver att en människa hinner svara inom 30 minuter | bekräftat | stort | nej |
| SIM-13 | hög | risk | Ny inläsning av aktörsregistret gör nätägarens godkända registerkälla ogiltig. Då stannar alla återtag (Z04C, Z05C) | bekräftat | medel | nej |
| SIM-22 | hög | fel | Arbetskön blir ofullständig när bolaget har cirka 200 kunder eller fler | bekräftat | litet | nej |
| SIM-27 | hög | fel | Fakturans period visas en dag för långt för kunden och i fakturafilen | bekräftat | litet | nej |
| SIM-28 | hög | risk | Mottagning av PRODAT och sparande av mätvärden låser hela tabeller och kan låsa varandra | bekräftat | litet för steg 1, stort för steg 2 | nej |
| SIM-32 | hög | fel | Samma fil två gånger inom samma sekund: båda stoppas och ingen får svar | bekräftat | litet | nej |
| SIM-60 | hög | fel | Handläggarens sidor visar klockslag i UTC, inte svensk tid | bekräftat | litet | delvis #1647 |
| SIM-61 | hög | långsamt | Samma enhetsprov körs två till tre gånger för varje PR | bekräftat | medel | nej |
| SIM-62 | hög | långsamt | Databasproven är ojämnt delade | bekräftat | litet | nej |
| SIM-65 | hög | långsamt | Ett dygn E66 tar för lång tid att spara | bekräftat | stort | nej |
| SIM-72 | hög | långsamt | Superadmins sidor gör hundratals till över tusen frågor per sidvisning | bekräftat | medel | nej |
| SIM-14 | medel | fel | Fel mottagare får inget negativt APERAK i testmiljön | bekräftat | litet | nej |
| SIM-15 | medel | fel | Z18V går inte att sända i testmiljön | bekräftat | litet | ja |
| SIM-16 | medel | fel | Orsaken i ett negativt APERAK visas inte för handläggaren | bekräftat | litet | ja |
| SIM-17 | medel | fel | Motpart med underadress som inte är registrerad får inget svar | bekräftat | litet | nära #1648 |
| SIM-21 | medel | fel | Solel med 0 öre i ersättning ger fel i stället för 0 kr | bekräftat | litet | kontrollera mot #1647 |
| SIM-23 | medel | fel | Superadmins användarlista går inte att öppna när det finns cirka 200 användare | bekräftat | litet | nej |
| SIM-26 | medel | krångligt | Ett nekat Z03 rättas genom att handläggaren skriver om EDIFACT-texten för hand | bekräftat | medel | nej |
| SIM-29 | medel | fel | Nekat Z03 går inte att rätta om nätägaren skriver "Kund-id" med stort K i sin kvittens | bekräftat | litet | nej |
| SIM-30 | medel | krångligt | Fel orsak visas när kundens e-post och adress saknas på fakturan | bekräftat | litet | nej |
| SIM-33 | medel | fel | Varje mätvärdesfil blir kvar som "manuell granskning" fast den är klar | bekräftat | medel | nej |
| SIM-63 | medel | långsamt | Databasen byggs från noll minst 20 gånger per PR | bekräftat | medel | nej |
| SIM-64 | medel | långsamt | Jobbet clean-migration-replay kör allt i rad i 54 minuter och skriver inget i loggen under tiden | bekräftat | medel | nej |
| SIM-66 | medel | risk | 704 främmande nycklar saknar ett index som hjälper | bekräftat | medel | nej |
| SIM-31 | medel | risk | Timvärde med fyra decimaler godtas och sparas | misstänkt | litet | nej |
| SIM-68 | medel | onödigt | 83 produktfiler används bara av prov och skript | säkert i koden, inte kört | medel | nej |
| SIM-73 | medel | krångligt | Handläggaren måste skriva in interna id för hand | säkert i koden, inte kört | medel | nej |
| SIM-75 | medel | krångligt | Superadmins meny har omkring 90 länkar och flera sidor för samma sak | säkert i koden, inte kört | medel | nej |
| SIM-18 | låg | fel | Period i framtiden får E50 i stället för APERAK 42/245 | bekräftat | litet | nej |
| SIM-19 | låg | risk | Mellanslag sist i ett fält godtas och loggas bara | bekräftat | litet | nej |
| SIM-20 | låg | fel | Kvartalsbrevet för anvisade avtal räknas tre dagar för tidigt | bekräftat | litet | nej |
| SIM-24 | låg | risk | API-svaret "behandlas redan" säger att anropet inte får göras om | bekräftat | litet | nej |
| SIM-67 | låg | onödigt | 24 filer används inte någonstans | bekräftat | litet | nej |
| SIM-71 | låg | onödigt | 91 index täcks redan av ett annat index | bekräftat | litet | nej |
| SIM-74 | låg | krångligt | Engelska och tekniska ord i text som handläggare och superadmin ser | bekräftat | liten | nej |
| SIM-76 | låg | långsamt | Nattjobben går igenom alla bolag med flera frågor per bolag | bekräftat | medel | nej |
| SIM-69 | låg | onödigt | 50 tabeller, 211 databasfunktioner och 24 utlösarfunktioner nämns inte i appen eller i någon annan databasfunktion | säkert i koden, inte kört | medel | nej |
| SIM-70 | låg | dubblett | Samma hjälpfunktion finns i många olika versioner | säkert i koden, inte kört | medel | nej |

## Fynden i detalj

### SIM-01 E66 från fel nätägare tas emot och sparas
- **Allvar och typ:** kritisk, fel, bekräftat
- **Plats:** lib/ediel/utilts/consumptionPreparation.ts:169; databasens gridex_e66_intake.unstorable_code_v1
- **Så syns det:** N10: E66 för egen anläggning sänds av en annan registrerad nätägare. Svar: positivt APERAK, 96 värden sparas.
- **Rätt:** Avvisas med fel avsändare (KS ID-03, N10). Bara anläggningens nätägare får lämna värden.
- **Minsta rättning:** Jämför avsändarens id med anläggningens nätägare innan värden sparas. Arbete: litet.
- **Öppen PR:** nej

### SIM-02 Z04 från ett okänt ombud utan mandat startar en leverans
- **Allvar och typ:** kritisk, fel, bekräftat
- **Plats:** lib/ediel/flows/inboundProcessing.ts; gridex_received_sources.normal_switch_scope_effect_v1
- **Så syns det:** AT-12: UNB-avsändare 88001 (okänd), NAD bär nätägaren. Bytet blir accepted och perioden confirmed_by_grid_owner. Inget svar sänds.
- **Rätt:** Negativt APERAK och ingen effekt när relationen mellan ombud och aktör saknas (KS ID-03, AT-12).
- **Minsta rättning:** Kräv registrerat mandat mellan UNB-id och NAD-id före effekten. Arbete: medel.
- **Öppen PR:** nej

### SIM-25 Kunden ångrar sig på Mina sidor och får kvitto, men bytet sänds ändå
- **Allvar och typ:** kritisk, fel, bekräftat
- **Plats:** lib/customer-legal/portalWithdrawal.ts:42 (sparar bara posten); lib/operations/switchLifecycleBlocks.ts (läser inte den posten)
- **Så syns det:** N12: ånger registreras före sändning. Därefter går Z03 att förbereda och sänds. Avtalet står kvar som signed. Ingen uppgift skapas.
- **Rätt:** Inget byte för det ångrade avtalet. Handläggaren ser ärendet (KS EL-06, N12, distansavtalslagen).
- **Minsta rättning:** Skapa spärr och uppgift i samma steg som kvittot. Arbete: medel.
- **Öppen PR:** ja, #1647 innehåller spärren (20270120679203_portal_withdrawal_hold.sql). Prova om när den är på main.

### SIM-03 E66 utanför leveranstiden sparas
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/ediel/utilts/consumptionPreparation.ts
- **Så syns det:** N01, N11b: E66 före start, efter slut eller delvis utanför. Svar: positivt APERAK, värden sparas.
- **Rätt:** UTILTS-ERR E50, inget sparas (KS UTL-08, bilaga U).
- **Minsta rättning:** Pröva hela seriens period mot leveransperioden före lagring. Arbete: medel.
- **Öppen PR:** nej

### SIM-04 E66 med EN serie och ett fel får bara CONTRL, och arbetet fastnar för alltid
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/ediel/flows/utiltsDataRequest.part-2.ts:723-731 (e66_durable_qualification_scope_unsupported)
- **Så syns det:** AT-23, 24, 34, 66: 95 kvartar, 4 decimaler, slut före start, saknad tidszon, ogiltigt steg, ett saknat värde (QTY+46 NULL). Jobbet får ready_at=infinity. Samma fel i en fil med två serier får rätt svar.
- **Rätt:** UTILTS-ERR E87/E51/E50 eller negativt APERAK 42/313 inom 30 minuter (KS UTL-04–UTL-10).
- **Minsta rättning:** Låt den varaktiga vägen lämna över enstaka serier med fel till samma svarssteg som filer med flera serier. Arbete: medel.
- **Öppen PR:** nej

### SIM-05 Nätägarens stopp av ett tillstånd (Z15) genomförs inte när Z15 har egen ärendereferens
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** ediel_apply_permission_source_v1 (rad 62–67: söker bara på metering_permissions.rff_li_reference)
- **Så syns det:** AT-30, AT-31: Z14V godkänns, sedan Z15 B79 med rätt tillstånds-id i RFF+Z09. Svar: bara CONTRL. Tillståndet står kvar som active. Orsak i händelsen: permission_independent_source_unavailable.
- **Rätt:** Positivt APERAK och tillståndet avslutas. Z15 bär samma ärendereferens som ett EVENTUELLT Z18; tillståndets id är nyckeln (KS ES-24, ES-13).
- **Minsta rättning:** Sök på tillståndets id (RFF+Z09), och på ärendereferensen när Z18 finns. Arbete: litet.
- **Öppen PR:** nej

### SIM-06 Knappen "sänd" saknar gränserna för startdag
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** app/admin/cis/actions.ts:789; app/admin/ediel/actions.part-4.ts:539; lib/ediel/flows/prodatSwitch.ts (prepareAndQueueEdielZ03)
- **Så syns det:** AT-13, AT-62: Z03 med start om 440 dagar och med start i förrgår sänds båda.
- **Rätt:** Stopp före sändning: tidigast 14 dagar fram, längst 14 månader (KS EL-03).
- **Minsta rättning:** Lägg kontrollen i prepareAndQueueEdielZ03 så att alla vägar får den. Arbete: litet.
- **Öppen PR:** ja, #1647 (actions-filerna)

### SIM-07 Rättat mätvärde efter fakturautkast stoppar utkastet men ingen får veta det
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/billing/underlayPeriodOverlap.ts:42 (open_correction_task_v1 anropas aldrig)
- **Så syns det:** AT-35: rättat E66 efter utkast. billing_source_correction_required, men ingen uppgift skapas.
- **Rätt:** Ett ärende om ändrat underlag ska synas (KS MV-06).
- **Minsta rättning:** Anropa den färdiga funktionen när spärren sätts. Arbete: litet.
- **Öppen PR:** nej

### SIM-08 Bolagets egen brevlåda: filer med flera meddelanden får inget eller bara halva svaret, och fel i kuvertet får inget CONTRL 4
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/inbound-mail/edielInboundProcessor.ts:780
- **Så syns det:** AT-04, AT-05, AT-06, EDIEL02.02 mot bolagets egen brevlåda. Samma filer mot den gemensamma brevlådan får rätt svar (AT-05b, AT-06b, AT-17b).
- **Rätt:** Samma svar oavsett brevlåda (KS ACK-01–04).
- **Minsta rättning:** Använd den gemensamma brevlådans steg även för bolagsägda brevlådor. Arbete: medel.
- **Öppen PR:** nej

### SIM-09 Z04 som saknar fält 214, 218 eller 259 får inget APERAK
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/ediel/rulebook/prodatRegisterPolicy.ts:142
- **Så syns det:** AT-01b: vart och ett av fälten tas bort. Svar: bara CONTRL.
- **Rätt:** Negativt APERAK 42 med fältets nummer (P 26.A bilaga 4).
- **Minsta rättning:** Ge policyn ett avvisande utfall i stället för "okänt". Arbete: litet.
- **Öppen PR:** nej

### SIM-10 PRODAT med trasigt segment eller utan BGM får inget svar alls
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/inbound-mail/edielEmailParser.ts:66 (PRODAT_UNKNOWN, ediel_message_birth_check_refused)
- **Så syns det:** AT-02: BGM borttaget och felstavat segmentnamn. Inget svar sänds.
- **Rätt:** CONTRL 4 (KS ACK-02).
- **Minsta rättning:** Skicka filen till CONTRL-steget innan meddelandekoden krävs. Arbete: medel.
- **Öppen PR:** nej

### SIM-11 E66 som ska avvisas godkänns: två dygn i en serie, tidszon +0200, fel ansvarig (DGI i en DDQ-fil)
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/ediel/utilts/consumptionPreparation.ts
- **Så syns det:** AT-11, AT-24: positivt APERAK och 192 respektive 96 sparade värden.
- **Rätt:** E50 för två dygn, 313 för tidszon, 42 med fält 311/509 för fel roll (KS UTL, AT-11).
- **Minsta rättning:** Lägg de tre kontrollerna före lagring. Arbete: litet.
- **Öppen PR:** nej

### SIM-12 Åtta vanliga svarsfall kräver att en människa hinner svara inom 30 minuter
- **Allvar och typ:** hög, risk, bekräftat
- **Plats:** lib/ediel/ack/heldProdatReply.ts; lib/ediel/flows/inboundProcessing.ts
- **Så syns det:** AT-08 Z04 för okänd anläggning, AT-17 upprepat BGM-id, AT-52 Z06 okänd anläggning, AT-53 Z14 okänd referens, AT-55 Z10 samma mätare, Z10 ny mätare, AT-59 nytt Z04 efter återtag. Alla får CONTRL och en uppgift "Svara på PRODAT …" med 30 minuters frist.
- **Rätt:** Automatiskt svar: 40/103, 40/105 eller 42/209, 42/224 respektive 100 (KS ACK-05, ID-05). Nätter och helger finns ingen handläggare.
- **Minsta rättning:** Koppla de säkra fallen till automatiskt svar, ett i taget. Arbete: stort.
- **Öppen PR:** nej

### SIM-13 Ny inläsning av aktörsregistret gör nätägarens godkända registerkälla ogiltig. Då stannar alla återtag (Z04C, Z05C)
- **Allvar och typ:** hög, risk, bekräftat
- **Plats:** gridex_network_registry_sources.current_v1 och claims_v1 (roleHash, identifierHash)
- **Så syns det:** AT-60: utan ny inläsning fungerar Z05 → Z05C → nytt Z05 helt. Efter systemets egen registerinläsning ändras kontrollsummorna och Z05C får bara CONTRL (z05c_current_sender_network_registry_required). Leveransen slutar fast avslutet är återtaget.
- **Rätt:** Återtaget ska gälla (KS EL-06, AT-60). Oförändrad behörig nätägare ska inte bli ogiltig.
- **Minsta rättning:** Jämför bara den roll och det id som källan gäller, eller förnya källan vid inläsning. Visa ett larm när källan blir ogiltig. Arbete: medel.
- **Öppen PR:** nej

### SIM-22 Arbetskön blir ofullständig när bolaget har cirka 200 kunder eller fler
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** app/admin/work-queue/page.tsx:322-326 (.in('customer_id', alla kunder))
- **Så syns det:** ARBETSKO: 100 och 160 kunder fungerar. Med 200 och 300 visas "Arbetskön är ofullständig". Alla kunders id läggs i webbadressen. Den blir längre än 8 kB och databasens API svarar 414. Gäller blockeringar, uppgifter, leverantörsbyten och nätägarfrågor. Gränsen i produktion är inte provad, men upp till 500 id (superadmin 1 000) ger 19–39 kB.
- **Rätt:** Handläggaren ska se alla ärenden oavsett antal kunder.
- **Minsta rättning:** Fråga på bolagets id och låt databasen koppla kunden, i stället för att skicka alla id. Arbete: litet.
- **Öppen PR:** nej

### SIM-27 Fakturans period visas en dag för långt för kunden och i fakturafilen
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/customer-portal/format.ts:60-63; lib/billing/invoiceFileExport.ts:290,407,1095; lib/billing/settledInvoiceDocument.ts:17
- **Så syns det:** Databasens slutdatum är dagen efter sista dagen. November sparas som 2026-11-01 till 2026-12-01 (TERM02.03), avslut 15 november som 2026-11-16 (TERM03.02). Visning och fil skriver ut datumet utan att dra av en dag. Den riktiga filen hämtad i webbappen har <Period>2026-11-28-2026-12-01</Period> för leverans 28 till 30 november (MAIN05-FIL). Repots egna filprov räknar med 2026-09-30 som slut, alltså en annan regel än databasens.
- **Rätt:** November visas som 1 till 30 november på Mina sidor, i dokumentet och i filen.
- **Minsta rättning:** Dra av en dag på ett gemensamt ställe där perioden visas eller exporteras. Låt filproven använda databasens regel. Arbete: litet.
- **Öppen PR:** nej

### SIM-28 Mottagning av PRODAT och sparande av mätvärden låser hela tabeller och kan låsa varandra
- **Allvar och typ:** hög, risk, bekräftat
- **Plats:** databasen: gridex_received_sources.append_prodat_validation_v6 mot gridex_utilts_binding.lock_storage_graph_v1 (gridex_consume_utilts_metering_v1, gridex_persist_utilts_consumption_v1). Tabellåsen: gridex_ediel_ack_replay.lock_current_graph_v2
- **Så syns det:** Två provkörningar samtidigt gav 15 "deadlock detected" i databasens logg på 12 minuter. PRODAT-steget har redan skrivit i validation_assessments när det ber om tabellåsen. UTILTS-steget håller låsen och väntar på samma tabell. Låsen gäller dessutom hela plattformen: under tiden kan ingen i något bolag ändra bolag, användare, roller eller tillstånd. 67 databasfunktioner tar sådana lås (steg6/funktioner-med-tabellas.txt). Meddelandena blev klara vid nytt försök, inget värde försvann i proven.
- **Rätt:** Ett bolags meddelanden ska inte stoppa ett annat bolag. Stegen ska kunna köras samtidigt.
- **Minsta rättning:** 1. Ta tabellåsen först i append_prodat_validation_v6, i samma ordning som UTILTS. 2. Byt sedan tabellås mot lås per bolag eller meddelande. Arbete: litet för steg 1, stort för steg 2.
- **Öppen PR:** nej

### SIM-32 Samma fil två gånger inom samma sekund: båda stoppas och ingen får svar
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** lib/inbound-mail/interchangeReferenceReuse.ts (findInterchangeReferenceReuse, villkoret t1 === t2 kastar interchange_reception_unproven)
- **Så syns det:** EDIEL02.01c, återskapat två gånger: samma Z04 i två mejl med samma mottagningssekund. Båda jobben blir manual_review. Ingen CONTRL, ingen leverans, inget olöst ärende och ingen uppgift. Mejlet står kvar som "received". Med olika sekund fungerar det (EDIEL02.01b). I körning 2 med 50 kunder tappade en kund sin leverans så här.
- **Rätt:** En av filerna behandlas och den andra får negativ CONTRL (T 24.A r7 s. 13 och 24, citerad i filen). CONTRL inom 30 minuter.
- **Minsta rättning:** När innehållet är lika: välj den rad som sparades först (created_at, sedan id). När innehållet skiljer sig: behåll stoppet men skapa ett synligt ärende. Arbete: litet.
- **Öppen PR:** nej

### SIM-60 Handläggarens sidor visar klockslag i UTC, inte svensk tid
- **Allvar och typ:** hög, fel, bekräftat
- **Plats:** 45 ställen, se steg6/tidszon.txt. Till exempel components/admin/customers/contracts/helpers.ts:15,24; app/admin/operations/switches/[id]/page.tsx:135; app/admin/work-queue/page.tsx:109; lib/customer-portal/labels.ts:172
- **Så syns det:** Bekräftat i arbetskön: en uppgift skapad 2 juli 00.30 svensk tid visas som "1 juli 2026 22:30". Sökt i koden: datum skrivs på servern utan tidszon. Servern går i UTC. Ett avtal som slutar 1 december 00.00 visas som 30 november. Klockslag visas 1 timme fel på vintern och 2 på sommaren.
- **Rätt:** Svensk tid överallt, särskilt vid 30-minutersfrister.
- **Minsta rättning:** En gemensam funktion med timeZone Europe/Stockholm, och byt på de 45 ställena. Arbete: litet.
- **Öppen PR:** delvis #1647, kontrollera per fil

### SIM-61 Samma enhetsprov körs två till tre gånger för varje PR
- **Allvar och typ:** hög, långsamt, bekräftat
- **Plats:** .github/workflows/ops-hardening.yml (ordinary-unit-part) och full-e2e.yml (coverage-part), dessutom ediel-masterplan-v2.yml
- **Så syns det:** Mätt i lyckade körningar 2026-12-30: 139 + 148 + 10 maskinminuter. Långsammaste del 41 respektive 36 minuter.
- **Rätt:** Samma prov behöver bara köras en gång.
- **Minsta rättning:** Låt körningen med täckningsmätning också vara den som godkänner enhetsproven. Spar cirka 140 maskinminuter per PR. Inget prov tas bort. Arbete: medel.
- **Öppen PR:** nej

### SIM-62 Databasproven är ojämnt delade
- **Allvar och typ:** hög, långsamt, bekräftat
- **Plats:** .github/workflows/native-proofs.yml (åtta delar)
- **Så syns det:** Delarna tar 74, 59, 32, 28, 27, 24, 19 och 10 minuter. PR väntar på den längsta.
- **Rätt:** Jämn delning ger cirka 35 minuter.
- **Minsta rättning:** Dela efter uppmätt tid per fil i stället för antal filer. Arbete: litet.
- **Öppen PR:** nej

### SIM-65 Ett dygn E66 tar för lång tid att spara
- **Allvar och typ:** hög, långsamt, bekräftat
- **Plats:** databasens e66-steg: claim cirka 1 170 ms per anrop, cirka 250 ms per värde i flera anrop
- **Så syns det:** 2 880 kvartar tog mer än 8 minuter lokalt: cirka 350 värden per minut. Lokala tider är inte produktionstider.
- **Rätt:** Svar inom 30 minuter även när en nätägare sänder många filer samtidigt.
- **Minsta rättning:** Spara hela serien i ett anrop i stället för ett per värde. Arbete: stort.
- **Öppen PR:** nej

### SIM-72 Superadmins sidor gör hundratals till över tusen frågor per sidvisning
- **Allvar och typ:** hög, långsamt, bekräftat
- **Plats:** app/admin/companies (listCompanyGovernanceSummaries), lib/platform/workQueue.ts, lib/tenant/usageStats.ts:182,213, app/admin/platform/analytics, app/admin/platform/go-live
- **Så syns det:** Ren mätning med 138 bolag i databasen: /admin/platform/usage 2 851 anrop och 12,6 s, /admin/companies 2 590 anrop, 1,9 s och 2,7 MB, /admin/platform/work-queue 2 048 anrop och 1,7 s, /admin/platform/go-live 972, /admin/platform/analytics 965. Med cirka 70 bolag var det hälften. Cirka 20 anrop per bolag. usageStats.ts skickar alla bolag på en gång utan gräns (Promise.all). Då bröts anslutningar till databasens API lokalt, även för andra körningar.
- **Rätt:** Ett fåtal frågor oavsett antal bolag.
- **Minsta rättning:** En samlad databasfråga som räknar per bolag. Som första steg: högst fyra bolag i taget, som redan görs i listTenantOperationalUsageStats. Arbete: medel.
- **Öppen PR:** nej

### SIM-14 Fel mottagare får inget negativt APERAK i testmiljön
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** supabase/migrations/20261227200000_…sql:258; lib/ediel/ack/wrongRecipientAck.ts:110,130
- **Så syns det:** AT-07.
- **Rätt:** Negativt APERAK (KS ID-02).
- **Minsta rättning:** Tillåt testmiljön i samma väg. Arbete: litet.
- **Öppen PR:** nej

### SIM-15 Z18V går inte att sända i testmiljön
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** lib/ediel/outbox/readinessGuard.ts:49 (actor_readiness_status räknar bara produktionsvägar)
- **Så syns det:** N09.
- **Rätt:** Testmiljöns väg ska räknas i testmiljön.
- **Minsta rättning:** Räkna vägar i samma miljö som meddelandet. Arbete: litet.
- **Öppen PR:** ja, #1647

### SIM-16 Orsaken i ett negativt APERAK visas inte för handläggaren
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** components/admin/OperationFailure.tsx; lib/ediel/production/registeredBasisText.ts:49
- **Så syns det:** N08, AT-57: 42/227 och 42/262 i samma svar. Uppgiften säger bara "BGM 34. Korrigera PRODAT-felet".
- **Rätt:** Alla fel ska visas med klartext (KS ACK-06, AT-57).
- **Minsta rättning:** Skriv ut varje felkod och fält i uppgiften. Arbete: litet.
- **Öppen PR:** ja, #1647 (registeredBasisText)

### SIM-17 Motpart med underadress som inte är registrerad får inget svar
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** lib/ediel/ack/technicalSyntaxRoute.ts:33
- **Så syns det:** AT-58b.
- **Rätt:** CONTRL och APERAK till adressen i filen (KS ID-04).
- **Minsta rättning:** Svara till inkommande adress när aktören är känd. Arbete: litet.
- **Öppen PR:** nära #1648, samma ämne men inte samma fil

### SIM-21 Solel med 0 öre i ersättning ger fel i stället för 0 kr
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** lib/pricing/productionSettlement.ts:54
- **Så syns det:** TERM02: ersättning 0 öre ger "Giltig ersättning per producerad kWh saknas". Månaden går inte att avräkna.
- **Rätt:** 0 kr. Ägarens regel: spot minus 2 öre, lägst 0 öre.
- **Minsta rättning:** Tillåt 0. Skilj på 0 och saknat värde. Arbete: litet.
- **Öppen PR:** kontrollera mot #1647, som ändrar prismodellen för solel

### SIM-23 Superadmins användarlista går inte att öppna när det finns cirka 200 användare
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** app/admin/users (hämtar user_roles med alla användares id i adressen)
- **Så syns det:** ARBETSKO: sidan visar fel. API-loggen: 414 på user_roles. 372 användare i provet.
- **Rätt:** Listan ska gå att öppna.
- **Minsta rättning:** Hämta i delar om högst 100, eller sida för sida. Arbete: litet.
- **Öppen PR:** nej

### SIM-26 Ett nekat Z03 rättas genom att handläggaren skriver om EDIFACT-texten för hand
- **Allvar och typ:** medel, krångligt, bekräftat
- **Plats:** app/admin/ediel/prodat-recovery/workspace.tsx:29; vanliga vägen stoppas i lib/ediel/intent/switchRenderGateway.ts:105
- **Så syns det:** AT-18: negativt APERAK 42/227. Uppgiften säger "Korrigera PRODAT-felet". Nytt försök från bytet ger switch_original_intent_binding_conflict. Enda vägen är sidan för PRODAT-återhämtning, där hela meddelandet ska klistras in rättat. Den vägen fungerar (AT-18b).
- **Rätt:** Handläggaren rättar kunduppgiften och trycker på sänd igen. Systemet skapar nytt meddelande med nytt BGM-id (KS ACK-11).
- **Minsta rättning:** Bygg rättelsen från de sparade uppgifterna i stället för fri text. Arbete: medel.
- **Öppen PR:** nej

### SIM-29 Nekat Z03 går inte att rätta om nätägaren skriver "Kund-id" med stort K i sin kvittens
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** lib/ediel/rulebook/ackGuidePolicy.ts:280-281; lib/ediel/prodat/prodatAperakText.ts:35-37; databasens gridex_received_sources.assess_recovery_source_v1
- **Så syns det:** AT-18b: APERAK 42/227 med texten "Felaktigt Kund-id 5560000009" ger ACK_PRODAT_INVALID_TEXT_INVALID. Z03 blir ändå nekat, men rättelsen stoppas med canonical_negative_ack_source_required. Med litet k går rättelsen att sända.
- **Rätt:** Felkod 42 och fält 227 räcker för att förstå kvittensen. Kravspecen använder själv stort K (rad 1025).
- **Minsta rättning:** Jämför utan skillnad på stora och små bokstäver. Låt avvikande text bli en varning, inte ett stopp. Arbete: litet.
- **Öppen PR:** nej

### SIM-30 Fel orsak visas när kundens e-post och adress saknas på fakturan
- **Allvar och typ:** medel, krångligt, bekräftat
- **Plats:** lib/billing/invoiceReviewPrepare.ts:362-368
- **Så syns det:** DELIVERY01.04: samma underlag, men mottagare, e-post och adress borttagna. Utkastet stoppas, vilket är rätt. Texten säger "Bolagets betalvillkor kunde inte frysas". Med mottagare och e-post skapas utkastet utan andra ändringar.
- **Rätt:** "Kunden saknar e-post eller fakturaadress", med länk till kunden.
- **Minsta rättning:** Visa den spärr som faktiskt stoppade fakturaberedskapen. Arbete: litet.
- **Öppen PR:** nej

### SIM-33 Varje mätvärdesfil blir kvar som "manuell granskning" fast den är klar
- **Allvar och typ:** medel, fel, bekräftat
- **Plats:** supabase/migrations/20261123203100_install_durable_e66_work_and_cutover.sql:73-85; lib/inbound-mail/edielMailboxPoller.part-2.ts:1066-1082
- **Så syns det:** N22 med 50 kunder: 50 av 50 E66 fick positivt APERAK och värdena sparades. Ändå har alla 50 mejl status manual_review med orsaken manual_review_unclassified och en frist på 24 timmar. Inget av dem stängs. De räknas i systemhälsan (manual_review_over_sla) och i listan för inkommande mejl.
- **Rätt:** En fil som är godkänd och sparad ska vara klar. Listan ska bara visa det som behöver en människa. Annars syns inte verkliga stopp som SIM-32.
- **Minsta rättning:** Sätt jobbet och mejlet till klart när E66-arbetet är avslutat. Arbete: medel.
- **Öppen PR:** nej

### SIM-63 Databasen byggs från noll minst 20 gånger per PR
- **Allvar och typ:** medel, långsamt, bekräftat
- **Plats:** native-proofs.yml (18 jobb), ops-hardening.yml (2 jobb)
- **Så syns det:** Cirka 4 minuter per gång enligt loggen, alltså runt 80 maskinminuter.
- **Rätt:** En färdig databasbild per ändring av migreringar räcker för databasproven. Tomkörningen i ops-hardening ska vara kvar som bevis.
- **Minsta rättning:** Bygg bilden en gång och ge den till de 18 jobben. PR #1634 är början på det. Arbete: medel.
- **Öppen PR:** nej

### SIM-64 Jobbet clean-migration-replay kör allt i rad i 54 minuter och skriver inget i loggen under tiden
- **Allvar och typ:** medel, långsamt, bekräftat
- **Plats:** .github/workflows/ops-hardening.yml:198
- **Så syns det:** 3 241 sekunder utan en enda loggrad. Själva uppbyggnaden tar cirka 4 minuter i andra jobb. Resten är SQL-prov i rad.
- **Rätt:** Samma prov kan delas på flera jobb och visa tid per steg.
- **Minsta rättning:** Skriv ut tid per prov och dela i tre till fyra delar. Arbete: medel.
- **Öppen PR:** nej

### SIM-66 704 främmande nycklar saknar ett index som hjälper
- **Allvar och typ:** medel, risk, bekräftat
- **Plats:** steg6/fk-utan-index.txt. 148 pekar på användare, 99 på companies, 63 på ediel_messages, 44 på customers
- **Så syns det:** Läst ur databasens katalog. Varje borttagning eller kontroll av en kund läser då hela tabellen. Påverkar gallring (GDPR) mest.
- **Rätt:** Index där tabellen växer eller där raden tas bort.
- **Minsta rättning:** Börja med tabellerna som växer: metering_value_sources och metering_value_report_times (metering_value_id), customer_invoice_lines, billing_underlay_items, inbound_ediel_parse_results. Arbete: medel.
- **Öppen PR:** nej

### SIM-31 Timvärde med fyra decimaler godtas och sparas
- **Allvar och typ:** medel, risk, misstänkt
- **Plats:** lib/ediel/utilts/consumptionPreparation.ts
- **Så syns det:** UTL-06-TIM4: E66 med 1.2345 för en timme fick positivt APERAK. Kvartsvärde med fyra decimaler får bara CONTRL (samma orsak som SIM-04). Kravspecen UTL-06 nämner kvartsvärde, MV-H02 säger högst tre decimaler för enskilda värden.
- **Rätt:** UTILTS-ERR E51, om regeln gäller även timvärde. Behöver ett svar från ägaren.
- **Minsta rättning:** Lägg timvärden i samma kontroll. Arbete: litet.
- **Öppen PR:** nej

### SIM-68 83 produktfiler används bara av prov och skript
- **Allvar och typ:** medel, onödigt, säkert i koden, inte kört
- **Plats:** steg6/dodkod.json (bara_prov). Till exempel app/admin/ediel/correction-actions.ts, app/admin/billing/invoice-files/actions.ts, lib/ediel/aiBiReconciliation.ts
- **Så syns det:** Sökt från appens sidor, API, jobb och konfiguration. TROLIG. Flera är färdiga funktioner som aldrig fått en knapp, till exempel avstämningen AI/BI (AT-71).
- **Rätt:** Antingen kopplas de in eller tas bort.
- **Minsta rättning:** Gå igenom listan: "ska kopplas in" eller "ska bort". Arbete: medel.
- **Öppen PR:** nej

### SIM-73 Handläggaren måste skriva in interna id för hand
- **Allvar och typ:** medel, krångligt, säkert i koden, inte kört
- **Plats:** app/admin/metering/_components.tsx:294-298 (kund-id, anläggnings-id, mätpunkts-id, nätägar-id); app/admin/customer-info-requests/page.tsx:558-559,704; app/admin/ediel/brp-bortfall/page.tsx:118
- **Så syns det:** Läst i koden. Formulären har fria textfält för databasens id. Kund-id och mätpunkts-id är obligatoriska vid mätvärden.
- **Rätt:** Sök på namn, kundnummer eller anläggnings-id och välj i en lista.
- **Minsta rättning:** Byt fälten mot den sökning som kundsidorna redan har. Arbete: medel.
- **Öppen PR:** nej

### SIM-75 Superadmins meny har omkring 90 länkar och flera sidor för samma sak
- **Allvar och typ:** medel, krångligt, säkert i koden, inte kört
- **Plats:** lib/admin/navigation.ts:145-291
- **Så syns det:** Läst i menyn. Fem ingångar till Ediel-meddelanden (rad 211-214 och Control Tower), fyra köer för osäkra matchningar och granskning (218, 272-274), tre sidor om vägar och beredskap (254, 255, 260) och tre arbets- eller händelselistor.
- **Rätt:** En arbetskö och en meddelandelista med filter. Resten nås från posten.
- **Minsta rättning:** Slå ihop menyvalen i steg. Behåll sidorna tills användningen är mätt. Arbete: medel.
- **Öppen PR:** nej

### SIM-18 Period i framtiden får E50 i stället för APERAK 42/245
- **Allvar och typ:** låg, fel, bekräftat
- **Plats:** lib/ediel/utilts/
- **Så syns det:** AT-34. Inget sparas.
- **Rätt:** APERAK 42/245.
- **Minsta rättning:** Byt svarskod. Arbete: litet.
- **Öppen PR:** nej

### SIM-19 Mellanslag sist i ett fält godtas och loggas bara
- **Allvar och typ:** låg, risk, bekräftat
- **Plats:** lib/ediel/core/inboundServiceChecks.ts:27
- **Så syns det:** AT-02. Medvetet loggläge.
- **Rätt:** CONTRL 4.
- **Minsta rättning:** Slå på läget när loggen visat att motparterna klarar det. Arbete: litet.
- **Öppen PR:** nej

### SIM-20 Kvartalsbrevet för anvisade avtal räknas tre dagar för tidigt
- **Allvar och typ:** låg, fel, bekräftat
- **Plats:** lib/customer-notifications/assignedSupplyInformation.ts:21 (addMonths i UTC)
- **Så syns det:** TERM01: 1 mars 00.00 svensk tid + 3 månader blir 29 maj.
- **Rätt:** 1 juni (svensk kalender).
- **Minsta rättning:** Räkna i svensk kalenderdag med addMonthsIso. Arbete: litet.
- **Öppen PR:** nej

### SIM-24 API-svaret "behandlas redan" säger att anropet inte får göras om
- **Allvar och typ:** låg, risk, bekräftat
- **Plats:** lib/api/strictRequest.ts:194,247,259
- **Så syns det:** API01.04: två samtidiga anrop med samma nyckel. Det andra får 409 idempotency_in_progress med retryable false.
- **Rätt:** retryable true, eftersom ett nytt försök strax efter ger rätt svar.
- **Minsta rättning:** Sätt retryable och en väntetid. Arbete: litet.
- **Öppen PR:** nej

### SIM-67 24 filer används inte någonstans
- **Allvar och typ:** låg, onödigt, bekräftat
- **Plats:** steg6/dodkod.json: 22 i .patch-backups/, 2 i test-runs/gridex-intake-flow/
- **Så syns det:** Sökt från alla startpunkter, prov, skript och CI. SÄKER.
- **Rätt:** Bort.
- **Minsta rättning:** Ta bort mapparna. Arbete: litet.
- **Öppen PR:** nej

### SIM-71 91 index täcks redan av ett annat index
- **Allvar och typ:** låg, onödigt, bekräftat
- **Plats:** steg6/dubbla-index.txt. 12 på customer_sites, 7 på customers
- **Så syns det:** Läst ur katalogen, bland 3 867 index. Samma början av kolumner, samma villkor, inte unika.
- **Rätt:** Varje extra index gör sparandet långsammare.
- **Minsta rättning:** Ta bort dem i en migrering efter kontroll av användning i produktion. Arbete: litet.
- **Öppen PR:** nej

### SIM-74 Engelska och tekniska ord i text som handläggare och superadmin ser
- **Allvar och typ:** låg, krångligt, bekräftat
- **Plats:** app/admin/companies/[id]/page.tsx:854,860,989,1577-1634; app/admin/outbound/page.tsx:644; app/admin/inbound-mail/[id]/page.tsx:382-387; lib/admin/navigation.ts
- **Så syns det:** N21 gav texten "via canonical provisioning". Sökning i sidornas text hittar tenant 18, readiness 13 och payload 8 gånger.
- **Rätt:** Enkel svensk text.
- **Minsta rättning:** Byt orden, till exempel tenant till bolag och grid owner till nätägare. Arbete: liten.
- **Öppen PR:** nej

### SIM-76 Nattjobben går igenom alla bolag med flera frågor per bolag
- **Allvar och typ:** låg, långsamt, bekräftat
- **Plats:** steg6/nattjobb.json: data-quality/scan, customer-operations, drift-alarms, analytics, gdpr
- **Så syns det:** Alla 36 jobb kördes lokalt med 441 provbolag. Tio jobb gör 900 till 3 600 databasfrågor var, cirka 2 till 8 per bolag. Längst tid tog reconciliation/daily 4,5 s, customer-operations 4,1 s, data-quality 3,1 s och actor-readiness 2,8 s. Spotprisjobben gick inte att mäta utan nät.
- **Rätt:** Inget problem med dagens antal bolag. Tiden växer med antalet.
- **Minsta rättning:** Vänta. Samla frågorna först om antalet bolag blir stort. Arbete: medel.
- **Öppen PR:** nej

### SIM-69 50 tabeller, 211 databasfunktioner och 24 utlösarfunktioner nämns inte i appen eller i någon annan databasfunktion
- **Allvar och typ:** låg, onödigt, säkert i koden, inte kört
- **Plats:** steg6/tabeller.json
- **Så syns det:** Sökt i kod, funktioner, vyer, regler och standardvärden. Indelade i steg6/KLASSNING.sv.md: 11 tabeller ska behållas, 19 är troligen ersatta och 20 är oklara. Funktionerna är oklara.
- **Rätt:** Dokumentera eller ta bort.
- **Minsta rättning:** Börja med tabeller som är tomma även i produktion. Arbete: medel.
- **Öppen PR:** nej

### SIM-70 Samma hjälpfunktion finns i många olika versioner
- **Allvar och typ:** låg, dubblett, säkert i koden, inte kört
- **Plats:** steg6/dubbletter.txt. "Saknas tabellen?" 14 kopior i 8 versioner, månadsräkning 6 i 6, e-post 18 i 12, tal 17 i 10
- **Så syns det:** lib/operations/batch2cAutomation.ts:81 skulle räkna 31 januari + 1 månad till 3 mars, men används i dag bara på månadens första dag. assignedSupplyInformation räknar i UTC (SIM-20). Ett tal med decimalkomma blir 0 i lib/energy/resolutionBinding.ts:111 men rätt tal i andra filer. "Saknas tabellen?" gör riktiga fel till 0 i lib/tenant/usageStats.ts:50.
- **Rätt:** En version per regel.
- **Minsta rättning:** Flytta till en gemensam fil, månader först. Arbete: medel.
- **Öppen PR:** nej
