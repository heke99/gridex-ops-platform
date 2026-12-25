# Område 3: AVTAL

main = 5eb5f351fe, vår = 60690029a5. Allt är läst i kod och lagtext. Inga tester eller databaser är körda. M = `supabase/migrations`. Krockarna uppstår först när grenarna slås ihop.

## 1. Fungerar
- **Vår gren, läst i kod:** signeringssidan har sammanfattning, pris före knappen, rätt knapptext, riskinformation, ångersektion och låst mall. Telefon- och hemförsäljning samt fristen för villkorsändring vid förlängning följer lagen.
- **Spärren i main:** triggern på avtalstabellen (M/20270101100000:240–252) stoppar varje ny teckning, även från våra nya vägar. Kundens ånger, redan tecknade avtal och förlängningar stoppas inte. Spärren är avstängd från start (M/20261226400000:21).

## 2. Fynd

**P1-1. Vår signeringsfunktion tar bort mains väntan (krock).** Vår M/20261231260000:714 skriver över `gridex_finalize_customer_contract_signature_v2`, som i main är omslaget som sparar "väntar". Inget varnar. Med spärren på får kunden fel och godkännandet sparas inte. *Åtgärd:* lägg våra ändringar i den inre funktionen `gridex_finalize_signature_before_new_business_v1`.

**P1-2. Mallavtal fastnar i väntan (krock).** Kryssen skickas som en tillfällig inställning (M/20261231771000:~215). Main sparar dem inte. När avtalet släpps saknas de och avtalet tecknas inte. *Åtgärd:* spara kryssen i den väntande begäran.

**P1-3. Signeringssidan kan inte visa "väntar" (vår).** `onlineSigning.ts:1507,1579` läser svaret som en färdig signering. Kunden får veta att det misslyckades, fast godkännandet är sparat. *Åtgärd:* ta mains väntevy och svar.

**P1-4. Kundens egen uppsägning stoppas (krock).** `profile-actions.part-1.ts:489` anropar vår `gridex_close_customer_lifecycle_v2`, som inte sätter `gridex.customer_asked_to_end`. Samma sak gäller arkivering, `part-2.ts:200`. *Åtgärd:* använd mains `gridex_end_customer_on_request_v1`.

**P1-5. Avtal som har väntat faller på vår dagkontroll (krock).** Uppladdat papper får signeringstid "nu" vid släpp, men vår kontroll kräver dagen på papperet (M/20261231930000:~369). Resultat: `sales_channel_signed_day_mismatch`. Webbavtal har en liknande kontroll (M/20261231991000), som måste provas. *Åtgärd:* godta släppdagen för avtal som har väntat.

**P1-6. Partner-API ger fel 500 när spärren är på (båda).** Ett redan accepterat avtal skapas som `signed` (main M/20261203080000:324). Spärren avbryter allt och felet är okänt i `lib/partner-api/core.ts:87–109`. Inget sparas och partnern får inget skäl. *Åtgärd:* spara som väntande, eller svara tydligt.

**P1-7. Migrationer stannar (krock).** M/20261231922000 söker text i `gridex_register_customer_lifecycle_decision_v1`, som nu är ett omslag. Våra fyra ändringar av importfunktionen (551000, 862000, 985200, 986000) möter också mains låsta version. *Åtgärd:* skriv om dem mot mains nya funktioner.

**P1-8. Två register för "leverera under ångertiden" (krock).** Vårt val sparas i M/20261231170000. Mains leverantörsbyte läser bara mains tabell (M/20270120499001) och skulle därför inte se vårt val. *Åtgärd:* en källa, se del 3.

**P1-9. Signeringen i main uppfyller inte lagen (main, löst hos oss).**
- Knappen heter "Signera avtal" (`SignSubmitButton.tsx:15`). Konsumenten kan bli obunden: 2 kap. 9 § [distansavtalslagen](https://data.riksdagen.se/dokument/sfs-2005-59.text).
- Sammanfattning saknas.
- Ångerfunktionen kräver inloggning av kontoägaren: 2 kap. 10 a §, i kraft 2026-06-19.

**P1-10. Fakturaavgift finns kvar (main, löst hos oss).** Fältet finns i `ContractOfferAdminForm.tsx:658` och `CustomerIntakeForm.tsx:1258`. `adminContractSchema.ts:526` kräver ett värde. Förbjudet i dag: 9 kap. 27 § [ellagen](https://data.riksdagen.se/dokument/sfs-1997-857.text). Från 2027-01-01: 12 kap. 28 § [elmarknadslagen](https://data.riksdagen.se/dokument/sfs-2026-1281.text).

**P2-1. Väntan har ingen bortre gräns (main).** Avtalet kan tecknas långt senare, eftersom länken förlängs ett år. Se beslut 1.

Lagrummen ovan är lästa i källan. Elmarknadslagens leveransregler gäller från 2027-01-01 enligt [2026:1282](https://data.riksdagen.se/dokument/sfs-2026-1282.text) 1 §.

## 3. Vem ska vinna

| Del | Vinner | Varför |
|---|---|---|
| Spärr, väntan, webbansökans fortsättning | Main | Färdigt och testat. Vår `customerApplicationProcess.ts` måste följa mains uppdelning |
| Arkivbevis för uppladdat avtal, priskvitto | Main | Starkare bevis, även för äldre avtal |
| Kundens kopia, säljkanal, signeringssida, ånger, mallar, förlängning, produktbyte, brytavgift | Vår | Saknas i main |
| Begäran om tidig leverans | Mains tabell, vår insamling | Bytet läser tabellen. Vi sparar före signering och tar med enskild firma |
| Uppsägningens orsaker | Main, plus vår klagomålskontroll | Main har fler orsaker. Kontrollen krävs i 12 kap. 25 § |
| Produktionserbjudanden | Main | Saknas hos oss |

**DEL B (avtalsmallar): rätt i grunden, men ska ändras.**
- `lib/contract-documents` finns bara hos oss. DEL B måste därför komma efter sammanslagningen.
- Avsnitt 5 är inaktuellt. Spärren finns nu i main och ska bara kopplas in, inte byggas.
- Produktionsmallar ska använda mains ersättning och självfaktura (M/20270120390000, 20270120400001).
- DEL B säger att bara superadmin publicerar. Koden låter bara bolagets ägare göra det. Se beslut 2.

## 4. Ägarens beslut
1. **Hur länge får ett avtal vänta?** Förslag: högst 30 dagar. Därefter godkänner kunden igen.
2. **Vem publicerar mallar?** Förslag: superadmin publicerar standardmallen och bolagets ägare sin egen version.
3. **Är produktbyte för en befintlig kund en ny affär?** Spärren stoppar det i dag. Förslag: låt det vänta.
4. **Ska DEL B ta Ediel-sessionens punkter** (NY.07–11, NY.36–40, NY.57, PB.05/07/11/13, PF.15/16)?

## 5. Hann inte
- **Flera undertecknare och jämförpris:** en textsökning gav ingen träff i någon version. Jag har inte prövat om jämförpris krävs.
- **Inte fullt granskat:** ursprungsmärkning per bolag, moms och rabatter, portfölj och mix, fullmaktens återkallelse och mottagare, roller, bolagsinställningarnas sidor.
- **Mains bekräftelse:** jag vet inte om den innehåller fullständiga villkor.
- **Krockarna P1-1 till P1-8** är inte provkörda. De behöver ett test med spärren på efter sammanslagningen.
