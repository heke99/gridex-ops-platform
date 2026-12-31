# Domar för spår S: avtal, fullmakt och signering

Underlag: 64 fall. 61 rättade, 1 finns inte, 2 väntar.
Inga frågor till ägaren är öppna. Proven ligger i `__tests__/`.

Migreringarna 20270120679700–679705 och 679708 måste köras före koden, 679708 efter paket A:s 679299. Annars nekar databasen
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
| PROD-152 | hög | RÄTTAD | Stoppen gäller vald anläggning eller mätpunkt, inte hela kunden. Ärendet utan val stoppar hela kunden. Samma regel gäller ånger: vald anläggning eller mätpunkt stoppar bara den, valt avtal bara det, och inget val stoppar hela kunden. Formuläret visar före sparandet om beslutet gäller hela kunden eller bara det valda. Prov: `s-decision-scope-form`, `customer-case-contract-scoped-stops`. Väljs en anläggning följer också rader med annan mätpunkt på den, och väljs en mätpunkt följer anläggningens rader utan mätpunkt. Händelsen visar vad som stoppades. Prov: `s-case-site-scope-and-retry`. |
| AVT-096 | hög | RÄTTAD | Bytets slag bestäms på ett ställe (`siteStartKind.ts`). Uppgifter som säger emot varandra går till granskning i stället för att bli inflytt eller byte på gissning. Prov: `normal-switch-explicit-start`, `ediel-verified-grid-owner-switch`. |
| PROD-90 | hög | RÄTTAD | Migrering 679700: varje startad leverans uppdaterar anläggning, mätpunkt och kundkort, oavsett jobb. Stängd anläggning öppnas inte. Prov: `s-supply-start-updates-card-sql`. |
| PROD-02 | hög | FINNS EJ | Knappen finns: `ContractForms.tsx` rad 947–965 har valet `supplier_termination_withdrawal`, och `logContractEventAction` leder till `registerSupplierTerminationWithdrawal`. Proven `ediel-t26-supplier-termination-action` och `r4456-supplier-termination-z08h-ui` täcker vägen. Bara den gamla funktionen `addCustomerContractEvent` saknar anropare. |
| AVT-001 | hög | RÄTTAD | Migrering 679701: en sparad text återanvänds bara om läge och versionsnamn också stämmer, och den publiceras när det begärs. Prov: `s-legal-versions-and-website-terms-sql`. |
| AVT-002 | hög | RÄTTAD | Samma migrering: samma text får finnas i två moduler, och ett utkast kan publiceras. Låsta versioner går fortfarande inte att ändra. Prov: `s-legal-versions-and-website-terms-sql`. |
| PROD-248 | hög | RÄTTAD | Samma orsak som AVT-001. Prov: `s-legal-versions-and-website-terms-sql`. |
| PROD-154 | hög | RÄTTAD | Godkännandet gäller bara den juridikprofil som visades. Ändras den däremellan nekas godkännandet. Prov: `s-legal-versions-and-website-terms-sql`, `platform-company-legal-profile-review`. |
| AVT-065 | hög | RÄTTAD | Fullmaktens PDF har ett inbäddat typsnitt som klarar till exempel Ł, Š och ı. Tecken som saknas i typsnittet stoppar med ett tydligt fel. Prov: `s-pdf-unicode-names`. |
| PROD-252 | hög | RÄTTAD | Signeringssidan visar bindningstid och uppsägningstid under priset, och säger till när uppgiften saknas. Prov: `s-sign-page-behaviour`. |
| AVT-043 | hög | RÄTTAD | Ett företag eller en förening får ingen länk som inte går att signera när fullmakt krävs. Personalen och kunden får veta att en behörig firmatecknare måste skriva under. Databasens spärr är oförändrad. Prov: `s-sign-page-behaviour`, `signature-poa-archive-recovery`, `s-customer-agreement-behaviour`. Ägaren har beslutat att företag ska kunna lämna fullmakt på nätet; det byggs på en egen gren efter spår S. |
| PROD-119 | hög | RÄTTAD | Samma orsak som AVT-043. |
| AVT-094 | hög | RÄTTAD | Tim- och kvartspris på webben kräver ett eget ja till risktexten, `consents.dynamic_price_consent`. Samtycket sparas före signeringen. Utan det svarar API:t 422 innan kunden skapas. Prov: `s-website-application-terms`, `r4456-website-early-start`. **Kvar utanför grenen:** ny API-version i dokumentationen och en ruta på bolagens webb. Tills dess nekas köpet tydligt i stället för att fastna. |
| PROD-153 | medel | RÄTTAD | Samma beslut som skickas två gånger ger ett ärende. Ett andra klick under pågående sparande får vänta och ser det på kundkortet. Avbryts sparandet står det i ärendet vad som återstår, och samma beslut kan göras klart utan dubbla händelser. Det är alltså ett omtag, inte en enda databastransaktion. Prov: `s-case-site-scope-and-retry`, `s-retry-and-review-sql`. |
| PROD-150 | medel | RÄTTAD | Beskedet om att bytet är stoppat skickas inte när ångern inte längre är möjlig. Prov: `customer-case-contract-scoped-stops`, `ediel-eu2026-855-z03c-customer-notice`. |
| PROD-237 | medel | RÄTTAD | Kan mätpunkterna inte läsas svarar kontrollen att den inte kunde göras. Bytena räknas inte som kritiska. Prov: `complete-lists`. |
| PROD-79 | medel | RÄTTAD | Jobbet svarar 207 med `customer_operation_partial_failure` och vilka steg som hade fel. Prov: `poa-mail-review-cron-isolation`. |
| PROD-03 | medel | RÄTTAD | Information som inte kunde startas sparas som en uppgift till handläggaren och görs om av nästa körning. Prov: `s-assigned-supply-delivery`. |
| AVT-054 | medel | RÄTTAD | Migrering 679703: ett nytt slutdatum ger en ny avisering. Samma datum ger ingen dubblett. Prov: `s-signing-evidence-sql`. |
| FL-03 | medel | RÄTTAD | Uppgiften stängs först när mejlet är skickat. Misslyckas utskicket öppnas den igen med orsak, och nästa försök får en egen nyckel. En retur efter stängning ger en ny uppgift. Prov: `s-assigned-supply-delivery`, `ediel-s3-anvisad-information`. |
| AVT-012 | medel | RÄTTAD | `actions.part-2.ts` skickar nu alla avgifter, uppsägningstiden och tillvalen till jämförelsen. Prov: `r4456-kundintag-produktion`, `s-customer-agreement-behaviour`. |
| AVT-038 | medel | RÄTTAD | Portalen visar spotpåslag och rörligt påslag på egna rader. Prov: `portal-contract-binding-end`. |
| AVT-020 | medel | RÄTTAD | Skälet och uppgiften om uppsägningsrätt sparas. En tom referens nekas. Prov: `s-signing-evidence-sql`, `s-customer-agreement-behaviour`, `customer-legal-flow-wiring`. |
| AVT-060 | medel | RÄTTAD | Rabatten visar hur länge den gäller. Prov: `s-customer-agreement-behaviour`. Sista säljdag visas inte som rabattens slutdatum. |
| AVT-049 | medel | RÄTTAD | Personalens val att ta bort alla tillval sparas. Katalogens tillval används bara när fältet saknas. Prov: `r4456-kundintag-produktion`. |
| AVT-005 | medel | RÄTTAD | Läget har inget förval, och åtgärden nekar när inget är valt. Prov: `s-customer-agreement-behaviour`. |
| AVT-007 | medel | RÄTTAD | Texten säger publicerad bara när raden är det. Prov: `s-customer-agreement-behaviour`. |
| AVT-008 | medel | RÄTTAD | Ett fel i revisionsloggen visas. Prov: `s-customer-agreement-behaviour`. |
| AVT-052 | medel | RÄTTAD | Tillägg har ingen egen länk, och den publika sidan visar dem inte som hela villkor. Prov: `s-customer-agreement-behaviour`. |
| AVT-062 | medel | RÄTTAD | Fullmaktens PDF visar anläggnings-ID och giltighetstid. Prov: `s-customer-agreement-behaviour`. |
| PROD-85 | medel | RÄTTAD | En fullmakt som inte längre gäller stoppar inte kvittot eller informationen om ångerrätt. Den bifogas inte och släpper inget byte. Andra fel stoppar som förut. Prov: `signed-contract-receipt-continuation`. |
| PROD-183 | medel | RÄTTAD | Bytesjobbet släpps först när både fullmakten och avtals-PDF:en är arkiverade. Prov: `s-signing-evidence-sql`. Ett avtal utan arkiverad PDF återhämtas även när kvittot har misslyckats, annars får personalen en uppgift. Prov: `signed-contract-receipt-continuation`. |
| AVT-085 | medel | RÄTTAD | Dokumentkortet visar manuella brev och säger till när historiken är avkortad. Prov: `s-customer-agreement-behaviour`. |
| AVT-087 | medel | VÄNTAR (API-version) | `contract_reference` på dokument ändrar det publika svaret. Förslag: lägg till fältet i `publicPortalDocument` i en ny version och beskriv det i dokumentationen i samma ändring. |
| AVT-099 | medel | RÄTTAD | `valid_to` är nu den tidigaste slutdagen, samma dag som statusen räknas på. Prov: `s-customer-agreement-behaviour`. `revoked_at` är ett nytt fält och väntar på nästa API-version. |
| AVT-024 | medel | RÄTTAD | Avtals-PDF:en använder samma typsnitt. Namn får inte längre frågetecken. Prov: `s-pdf-unicode-names`. |
| AVT-061 | medel | RÄTTAD | Bolagets namn, organisationsnummer och anläggningen fryses i fullmakten vid signeringen, och PDF:en använder dem. Äldre fullmakter ändras inte. Prov: `s-signing-evidence-sql`, `s-customer-agreement-behaviour`. |
| PROD-176 | medel | RÄTTAD | Beviset och avtalet räknas på samma underlag om bolaget. Prov: `s-signing-evidence-sql`, som visar skillnaden före migreringen. |
| PROD-177 | medel | RÄTTAD | Signeringstiden sparas inte längre som tid för PDF:ens skapande och kontroll. Prov: `signed-contract-receipt-continuation`. |
| PROD-159 | medel | RÄTTAD | Kunden ser direkt när avtalet inte kan signeras. Prov: `s-signing-evidence-sql`, `s-sign-page-behaviour`. |
| PROD-178 | medel | RÄTTAD | Länken skickas även för katalogavtal som sparas som utkast. Andra utkast skickas inte. Prov: `s-customer-agreement-behaviour`. |
| PROD-84 | medel | RÄTTAD | Lagkravssidan visar signerade avtal där bekräftelsen slutat försöka. Behörig personal kan försöka igen. Databasen prövar behörighet och bolag och loggar vem. Mejlet har samma nyckel, så kunden får det inte två gånger. Prov: `s-retry-and-review-sql`. |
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
| AVT-078 | låg | RÄTTAD | Bilagans kontrollsumma jämförs med arkivets när mejlet skickas. Prov: `poa-mail-review-outbox-worker`. |
| AVT-076 | låg | RÄTTAD | Ett köat mejl stoppas när ärendet är avslutat eller avbrutet. Prov: `s-customer-agreement-behaviour`. |
| AVT-077 | låg | RÄTTAD | Första utskicket kräver exakt en fullmakt som bilaga och uppföljningen ingen. Prov: `poa-mail-review-outbox-worker`. |
| AVT-081 | låg | RÄTTAD | Avsändaren prövas igen vid utskick. En avstängd, overifierad eller annat bolags brevlåda stoppar mejlet. Prov: `poa-mail-review-outbox-worker`. |
| AVT-083 | låg | RÄTTAD | Händelsen skrivs även i handelsflödet och fel loggas. Prov: `manual-supplier-information-request`. Loggraden har inget eget prov. |
| AVT-084 | låg | RÄTTAD | Försöket visar vem som granskade och när. Ett fel i loggningen visas för personalen. Prov: `s-retry-and-review-sql`. |
| PROD-13 | låg | RÄTTAD | Felet loggas på båda ställena. Inget eget prov för loggraden. |
| AVT-088 | låg | VÄNTAR (API-version) | Avtal, anläggning och ändamål i fullmaktslistan ändrar det publika svaret. Förslag: lägg till dem i `poaArchiveRead.ts` i nästa API-version. |
| PROD-251 | låg | RÄTTAD | En rotation som inte kunde sparas syns i svaret och i driftloggen. Prov: `signature-poa-archive-recovery`. Provet väntar nu in nästa försök, eftersom omtag har en paus. |
| PROD-175 | låg | RÄTTAD | Den signerade sidan har en länk till den arkiverade PDF:en. Den lämnas bara ut för ett signerat avtal med giltig länk. Prov: `s-sign-page-behaviour`. |
| AVT-032 | låg | RÄTTAD | Samtycket återanvänds bara för samma risktext, begäran och pris. Prov: `s-customer-agreement-behaviour`, `s-signing-evidence-sql`. |

## Skydd i djupled från bolagsprovet

`gridex_create_tenant_legal_override` och `gridex_review_company_legal_profile_v2` prövade inte
själva vem som ändrar ett bolags juridiska text. Inloggade och anonyma användare har inte rätt att
köra den första, enligt koordinatorns kontroll i produktion, så den gick bara att nå via serverns
tjänstekonto. Appen krävde redan plattformens administratör. Migrering 679704 lägger samma krav i
båda funktionerna.

Att publicera eller arkivera ett bolags egen lagtext (`gridex_publish_tenant_legal_override`,
`gridex_archive_draft_tenant_legal_override`) går i databasen bara via tjänstekontot. Appen
prövar vem som gör det. En kontroll även i databasen läggs i följdgrenen S2.

## Migreringar till vågens manifest

- `20270120679700_started_supply_updates_customer_card.sql`: `b2d0e5e811c8ae6f57e779da089349d7234fc8b8d636d9c531a33acbbe12dcde`
- `20270120679701_legal_version_publication_identity.sql`: `61efe1f57f9c27639bce636604861f8dd300ed894ace61df08c655065feebb77`
- `20270120679702_website_contract_terms_from_offer.sql`: `8a313c803d38a2a2a3155942d3bd2cc23ed14774ac26ba3a12ffd1df41654e06`
- `20270120679703_signing_evidence_and_legal_records.sql`: `c7d66b132d82bbcece33154c6dec22478fa97899fad52acea1b25d7944e865f2`
- `20270120679704_retry_and_review_evidence.sql`: `b00c7a0bce3457512bd017620c8f18cee759d250ee8f139a79b05361223dd592`
- `20270120679705_mixed_dynamic_price_consent.sql`: `8ea26c0f77149e1b5c6ab0397b96cc3e2c1e628bf797029d80039344555f954e`
- `20270120679708_withdrawal_verified_scope.sql`: `05c8cdfd74d7865635aee65ffa3eb274119d90b082c5fb4b210d5e2b030563b1`

## Krockar med paket A

Paket A:s inlämnade version a4a8c31fd är inslagen i grenen. Två prov krockade:
`normal-switch-explicit-start` och `r4456-new-principal-lifecycle`. Paket A:s innehåll är kvar.
Manifestet är paket A:s; spår S kontrollsummor står ovan.
Databasproven kör spår S migreringar ovanpå paket A:s.

Flera prov föll redan på basen, eftersom `signatureContact.ts` kräver `server-only`. De har fått
samma ersättning som övriga prov. Den ändrar ingen kontroll.

## Mixavtal och samtycke

Mixavtal kräver samma samtycke som timpris när den rörliga delen följer timme eller kvart.
Saknas uppgiften krävs samtycke, för mätningen hämtar då kvartsvärden. Ett manuellt mixavtal
måste därför ange månad, timme eller kvart, och valet sparas i avtalets prisbild. Regeln gäller
på webben, i signeringslänken, vid import, i personalens formulär och i databasen
(`20270120679705`). Prov: `s-mixed-price-consent-sql`, `s-website-application-terms`,
`s-sign-page-behaviour`, `s-dynamic-price-consent-collision`,
`signed-agreement-import-reconciliation`.

## Dubbelklick på ett kundbeslut

Sparas ett beslut utan mottagningstid två gånger samma dag blir det ett ärende, inte två.
Prov: `admin-customer-lifecycle-explicit-scope`.

### Rättat efter granskningen av c04365668

- Mixavtal från kundintaget sparar om den rörliga delen räknas per månad, timme eller kvart. Ett kundspecifikt
  mixavtal utan avtalsmall kräver ett eget val (kolumnen `mixad_del` i filimporten). Appen, signeringssidan och
  databasen läser avtalets prisbild, det låsta priset och avtalets kommersiella underlag. Finns timme eller kvart
  på något ställe, eller saknas uppgiften överallt, krävs samtycke. Prov: `s-intake-mixed-signing-sql`.
- Ångerns omfattning är lika i appen och databasen (`20270120679708`). Ett giltigt val som hör till kunden gäller
  bara den platsen, mätpunkten eller det avtalet. Saknat, ogiltigt eller främmande id gäller hela kunden.
  Prov: `s-withdrawal-verified-scope-sql`, `s-case-site-scope-and-retry`.
- `20270120679708` bygger på spår A:s `20270120679299` och körs efter den.

## S2: fullmakt från företag och föreningar (följdvågen)

Ägarens beslut: varje bolag hanterar kontrollen själv.

- Den som skriver under via länken anger namn och roll och intygar "Jag har rätt att skriva under för företaget".
  Intyget fryses i samma signerade underlag som avtalet och står i fullmaktens PDF.
- Bolaget väljer under lagkrav: "Godta undertecknarens intyg" (förval) eller "Vi kontrollerar behörigheten själva
  först". I det andra fallet får personalen en uppgift och bytet väntar. Personalen kan godkänna eller neka.
  Texten säger att bolaget ansvarar.
- Ansökan från webbplats tar emot roll och intyg. En sådan fullmakt väntar fortfarande på personalens kontroll av
  själva underskriften, som förut.
- Privatpersoner är oförändrade. Saknat intyg stoppas både i appen och i databasen.
- Arkivering av ett utkast till bolagets egna villkor kontrollerar nu i databasen vem som gör det (`20270120680561`).
- Filimportens kolumn `mixad_del` tar emot månad, timme och kvart. Felet nämner kolumnen.

Prov: `s-company-signer-sql`, `s-company-signer-panel`, `s-sign-page-behaviour`,
`website-poa-signer-verification`, `s-legal-override-actor-sql`, `s-intake-mixed-signing-sql`.

Kvar: fälten `signerRole` och `signerAuthorityConfirmed` ska in i nästa version av webbens API-dokument.
Version 2026-12-29.1 är låst och har inte ändrats.

Kontrollsummor till följdvågens manifest:

- `20270120680560_company_power_of_attorney_signer.sql`: `cd72fcfb481796d7ecd79b30ba0885509955f900845f1e6b47ddbdf309440ecc`
- `20270120680561_legal_override_actor_check.sql`: `f6343c83d8266bc5e889820fd156ac870e98c6ce2f7ad34fdb96ff5fb5f2128e`

`20270120680561` stänger den gamla funktionen för arkivering. Kör migreringarna och driftsätt koden direkt efter.
