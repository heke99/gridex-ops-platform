# Del 17. När behöver personalen göra ett val?

Genomgång av handläggarnas formulär i OPS på `467588a0` samt avslag och solkunder i del 2 och 8. Tabellen skiljer mellan att fylla i kända uppgifter och att fatta ett beslut. Fem moment har förenklats. Formulären sparar eller skickar inget på egen hand.

| Vad och var | Varför klickade personalen? | Kan det automatiseras? | Risk eller gräns |
|---|---|---|---|
| Mejl om mätvärden, `MeteringCases` | Även en enda begäran krävde ett val i listan. | Ja, byggt. Förvälj den enda begäran när bolag och kund stämmer, mätpunkt och nätägare finns och perioden är entydig. | Ingen förvald rad vid flera begäranden, oklar period eller andra tidsuppgifter i begäran. Knappen för att begära via mejl finns kvar. |
| Inkommande mejl, `InboundManualReviewForm` | En stoppad behandling behöver köas om, avslutas eller markeras som misslyckad. | Nej när orsaken ännu inte är klarlagd. | Ett mejl kan försvinna från kön eller behandlas igen. |
| Första mejlet av varje slag, `FirstMailConsent` | Ägaren granskar mottagare och innehåll. | Nej. | Ägarens beslut kvarstår. |
| Begäran om kund- och anläggningsuppgifter, `CustomerResourceSelects` | När man valde mätpunkt först såg anläggningen tom ut trots att servern redan härledde den. | Ja, byggt. Visa anläggningen direkt när kopplingen är entydig. | Fel kund, olika anläggningsuppgifter eller flera träffar ger inget automatiskt val. |
| Mätvärden från mejl, `ApproveForm` | Handläggaren jämför förslaget med originalfilen. | Nej för de första 20 mätsvaren och osäkra underlag. | Fel mätvärden kan hamna på fakturan. Inga kontroller av förslag eller original är ändrade. |
| Avvikande förbrukning, `ConsumptionReviews` | Handläggaren motiverar varför en avvikande förbrukning är riktig. | Nej utan ytterligare bevis. | En hög topp kan vara verklig eller bero på fel enhet. |
| Byte, sökning i `AnswerForm` | Efter sökning krävdes ett klick för att visa ett byte bland svarsalternativen. | Ja, byggt. Visa alternativet vid en fullständig sökning med en träff, ett eget byte och en svarsrad för Z04 eller Z05. | En unik sökträff bevisar inget om svaret. Inget svar förväljs. Handläggaren ser skillnader, väljer och bekräftar. |
| Första bytet, `FirstZ03Consent` | Ägaren väljer kund och avtal. | Nej. | Ägarens beslut kvarstår. |
| Kontrollera byte igen, `validateSupplierSwitchBeforeProcessingAction` | Rättningar kan ändra vilken mätpunkt, fullmakt eller vilket avtal som gäller. | En ny kontroll är möjlig efter en rättning. Ingen automatisk ändring av status här. | En kontroll kan ändra ärendet. Uppgifter som inte går ihop kräver utredning. |
| Fakturor, `approveAndSendReadyInvoicesAction` | Ägaren godkänner ett bestämt urval. | Nej. | Ändrat pris eller urval kräver ny granskning. |
| Avvisat fakturautkast, `VoidInvoiceDraftPanel` i del 2 | Ett avslag behöver styrkas och handläggaren anger skäl. | Nej. | Ett felmeddelande visar inte säkert om partnern tog emot fakturan. |
| Solkund, `KUNDKEDJA.sv.md` i del 8 | Inmatad el kräver separat ersättning. | Kundens stopp avgränsas redan i del 8. Ingen automatisk kvittning. | Förbrukning och inmatning kan ha olika avtal. |
| Manuellt avtal, `ManualCoreFields` | Efter val av mätpunkt kunde anläggningen fortfarande vara tom. | Ja, byggt. Fyll i den kopplade anläggningen om uppgifterna stämmer. | Inget val av mätpunkt, avtalsvillkor eller signering görs åt kunden. |
| Avtal från mall, `CreateFromOfferForm` | Samma dubbla val för kunden med flera anläggningar. | Ja, byggt. Samma formulärfält används för båda avtalstyperna. | Kundens önskade start och godkännande måste fortfarande hämtas från kunden. |
| Redigera befintligt avtal, `ContractForms` | Sparade uppgifter och nya val kan skilja sig åt. | Nej, ingen automatisk omkoppling här. | Ett annat avtal eller en signerad handling kan påverkas. |

## Kontroller

- `site-from-selected-point.test.ts` prövar kund och anläggning, saknade och dubbla träffar, byte av kund och rensning av val. Testet anropar formulärens händelsehanterare med simulerat React-tillstånd.
- `ratta-e-matvarden-mejl-vy.test.ts` renderar kundkortet och kontrollerar att en säker begäran syns som vald, att motstridiga underlag saknar förval och att mejl och databasbeslut uteblir.
- `grid-owner-answer-suggestion.test.ts` prövar egen och främmande träff, ofullständigt sökresultat, flera byten och flera rader. Webbläsarprovet i `gridOwnerAnswerBrowser.ts` kontrollerar även att inget svar är markerat. Provet kördes i lokal Chromium 158 på dator (1 440 px) och mobil (390 px) med syntetiska ärenden.
- Enbart syntetiska data lokalt. Inga riktiga utskick eller ändringar i drift.
