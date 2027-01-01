# Del 30 – nätägare som behöver kontrolleras

Uppdraget i [#1655](https://github.com/heke99/gridex-ops-platform/issues/1655) anger grupperna. **Ingen kontroll har gjorts mot drift.** Det saknas aktuella lokala poster, certifikat och kvitton i provunderlaget. Därför är de tre flyttarna möjliga kandidater. Det går inte att säga att de är godkända.

## Vad underlaget visar

Vi läste den lokala provfilen `__tests__/fixtures/ediel-actor-registry/companies.xml` från den 9 oktober 2026. Bland svenska nätägare på elmarknaden finns varje Ediel-id nedan en gång. Varje organisationsnummer är också unikt bland dessa nätägare. För varje id finns en PRODAT-väg och en UTILTS-väg med kontaktadress. Både mottagaren och den tekniska mottagaren har samma id. Det säger inget om antalet poster i plattformen eller om den sparade adressen fortfarande gäller.

| Ediel-id | Uppgift i kön | Underadress för PRODAT i provfilen | Vad systemet får göra |
|---|---|---|---|
| 14900 | Möjlig dubblett | Ja | Håll kvar vid flera träffar |
| 17700 | Möjlig dubblett | Ja | Håll kvar vid flera träffar |
| 18100 | Möjlig dubblett | Nej | Håll kvar vid flera träffar |
| 18400 | Möjlig dubblett | Nej | Håll kvar vid flera träffar |
| 25500 | Möjlig dubblett | Nej | Håll kvar vid flera träffar |
| 35800 | Möjlig dubblett | Nej | Håll kvar vid flera träffar |
| 39100 | Möjlig dubblett | Ja | Håll kvar vid flera träffar |
| 41800 | Möjlig dubblett | Ja | Håll kvar vid flera träffar |
| 16900 | Annan kontaktadress | Nej | Håll kvar vid avvikelse |
| 25800 | Annan kontaktadress | Ja | Håll kvar vid avvikelse |
| 30800 | Annan kontaktadress | Ja | Håll kvar vid avvikelse |
| 32800 | Annan kontaktadress | Ja | Håll kvar vid avvikelse |
| 33400 | Annan kontaktadress | Nej | Håll kvar vid avvikelse |
| 39600 | Annan kontaktadress | Nej | Håll kvar vid avvikelse |
| 40400 | Annan kontaktadress | Ja | Håll kvar vid avvikelse |
| 51700 | Annan kontaktadress | Ja | Håll kvar vid avvikelse |
| 19200 | Gammal väg | Nej | Pröva flytt |
| 23900 | Gammal väg | Nej | Pröva flytt |
| 30500 | Gammal väg | Ja | Pröva flytt |

## Regler och beslut

- **Flera poster.** I migrering `20270120679087` stoppar `ediel_registry_grid_owner_ambiguous` verifieringen om flera gemensamma nätägarposter matchar aktören, Ediel-id, organisationsnumret eller namnet efter normalisering. Även en post utan Ediel-id kan matcha. Vilket fält som ger träff går inte att avgöra från registerfilen. Kontrollera identiteten och vilka kunder som är kopplade. Inga poster slås ihop eller byter namn.
- **Annan adress.** Samma migrering stoppar verifieringen med `ediel_registry_grid_owner_contact_conflict` om en ifylld PRODAT-adress skiljer sig även när stora och små bokstäver räknas lika, eller om en ifylld underadress skiljer sig. Kontrollera uppgiften med nätägaren via en känd kontaktväg. Ingenting skrivs över. En möjlig dubblett visas först om båda problemen finns. Gör en ny kontroll efter rättning.
- **Gammal väg.** Migrering `20270120680225` prövar kopplingen mot en verifierad, publicerad PRODAT-väg. Samma aktör, mottagare, tekniska mottagare, adress och underadress måste kunna styrkas. Även giltighet, spärrar och tidigare kopplingar kontrolleras. Avsaknad av underadress i provfilen är inget undantag från jämförelsen.

På sidan **Nätägare** kan en superadministratör välja **Kontrollera nätägarnas vägar**. Kontrollen visar de fall som den befintliga databasfunktionen `ediel_certificate_route_reviews_v1` kan identifiera. En tom lista bevisar inte att alla nätägare är klara för sändning.

Systemet väljer högst fem entydiga nätägare åt gången. Dubbla flyttförslag och motstridiga besked hålls kvar. Efter godkännande läser systemet om urvalet. Om person, bolag eller det visade flyttunderlaget ändrats krävs ny granskning. För varje id prövar `ediel_certificate_route_move_v1` behörighet och underlag under lås. Systemet sparar tidigare koppling och kvitto. Det ändrar varken certifikatet eller sändrätten. Om ett kvitto uteblir stannar serien och visar vilka flyttar som redan bekräftats. Kontrollera då listan på nytt.

## Lokala prov

- `__tests__/grid-owner-route-review.test.ts` läser den äldre filen och provar urval, behörighet, ändringar och uteblivet kvitto med simulerade svar.
- `__tests__/ediel-certificate-route-move.test.ts` prövar den befintliga flytten i lokal PostgreSQL med simulerat besked om publicering.
