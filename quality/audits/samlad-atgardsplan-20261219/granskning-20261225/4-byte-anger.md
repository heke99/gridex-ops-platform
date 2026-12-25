# Granskning 4: byte och ånger

Läst: main 5eb5f351fe (`bas-main`) och vår gren 60690029a5 (`granska`). Inget ändrat. Fyra små testfiler körda: main 9 av 9 gröna, vår gren 42 av 42. Resten är läst i koden, inte provat mot en databas. Sökvägar räknas från respektive träd under `/home/user/gridex-ops-platform/.claude/worktrees/`.

## Kort svar

- **Startdatum, omräkning och omförsök:** main har löst det. Behåll main och lägg till några av våra delar.
- **Ånger:** main har inte löst det. Vår del behövs.
- **Ångerfristen vid start:** de två lösningarna säger emot varandra och får inte ligga i samma system.
- **Ediel-hindren 1, 2, 7 och provkörningen är lösta i mains kod.** 5 är delvis löst. 3, 4 och 6 finns kvar.
- **Migreringarna går inte att slå ihop som de är.**

## 1. Det som fungerar

**Main**
- Startdatumet tas från det signerade avtalet. "Snarast möjligt" räknas om. Ett fast datum som passerat ger en uppgift till personalen (`lib/operations/switchStartIntent.ts`, `retrySwitchStart.ts`, migrering 20270120540090).
- Ett köat byte låses och kan återupptas (`prepareQueuedSwitch.ts`). Rätt avtal och fullmakt prövas per byte (`switchRequestReadiness.ts`).
- Underlag och miljö prövas innan utskicket skapas (`lib/ediel/production/switchBasisPreflight.ts`, `lib/ediel/flows/switchEnvironment.ts`). Okänt läge blir aldrig produktion, och ett pausat bolag stoppas med skäl.
- En Z01 som nätägaren avvisat sänds om först när en person har begärt det (`lib/onboarding/rejectedZ01.ts`).
- Kundens begäran om tidig start sparas oföränderligt med version och text (20270120499001).
- Bindning hos gammal leverantör är information, inte stopp.

**Vår gren**
- Kunden kan ångra i portalen, via länk utan inloggning och genom personalen. Kvitto skickas med e-post.
- Sen ånger nekas automatiskt bara om full information kan bevisas eller efter ett år (`lib/customer-legal/withdrawalRequests.ts`).
- Personalens beslut avslutar avtalet, stoppar bytet, återkallar fullmakten och hanterar ersättning och faktura (20261231992000, 982000, 999720).
- Bytesjobbet fortsätter när nätägaren har svarat (`facilityResponseOrchestrator.ts:45`, `resumeParkedSwitchJob`).

## 2. Fynd

### P0-1. Ånger i portalen stoppar inte bytet (main)
- **Var:** `lib/customer-legal/portalWithdrawal.ts:41-46` skriver bara en rad i `customer_legal_records`. Bytesspärren `lib/operations/switchLifecycleBlocks.ts` läser bara `customer_lifecycle_decisions` och `customer_operation_tasks`. Migrering 20261212510000 har ingen utlösare som skapar ärende, uppgift eller stopp för `withdrawal_request`, och ingen senare migrering gör det.
- **Vad händer:** kunden ser att ångern är mottagen. Bytet anmäls ändå, eller fortsätter om det redan är anmält. Jag hittar ingen sida eller lista där personalen ser raden; bara revisionsloggen får den. Koden säger att personalen fattar beslutet i det befintliga ångerflödet, men inget leder dit.
- **Regel:** lag 2005:59 2 kap. 10 § (läst i källan).
- **Rättning:** använd vår väg (`submitPortalWithdrawalRequest`, 20261231100000 och 873000). Flytta öppna `withdrawal_request`-rader från main till ärenden i en ny migrering.

### P0-2. Migreringarna krockar (båda tillsammans)
Fjorton SQL-funktioner ändras på båda håll. Våra filer har lägre tidsstämpel än flera av mains.
- **Ny databas:** våra körs först. Då stoppar mains kontroll av föregångaren. Två säkert belagda fall:
  - `gridex_materialize_company_operational_routes`: vår 20261231992200 ersätter den, mains 20270102203000 kräver en bestämd kontrollsumma och ger annars `ediel_materialize_routes_prerequisite_changed`.
  - `gridex_finalize_admin_imported_signed_agreement_v1`: vår 20261231985200 mot mains 20270120639001.
- **Databas där main redan är körd:** main har bytt namn på signeringsfunktionen och lagt en ny ovanpå (20270101100000:317). Vår 20261231771000 kräver den gamla kontrollsumman och stoppar.
- **Övriga som rör området:** `gridex_register_customer_lifecycle_decision_v1`, `gridex_transfer_metering_point_customer_v1`, `gridex_enforce_customer_contract_chain_v1`, `gridex_portal_consumption_authority_v1`, `gridex_store_billing_underlay`, `gridex_set_metering_billing_gate` och `gridex_issue_single_invoice_credit_v1`.
- **Rättning:** ge våra migreringar nya nummer efter 20270120640001 och skriv om dem mot mains nuvarande funktioner. Prova både ny databas och uppgradering.

### P0-3. Motstridigt om ångerfristen vid start (båda tillsammans)
- **Main:** varnar bara. `WITHDRAWAL_REVIEW_BLOCKS = false` (`lib/customer-operations/switchReadiness.ts:26-27`), och rutan säger att varningen inte stoppar bytet.
- **Vår:** nekar eller flyttar datumet (`lib/customer-operations/supplyStartWithdrawalHold.ts`).
- **Efter sammanslagning:**
  - Kunden kan få två kryssrutor. Main sparar valet i `early_start_requests`, vi i `customer_contract_evidence`. Ingen läser den andras, så vårt stopp ligger kvar fast kunden begärt tidig start.
  - Flyttar vi ett fast datum stämmer bytet inte med avtalet. Main svarar `switch_start_date_invalid` (`switchReadiness.ts:293-299`, `switchRequestReadiness.ts:119-122`).
- **Rättning:** ett lager och ett beteende. Se avsnitt 3 och beslut 1.

### P1-1. Ingen ångerfunktion utan inloggning och inget e-postkvitto (main)
- **Var:** ångerknappen finns bara i `app/portal/avtal/page.tsx` för kontots ägare. Den som signerat via länk utan portalkonto har ingen. Kvittot visas bara på skärmen.
- **Regel:** 2 kap. 10 a § (läst i källan): lättillgänglig ångerfunktion under hela fristen när avtalet ingås via ett onlinegränssnitt, bekräftelse av kunden och mottagningsbevis utan dröjsmål.
- **Dessutom:** ett klick registrerar ångern direkt, utan bekräftelsesteg. Saknas `withdrawal_deadline_at` visas ingen knapp alls.
- **Rättning:** behåll vår `app/sign/anger/[token]` och vårt kvittomejl.

### P1-2. Sen ånger nekas utan bevis på information (main)
- **Var:** `app/admin/customers/[id]/actions.part-4.ts:680` och framåt skickar inte med när informationen gavs. `lib/customer-cases/engine.ts:77-86` räknar då från avtalsdagen. Är Z03 sänt och fristen passerad blir det `cannot_stop_switch`: inget återtag förbereds, och `lib/customer-cases/db.ts:278-283` skickar kunden beskedet att bytet inte kunde annulleras i stället för ett ångerkvitto.
- **Regel:** 2 kap. 12 § (läst i källan): fristen börjar inte löpa förrän kunden fått informationen, men rätten upphör senast ett år efter ordinarie frist. Strider också mot ägarbeslutet.
- **Rättning:** vår prövning med `gridex_withdrawal_information_proof_v1`.

### P1-3. Återtaget sänds inte av sig självt (båda)
- **Var:** ånger efter anmälan ger status `cancellation_requested` (`switchLifecycleBlocks.ts:110-128`). Z03C skapas först när någon förbereder utskicket (`app/admin/operations/switches/prepare-outbound-action.ts:63`). Jag hittar inget jobb som gör det.
- **Vad händer:** missar personalen texten "Skicka annulleringen till nätägaren" går bytet igenom. Main räknar sista återtagsdag som start minus fyra dagar (`switchWithdrawal.ts:54`).
- **Rättning:** när ångern gäller, köa återtaget automatiskt med mains `prepareAndQueueSwitchCancellation`. Går det inte: en brådskande uppgift med sista dag. Själva sändningen: **till Ediel-sessionen**.

### P1-4. Vår grens återtagsbygge är äldre än mains (vår)
- **Var:** `lib/customer-cases/engine.ts:74-271` bygger Z03C av kunduppgifter och kan sätta `UNKNOWN` som mätpunkt. Main tillåter bara ett utkast som är bundet till originalet.
- **Rättning:** mains `engine.ts` ska vinna helt.

### P1-5. Kundtjänst och sälj får inte starta byten (main)
- **Var:** rollprofilen 20261202170200 ger inte `switching.write` till `customer_service_manager`, `customer_service_agent` eller `sales_manager`.
- **Regel:** ägarbeslutet om roller.
- **Rättning:** behåll vår 20261231986000, med nytt nummer.

### P1-6. Enskild firma behandlas inte som konsument (main)
- **Var:** `switchWithdrawal.ts:19-20` ger ingen varning för kundtypen företag när sista ångerdag saknas. `gridex_record_early_start_v1` godtar bara `customer_type='private'` (20270120499001:71). En enskild firma kan alltså inte begära tidig start.
- **Regel:** ägarbeslutet. Lagens definition är en fysisk person som handlar huvudsakligen utanför näringsverksamhet (läst i källan), så ägarens regel går längre än lagen.
- **Rättning:** använd vår `customerWithdrawalRight` på båda ställena.

### P1-7. Bytet fortsätter inte alltid efter nätägarens svar (main)
- **Var:** mains `facilityResponseOrchestrator.ts` skapar bytet men väcker inte det parkerade bytesjobbet. Vår gör det (`:45` och `:142`).
- **Osäkert:** main kan fånga upp det i nästa körning. Prova före rättning.

### P1-8. Byte eller inflytt gissas (main)
- **Var:** `supplierSwitchOrchestration.ts:703`: finns ett inflyttningsdatum blir det inflytt (Z03LK), annars byte.
- **Vad händer:** en kund som bara byter, men har ett gammalt inflyttningsdatum, anmäls fel.
- **Rättning:** behåll vår `lib/operations/supplyStartType.ts`.

### P1-9. Ett skickat byte kan se köat ut igen (main)
- **Var:** `supplierSwitchOrchestration.ts:571-577` skiljer inte på skickat och oskickat vid omkontroll.
- **Rättning:** behåll vår regel att ett skickat byte aldrig går tillbaka till kö.

### P2
- **Fel på engelska eller blandat språk** i `app/admin/customers/[id]/switch-create-actions.ts` (main), till exempel "Customer ID eller site ID saknas".
- **Paus visas som nätägarens avslag** i `supplierSwitchScheduler.ts` (main). Vår skiljer dem åt.
- **Kvarlämnat testutskick:** `lib/ediel/flows/shared.ts` (main) stoppar nu högt med `switch_outbound_owned_operation_required`. Ett bolag som gått från test till produktion fastnar där. Vår `leftoverTestOutbound.ts` löser det.
- **Misslyckad start:** main ger `supplier_switch_queue_commit_unconfirmed` utan väg vidare. Vår återupptar nyckeln.
- **Gammal kod hos oss:** `submitPortalWithdrawal` i `lib/customer-legal/portalWithdrawal.ts:333-403` används inte av portalen och bör tas bort.
- **Knappen "Signera avtal"** (main) ska enligt ägaren heta "Teckna elavtal med betalningsskyldighet".

## 3. Vem bör vinna

| Funktion | Bör vinna | Varför |
|---|---|---|
| Startdatum, omräkning, omförsök, lås | Main | Komplett och bundet till avtalet |
| Exakt avtal och fullmakt per byte | Main | Strängare |
| Miljö och underlag före Z03 | Main | Vår `switchEnvironment.ts` dubblerar. Behåll av `switchSendBasis.ts` bara det main saknar |
| Lager för tidig start | Main | Version, text och oföränderligt bevis. Utöka till enskild firma och ta bort vår kryssruta |
| Ånger, ångersida, kvitto, sen ånger | Vår | Main saknar det |
| Personalens ångerbeslut, ersättning, faktura | Vår | Main saknar beslut om ersättning |
| Bygge av återtag (Z03C) | Main | Bundet till originalet |
| Omförsök av avvisad Z01 | Main | Vår gren saknar det |
| Saknat nätområde eller elområde, personalens val av nätägare | Vår | Fyller i utan att skriva över personalens val |
| Kundövergripande fullmakt, låst fullmaktsfil | Vår | Ägarbeslut |
| Automatisk omprövning av stoppade byten | Vår | Anpassa till mains koder så att två jobb inte släpper samma byte |
| Leverans hos oss redan, annan kund på anläggningen | Vår | Main saknar det |
| Roller | Vår | Ägarbeslut |
| Vägar och sändlås (vår 992200) | Main | Ersatt av mains driftsättning. Behåll bara det som ännu saknas |

## 4. Ediel-hindren i dagens main

| Nr | Läge | Belägg |
|---|---|---|
| 1. Vägen kunde aldrig godkännas | **Löst** | `routeProfileProductionReadiness.ts:392` har `!input.approveProduction` |
| 2. Första sändningen gick runt i cirkel | **Löst på annat sätt** | Provkörningen kräver inget sparat meddelande (20261231881000). Låset stoppar fortfarande före drift, vilket är rätt |
| Provkörningssteget | **Löst** | `app/admin/platform/go-live/approval-actions.ts:89-105`: provkörning och aktivering i samma steg, bara superadmin |
| 3. Väg skapas som Z01, kopia av låset | **Kvar** | `routeMaterializer.ts:130` och kopian i `metadataPayload` runt rad 433 |
| 4. Fel referens i översikten | **Kvar**, liten | `platformGoLive.ts:213-227` känner bara `PRODAT` |
| 5. Tyst testmiljö | **Löst för bytet** | `prodatSwitch.ts:153` avgör miljön på servern. `compatAdapter.ts:656` har kvar `?? 'test'` |
| 6. Kvitto från varje nätägare | **Kvar** | `networkRegistrySource.ts` kräver PDF och granskning |
| 7. E2SE7A från 2027-04-01 | **Löst i koden** | 20270120510000 och 20270120625001. Jag har inte provat 1–14 april |

Punkt 3, 4, 5 (resten) och 6: **till Ediel-sessionen**.

**Återstår för ett skarpt byte**
1. Mains migreringar körda i rätt databas. Jag har inte kontrollerat vilka som är körda.
2. Aktörstest godkänt i Edielportalen och godkänt av superadmin här.
3. Plattformsbevisen TGT och återställningsprov registrerade.
4. Bolaget satt i drift av superadmin.
5. Vägen till nätägaren godkänd, med giltigt certifikat.
6. Underlag för balansansvarig, mätmetod och nätägare (punkt 6) för den aktuella anläggningen.
7. Signerat avtal, fullmakt, anläggnings-ID, nätägare, nätområde och elområde. Saknas ID räcker adressen för att fråga nätägaren, men main skapar inte bytet förrän svaret finns.
8. P0-1 till P0-3 rättade. Annars kan en ångrad kund bytas ändå.

## 5. Beslut för ägaren

1. **Start inom ångerfristen utan kundens begäran: stoppa eller varna?** Ägarlinjen i main säger varna, vår plan säger flytta. Lagen (2 kap. 15 §, läst i källan) ger rätt till ersättning för levererad el bara om kunden uttryckligen begärt tidig start. Jag såg inget förbud mot att starta. **Förslag:** "snarast möjligt" väljer automatiskt första dag efter fristen om begäran saknas. Vid ett fast datum: stopp tills kunden begär tidig start eller väljer nytt datum. Kostnaden är upp till två veckors senare start.
2. **Ska återtaget sändas automatiskt när ångern gäller?** Förslag: ja, eftersom tiden är kort.
3. **Får Edielportalens registerfil ersätta kvitto från varje nätägare?** Beslutas med Ediel-sessionen.

## 6. Lagkällor

- [Lag 2005:59](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-200559-om-distansavtal-och-avtal-utanfor_sfs-2005-59/), 1 kap. 2 §, 2 kap. 2, 10, 10 a, 12, 14 och 15 §§: läst via hämtad sammanfattning av sidan, inte ordagrant.
- [SFS 2026:1281](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-20261281-om-andring-i-ellagen-19971207_sfs-2026-1281/), 12 kap. 7–9 §§: gäller från 2027-01-01. Byte inom tre veckor från begäran, avgiftsfritt för konsumenter och små företag, slutfaktura inom sex veckor. Slutet av sidan är inte läst. Kontrollera att en flytt efter ångerfristen ryms inom tre veckor.

## 7. Hann inte

- Inga prov mot databas och ingen provsammanslagning. P0-2 bygger på kontrollsummorna i filerna.
- Uppsägning och utflytt är inte genomgångna. Dödsbo: automatiken stoppar (`supplierSwitchOrchestration.ts:414-423`). Personalens knapp har ingen egen kontroll, och jag har inte följt om något senare steg stoppar.
- Skyddad kund i bytesflödet: bara mains krav på särskild behörighet för tidig start är sett.
- API:t `app/api/v1/contracts`, `follow-up.ts` och `t24-actions.ts` är inte lästa i detalj.
- Alla svenska statusar är inte jämförda.
