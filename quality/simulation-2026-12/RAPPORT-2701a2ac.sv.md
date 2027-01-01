# Omkörning på 2701a2ace9b484e3df79c7413e6dc01a73bdca65

Kördes 2027-01-01 i min egen lokala testmiljö med exakt den här versionen, inte i Gridex Ops Staging. Alla uppgifter är påhittade. Inget riktigt Ediel-meddelande, mejl eller faktura skickades. Ingen produktkod ändrades.

## Svar

Hela kedjan fungerar i delar, men bara med avtal från prislistan och med startlägen som jag satte i databasen. **Ett fel stoppar första kunden om priset skrivs för hand.** Det riktiga produktionsläget är inte provat.

## Del 1: ändrade fall

| Fall | Resultat |
|---|---|
| SIM-17 okänt ärende | Rätt. Säkert känd avsändare får automatiskt svar. Okänd avsändare får inget, utan det blir en uppgift. |
| SIM-19 blanktecken | Rätt enligt beslutet. Godtas och loggas. |
| SIM-31 timvärde med fyra decimaler | Rätt. Besvaras automatiskt, ingen uppgift till en person. |
| SIM-12 | Delvis rätt. Helt okänd anläggning får automatiskt nej. **Kvar:** mätarbyte (Z10) får bara CONTRL. En person måste svara inom 30 minuter. |
| Automatiskt nej i Ärenden | Rätt i databasens lista. En siffra fel, eller kund utan personnummer, ger uppgift i stället för nej. Själva sidan är inte öppnad: webbygget fick slut på minne hos mig. |
| Svarskön | Rätt. Varning efter 10 minuter och när tiden gått ut. Meddelandet tas ändå om hand. |
| Ånger | Rätt. Dubbeltryck ger samma kvitto, annan kund nekas, ingen anmälan går ut. |

Gamla facit i proven säger "FEL" på SIM-19 och SIM-31. De är från före ägarens beslut.

## Del 2: hela kedjan

Körd i två bolag, eftersom tiden inte kan flyttas fram till leveransstart.

| Steg | Resultat |
|---|---|
| Nytt bolag, inbjudan, ansvarig användare | Rätt |
| Balansansvarig | Rätt. Bara val och Ediel-id, inget dokument krävs. |
| Avtal från prislistan | Rätt. Superadmin gör prislistan. |
| Avtal med handskrivet pris | **Fel, se 1** |
| Underskrift | Rätt. Superadmin skapade länken, kunden skrev under. |
| Byte | Bytet skapas. Automatisk sändning stoppas i testläge, eftersom en produktionsväg krävs. Anmälan skapades därför med funktionen bakom knappen. |
| Anmälan (Z03) | Rätt anläggning, kund, startdag och balansansvarig |
| Bekräftelse (Z04) | Rätt. CONTRL 1, positivt APERAK, leveransen bekräftad från 2027-01-15. |
| Mätvärden (bolag 2) | Rätt. Tre dygn, 72 kWh. |
| Fakturautkast (bolag 2) | Rätt. 87,84 + moms 21,96 = 109,80 kr. Inte skickat. |
| Rättelse (bolag 2) | Rätt. 77 kWh, det gamla utkastet spärras och en uppgift skapas. |
| Avslut (bolag 2) | Rätt. Leveransen slutar den 1 december. |

## Fel

**1. Avtal med handskrivet pris kan inte skickas för underskrift. Stoppar första kunden: ja, om priset skrivs för hand.**
- Återskapa: registrera en kund med fast pris eller timpris skrivet i kundformuläret. Låt superadmin skicka för underskrift (`F1-HAND`).
- Orsak: `gridex_prepare_manual_contract_binding` ger `one_off_publication_refused`. Avtalet saknar mätupplösning (`resolution_missing`), och vid fast pris även pris per elområde (`fixed_price_area_missing`).
- Användaren ser bara att signeringslänkens läge inte kunde bekräftas.
- Gör så här tills det är rättat: använd avtal från prislistan.

**2. Anläggnings-id med fel kontrollsiffra godtas utan varning. Stoppar inte om id:t är rätt.**
- Kunden sparas, avtalet skrivs under och Z03 går ut. När nätägaren svarar ja hålls svaret för en person, med `supply_original_cohort_changed`.
- Orsak: `app/admin/customers/actions.part-2.ts:1037` fyller bara i `ediel_metering_point_id` när kontrollsiffran stämmer. `gridex_bilateral_prodat.apply_supply_before_h_v1` söker bara på det fältet. Bevis i `bevis-2701a2ac/ogiltigt-id/`. Med rätt kontrollsiffra går samma väg igenom.
- Misstanke, läst i koden men inte provkörd: en mätpunkt som läggs till på kundkortet (`saveMeteringPoint`, `lib/masterdata/db.ts:643`) får aldrig fältet ifyllt, även med rätt id. Då kan bekräftelsen fastna på samma sätt. Bör kontrolleras före första kunden.

**3. Mätarbyte (Z10) besvaras inte automatiskt.** Stoppar inte första kunden, men någon måste svara inom 30 minuter.

**4. Missvisande text.** "Saknas: verifierad nätägare" visas också när nätägaren är verifierad men bolaget är i testläge. Stoppar inte.

**5. Ingen logg när bolagets Ediel-uppgifter sparas.** `app/admin/companies/[id]/ediel-actions.ts`, cirka rad 156, skickar tomt `entityId`, så loggraden går förlorad. Stoppar inte.

## Måste vara klart före första kunden

Detta är krav i systemet, inte fel:
- Webbkoppling, säljkanal, publicerat avtal och Ediel-underlag måste finnas, annars kan bolaget inte öppnas.
- Superadmin registrerar bolagets egen elhandlare. Annars stannar bytet.
- Superadmin bekräftar tom subadress för nätägare som saknar en.
- Nätägaren måste vara vald innan kunden skriver under.
- Den ansvariga i bolaget kan inte själv göra prislistan. Superadmin måste göra det.

## Startlägen jag satte i databasen

Bolagsöppning och funktioner, rollernas rättigheter enligt systemets standardprofil, aktörsregister och nätområde, provcertifikat, mejldomän, brevlåda, påslagen testprofil och driftkonto. Nätägaren gjordes till bolagets testnätägare och kopplades till anläggningen. I bolag 2 var leveransen redan igång. Kedjan visar alltså inte att ett nytt bolag kommer igång helt utan hjälp.

## Inte provat

- Produktionsläget: nätägare ur registret och automatisk sändning.
- Slutfaktura efter rättelse och avslut.
- Sidorna i webbläsaren. Stegen kördes genom samma funktioner som knapparna använder.
