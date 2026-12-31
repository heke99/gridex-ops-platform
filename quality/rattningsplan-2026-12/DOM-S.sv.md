# Domar för spår S: avtal, fullmakt och signering

Underlag: 64 fall. 50 rättade, 1 finns inte, 13 väntar.
Två frågor till ägaren står längst ner. Proven ligger i `__tests__/`.

Migreringarna 20270120679700–679703 måste köras före koden. Annars nekar databasen
de nya uppgifterna i samtycken och villkorsändringar.

## Provläge

Proven för de ändrade delarna går igenom, även databasproven ovanpå paket A:s migreringar
a4a8c31fd. Spår S lägger inte till någon direkt databasfråga med full behörighet.

Kvar som fel, lika på paket A utan spår S: fyra prov av 44 i `r4456-new-principal-lifecycle`.
Signeringslänken till den digitala kunden får läget "behöver granskas" i stället för skickad,
och tre prov efter det bygger på samma kund. `production-price-model-admin` har ett fel som
handlar om kvittots `order_terms`. Även det felet finns på paket A utan spår S.
Typkontrollens fel ligger i `app/admin/manual-requests/page.tsx` och
`lib/inbound-mail/manualMailReviewQueue.ts`, som spår S inte ändrar.

## Domar

| Fall | Allvar | Dom | Bevis eller förslag |
| --- | --- | --- | --- |
| AVT-037 | hög | RÄTTAD | Migrering 679702 tar bindningstid och uppsägningstid från det valda priset och nekar avvikande värden. API:t svarar 422 `contract_terms_differ_from_offer` innan kunden skapas. PDF:en läser tiderna från avtalet. Prov: `s-legal-versions-and-website-terms-sql`, `s-website-application-terms`. |
| PROD-152 | hög | RÄTTAD | Stoppen gäller vald anläggning eller mätpunkt, inte hela kunden. Ärendet utan val stoppar som förut. Prov: `customer-case-contract-scoped-stops`. |
| AVT-096 | hög | RÄTTAD | Bytets slag bestäms på ett ställe (`siteStartKind.ts`). Uppgifter som säger emot varandra går till granskning i stället för att bli inflytt eller byte på gissning. Prov: `normal-switch-explicit-start`, `ediel-verified-grid-owner-switch`. |
| PROD-90 | hög | RÄTTAD | Migrering 679700: varje startad leverans uppdaterar anläggning, mätpunkt och kundkort, oavsett jobb. Stängd anläggning öppnas inte. Prov: `s-supply-start-updates-card-sql`. |
| PROD-02 | hög | FINNS EJ | Knappen finns: `ContractForms.tsx` rad 947–965 har valet `supplier_termination_withdrawal`, och `logContractEventAction` leder till `registerSupplierTerminationWithdrawal`. Proven `ediel-t26-supplier-termination-action` och `r4456-supplier-termination-z08h-ui` täcker vägen. Bara den gamla funktionen `addCustomerContractEvent` saknar anropare. |
| AVT-001 | hög | RÄTTAD | Migrering 679701: en sparad text återanvänds bara om läge och versionsnamn också stämmer, och den publiceras när det begärs. Prov: `s-legal-versions-and-website-terms-sql`. |
| AVT-002 | hög | RÄTTAD | Samma migrering: samma text får finnas i två moduler, och ett utkast kan publiceras. Låsta versioner går fortfarande inte att ändra. Prov: `s-legal-versions-and-website-terms-sql`. |
| PROD-248 | hög | RÄTTAD | Samma orsak som AVT-001. Prov: `s-legal-versions-and-website-terms-sql`. |
| PROD-154 | hög | RÄTTAD | Godkännandet gäller bara den juridikprofil som visades. Ändras den däremellan nekas godkännandet. Prov: `s-legal-versions-and-website-terms-sql`, `platform-company-legal-profile-review`. |
| AVT-065 | hög | RÄTTAD | Fullmaktens PDF har ett inbäddat typsnitt som klarar till exempel Ł, Š och ı. Tecken som saknas i typsnittet stoppar med ett tydligt fel. Prov: `s-pdf-unicode-names`. |
| PROD-252 | hög | RÄTTAD | Signeringssidan visar bindningstid och uppsägningstid under priset, och säger till när uppgiften saknas. Prov: `s-sign-page-behaviour`. |
| AVT-043 | hög | RÄTTAD | Ett företag eller en förening får ingen länk som inte går att signera när fullmakt krävs. Personalen och kunden får veta att en behörig firmatecknare måste skriva under. Databasens spärr är oförändrad. Prov: `s-sign-page-behaviour`, `signature-poa-archive-recovery`, `s-customer-agreement-behaviour`. Se ägarbeslut 1. |
| PROD-119 | hög | RÄTTAD | Samma orsak som AVT-043. |
| AVT-094 | hög | RÄTTAD | Tim- och kvartspris på webben kräver ett eget ja till risktexten, `consents.dynamic_price_consent`. Samtycket sparas före signeringen. Utan det svarar API:t 422 innan kunden skapas. Prov: `s-website-application-terms`, `r4456-website-early-start`. **Kvar utanför grenen:** ny API-version i dokumentationen och en ruta på bolagens webb. Tills dess nekas köpet tydligt i stället för att fastna. Se ägarbeslut 2. |
| PROD-153 | medel | VÄNTAR W | `lib/customer-cases/db.ts` ägs av W. Förslag: en databasfunktion som skapar ärendet och sparar alla stopp i samma transaktion, med en nyckel från formuläret som gör dubbelklick ofarligt. Ånger på avtal har redan en sådan väg att följa. |
| PROD-150 | medel | RÄTTAD | Beskedet om att bytet är stoppat skickas inte när ångern inte längre är möjlig. Prov: `customer-case-contract-scoped-stops`, `ediel-eu2026-855-z03c-customer-notice`. |
| PROD-237 | medel | VÄNTAR V | `lib/ops/reconciliation.ts` ägs av V. Förslag: när mätpunkterna inte kan läsas ska kontrollen svara att den inte kunde göras, i stället för att räkna alla byten som kritiska. |
| PROD-79 | medel | RÄTTAD | Jobbet svarar 207 med `customer_operation_partial_failure` och vilka steg som hade fel. Prov: `poa-mail-review-cron-isolation`. |
| PROD-03 | medel | VÄNTAR (annan session) | `lib/ediel/flows` ägs av en annan session. Förslag: ersätt `.catch` som bara varnar med ett sparat jobb som körs om, och en uppgift till handläggaren när försöken är slut. |
| AVT-054 | medel | RÄTTAD | Migrering 679703: ett nytt slutdatum ger en ny avisering. Samma datum ger ingen dubblett. Prov: `s-signing-evidence-sql`. |
| FL-03 | medel | VÄNTAR F | `assignedSupplyInformation.ts` ägs av F. Förslag: stäng uppgiften först när utskicket är bekräftat levererat, och öppna den igen med orsak när utskicket misslyckas. |
| AVT-012 | medel | VÄNTAR V | Jämförelsen i `pricingValidation.ts` är klar och täcker start-, administrations-, bryt- och grön avgift, uppsägningstid och tillval (prov: `s-customer-agreement-behaviour`). `actions.part-2.ts` ägs av V och måste skicka `startFeeSek`, `adminFeeSek`, `breakFeeSek`, `greenFeeValue`, `noticeMonths` och `optionalFeeLines` till `catalogPricesOverridden`. Felet är kvar tills det är gjort. |
| AVT-038 | medel | RÄTTAD | Portalen visar spotpåslag och rörligt påslag på egna rader. Prov: `portal-contract-binding-end`. |
| AVT-020 | medel | RÄTTAD | Skälet och uppgiften om uppsägningsrätt sparas. En tom referens nekas. Prov: `s-signing-evidence-sql`, `s-customer-agreement-behaviour`, `customer-legal-flow-wiring`. |
| AVT-060 | medel | RÄTTAD | Rabatten visar hur länge den gäller. Prov: `s-customer-agreement-behaviour`. |
| AVT-049 | medel | VÄNTAR V | `actions.part-2.ts` ägs av V. `parseOptionalFeeLines` ger tom lista både när fältet saknas och när personalen tagit bort alla tillval. Förslag: skicka `null` när fältet saknas och tom lista när allt är borttaget, och använd katalogens tillval bara vid `null`. |
| AVT-005 | medel | RÄTTAD | Läget har inget förval, och åtgärden nekar när inget är valt. Prov: `s-customer-agreement-behaviour`. |
| AVT-007 | medel | RÄTTAD | Texten säger publicerad bara när raden är det. Prov: `s-customer-agreement-behaviour`. |
| AVT-008 | medel | RÄTTAD | Ett fel i revisionsloggen visas. Prov: `s-customer-agreement-behaviour`. |
| AVT-052 | medel | RÄTTAD | Tillägg har ingen egen länk, och den publika sidan visar dem inte som hela villkor. Prov: `s-customer-agreement-behaviour`. |
| AVT-062 | medel | RÄTTAD | Fullmaktens PDF visar anläggnings-ID och giltighetstid. Prov: `s-customer-agreement-behaviour`. |
| PROD-85 | medel | RÄTTAD | En fullmakt som inte längre gäller stoppar inte kvittot eller informationen om ångerrätt. Den bifogas inte och släpper inget byte. Andra fel stoppar som förut. Prov: `signed-contract-receipt-continuation`. |
| PROD-183 | medel | RÄTTAD | Bytesjobbet släpps först när både fullmakten och avtals-PDF:en är arkiverade. Prov: `s-signing-evidence-sql`. |
| AVT-085 | medel | RÄTTAD | Dokumentkortet visar manuella brev och säger till när historiken är avkortad. Prov: `s-customer-agreement-behaviour`. |
| AVT-087 | medel | VÄNTAR (API-version) | `contract_reference` på dokument ändrar det publika svaret. Förslag: lägg till fältet i `publicPortalDocument` i en ny version och beskriv det i dokumentationen i samma ändring. |
| AVT-099 | medel | RÄTTAD | `valid_to` är nu den tidigaste slutdagen, samma dag som statusen räknas på. Prov: `s-customer-agreement-behaviour`. `revoked_at` är ett nytt fält och väntar på nästa API-version. |
| AVT-024 | medel | RÄTTAD | Avtals-PDF:en använder samma typsnitt. Namn får inte längre frågetecken. Prov: `s-pdf-unicode-names`. |
| AVT-061 | medel | RÄTTAD | Bolagets namn, organisationsnummer och anläggningen fryses i fullmakten vid signeringen, och PDF:en använder dem. Äldre fullmakter ändras inte. Prov: `s-signing-evidence-sql`, `s-customer-agreement-behaviour`. |
| PROD-176 | medel | RÄTTAD | Beviset och avtalet räknas på samma underlag om bolaget. Prov: `s-signing-evidence-sql`, som visar skillnaden före migreringen. |
| PROD-177 | medel | RÄTTAD | Signeringstiden sparas inte längre som tid för PDF:ens skapande och kontroll. Prov: `signed-contract-receipt-continuation`. |
| PROD-159 | medel | RÄTTAD | Kunden ser direkt när avtalet inte kan signeras. Prov: `s-signing-evidence-sql`, `s-sign-page-behaviour`. |
| PROD-178 | medel | RÄTTAD | Länken skickas även för katalogavtal som sparas som utkast. Andra utkast skickas inte. Prov: `s-customer-agreement-behaviour`. |
| PROD-84 | medel | VÄNTAR W | `confirmationDelivery.ts` ägs av W. Förslag: en loggad funktion som sätter `failed` till `pending` med noll försök, för behörig personal, och en knapp på avtalet. Samma nyckel för mejlet hindrar dubblett. |
| AVT-033 | medel | RÄTTAD | Samtycket stängs när länken återkallas. Prov: `s-signing-evidence-sql`. |
| AVT-044 | medel | RÄTTAD | En avböjd fullmakt står inte som villkor i PDF och mejl. PDF:en säger att ingen fullmakt lämnades. Prov: `signed-contract-receipt-continuation`. |
| PROD-180 | medel | RÄTTAD | Samma orsak som AVT-044. |
| AVT-010 | låg | RÄTTAD | Alla prisrader säger exkl. moms. Prov: `s-customer-agreement-behaviour`. |
| AVT-048 | låg | RÄTTAD | Ett tomt belopp blir ingen rad. En riktig nolla visas. Prov: `s-customer-agreement-behaviour`. |
| AVT-050 | låg | RÄTTAD | Länken går till rätt avsnitt och Publicera visas bara för utkast. Prov: `platform-company-legal-profile-review`. |
| AVT-098 | låg | RÄTTAD | Rätt fullmakt väljs i databasen före gränsen på 20 rader. Prov: `ediel-verified-grid-owner-switch`. |
| PROD-219 | låg | RÄTTAD | Ett aktivt avtal visar att leveransen är igång i stället för Behöver åtgärd. Prov: `s-customer-agreement-behaviour`. |
| AVT-068 | låg | RÄTTAD | Att läsa fullmakten i admin skriver ingenting. Saknas PDF:en svarar sidan 409, och personalen skapar den med en loggad knapp. Prov: `poa-storage-and-access`, `s-customer-agreement-behaviour`. |
| AVT-069 | låg | RÄTTAD | Avtrycket följer med när beviset kompletteras, men bara om det stämde innan. Prov: `s-customer-agreement-behaviour`. |
| AVT-078 | låg | VÄNTAR W | Samma fil. Förslag: räkna sha256 på bilagan vid sändning och jämför med arkivets värde. |
| AVT-076 | låg | RÄTTAD | Ett köat mejl stoppas när ärendet är avslutat eller avbrutet. Prov: `s-customer-agreement-behaviour`. |
| AVT-077 | låg | VÄNTAR W | `manualEmailOutbox.ts` ägs av W. Förslag: första utskicket kräver exakt en fullmakt som bilaga, uppföljningen noll. |
| AVT-081 | låg | VÄNTAR W | Samma fil. Förslag: läs brevlådan igen vid sändning och stoppa om den är avstängd eller inte verifierad. |
| AVT-083 | låg | RÄTTAD | Händelsen skrivs även i handelsflödet och fel loggas. Prov: `manual-supplier-information-request`. Loggraden har inget eget prov. |
| AVT-084 | låg | VÄNTAR W | Samma fil. Förslag: spara vem som godkände omkörningen tillsammans med försöket. |
| PROD-13 | låg | RÄTTAD | Felet loggas på båda ställena. Inget eget prov för loggraden. |
| AVT-088 | låg | VÄNTAR (API-version) | Avtal, anläggning och ändamål i fullmaktslistan ändrar det publika svaret. Förslag: lägg till dem i `poaArchiveRead.ts` i nästa API-version. |
| PROD-251 | låg | RÄTTAD | En rotation som inte kunde sparas syns i svaret och i driftloggen. Prov: `signature-poa-archive-recovery`. |
| PROD-175 | låg | RÄTTAD | Den signerade sidan har en länk till den arkiverade PDF:en. Den lämnas bara ut för ett signerat avtal med giltig länk. Prov: `s-sign-page-behaviour`. |
| AVT-032 | låg | RÄTTAD | Samtycket återanvänds bara för samma risktext, begäran och pris. Prov: `s-customer-agreement-behaviour`, `s-signing-evidence-sql`. |

## Migreringar till vågens manifest

- `20270120679700_started_supply_updates_customer_card.sql`: `b2d0e5e811c8ae6f57e779da089349d7234fc8b8d636d9c531a33acbbe12dcde`
- `20270120679701_legal_version_publication_identity.sql`: `61efe1f57f9c27639bce636604861f8dd300ed894ace61df08c655065feebb77`
- `20270120679702_website_contract_terms_from_offer.sql`: `8a313c803d38a2a2a3155942d3bd2cc23ed14774ac26ba3a12ffd1df41654e06`
- `20270120679703_signing_evidence_and_legal_records.sql`: `c7d66b132d82bbcece33154c6dec22478fa97899fad52acea1b25d7944e865f2`

## Krockar med paket A

Paket A:s inlämnade version a4a8c31fd är inslagen i grenen. Två prov krockade:
`normal-switch-explicit-start` och `r4456-new-principal-lifecycle`. Paket A:s innehåll är kvar.
Manifestet är paket A:s; spår S kontrollsummor står ovan.
Databasproven kör spår S migreringar ovanpå paket A:s.

Flera prov föll redan på basen, eftersom `signatureContact.ts` kräver `server-only`. De har fått
samma ersättning som övriga prov. Den ändrar ingen kontroll.

Till V: den gamla åtgärden för juridikprofilen i `company-profile-actions.ts` saknar
kontrollvärdet och nekas alltid. Den kan tas bort.

## ÄGARBESLUT

1. **Ska företag kunna lämna fullmakt på nätet?** I dag går det inte, eftersom ingen kontrollerar
   firmatecknaren. Förslag: låt det vara så nu. Bygg senare en kontroll mot Bolagsverket före
   signeringen.
2. **Ska mixavtal kräva samma samtycke som timpris?** De har en rörlig del men räknas inte som
   tim- eller kvartspris i dag. Förslag: kräv samtycke när den rörliga delen följer tim- eller
   kvartspriset.
