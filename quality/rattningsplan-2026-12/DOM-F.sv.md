# Domar för paket F: pris och faktura

Grund: main `afa164973`. Proven kör lokalt med påhittade uppgifter. Inget är driftsatt och ingen riktig databas är läst.
"Rött" betyder att provet föll med den gamla koden. Där det inte står är felet belagt genom kodläsning och provet är kört bara med den nya koden.

## Rättade

| Id | Dom | Bevis |
|---|---|---|
| SIM-07 | RÄTTAD | Migrering 679400. `ratta-f-correction-task-sql` |
| SIM-20 | RÄTTAD | `lib/customer-notifications/assignedSupplyInformation.ts`. Rött: `ediel-s3-anvisad-information` |
| SIM-21 | RÄTTAD, en del VÄNTAR PAKET A | 0 öre godtas i avräkningen: `lib/pricing/productionSettlement.ts`. Rött: `production-settlement`. Se nedan om att spara 0 öre i avtalsmallen |
| SIM-27 | RÄTTAD | Kund, dokument och fil visar periodens sista dag: `lib/billing/invoicePaymentPeriod.ts`. `ratta-f-invoice-period`. En redan lämnad fil återskapas med samma innehåll som förut |
| SIM-30 | RÄTTAD | `lib/billing/invoiceReviewPrepare.ts`. Rött: `invoice-review-prepare-delivery` |
| OPS-137 | RÄTTAD | `mixedBaseComponentsForQuote` i `lib/pricing/offerQuote.ts`. Rött: `ratta-f-mixed-price-option` |
| OPS-075 | RÄTTAD | Migrering 679401. `ratta-f-feed-fingerprint-sql` |
| EX-04 | RÄTTAD | Månadskörningen svarar 207 vid upptaget eller uppskjutet bolag och 503 vid fel. Rött: `ratta-f-monthly-cron-result` |
| EX-06, EX-07 | RÄTTAD | Migrering 679402. `ratta-f-spot-month-sql`. Låsta månader ändras inte |
| EX-08 | RÄTTAD | Migrering 679404: mallens valda standardpris följer med. `ratta-f-default-price-option-sql`. Avtal som redan är publicerade utan standardval behöver publiceras på nytt |
| OPS-146, OPS-147 | RÄTTAD | `lib/pricing/spot/spotPriceImporter.ts`. Rött: `ratta-f-spot-day-write-order` |
| OPS-096 | RÄTTAD | Migrering 679403. `ratta-f-default-price-option-sql` |
| OPS-097 | RÄTTAD | `lib/billing/invoiceApprovedDispatch.ts`. `invoice-approved-retry-selection` |
| OPS-106, OPS-107 | RÄTTAD | `lib/cis/billingReadiness.ts`. `ratta-f-underlay-meter-values` |
| OPS-108 | RÄTTAD | `lib/cis/underlayMeterValues.ts`. `ratta-f-underlay-meter-values`. Se nedan om ett prov som ägs av paket A |
| OPS-078 | RÄTTAD | `lib/billing/underlayEngine.ts` lägger till i listan i stället för att kopiera den per rad. Uppmätt på grupperingen med 100 × 2 976 rader: cirka 2,2–3,0 s före och 0,04–0,09 s efter, samma innehåll och ordning. Listorna läses bara efteråt |
| OPS-110 | RÄTTAD | `lib/pricing/intervalPricing.ts` tolkar varje pristid en gång. Samma resultat i `interval-pricing-resolution`. Tiden är inte mätt |
| OPS-115 | RÄTTAD | `listPartnerExportsForUnderlays` i `lib/cis/db-data.ts`. `ratta-f-underlay-exports` |
| OPS-140 | RÄTTAD | `lib/pricing/publicWebsiteQuote.ts`. Rött: `public-website-quote` |
| OPS-141 | RÄTTAD | `lib/pricing/priceSourceResolver.ts`. Rött: `website-quote-spot-fallback-source` |
| OPS-143 | RÄTTAD | `lib/pricing/spot/marketPreviewBuilder.ts`. Rött: `market-preview-rebuild-snapshot` |
| OPS-144 | RÄTTAD | `lib/website/publicContracts.part-3.ts`. Rött: `website-portfolio-price-history` |
| OPS-095, PROD-192 | RÄTTAD | Exportposten lämnar tvistläget när tvisten är avslutad: `lib/billing/providerEventProcessor.ts`. `billing-provider-event-transitions` |
| PROD-231 | RÄTTAD | Migrering 679405. Provet visar först att den gamla funktionen faller: `ratta-f-portfolio-correction-sql` |
| PROD-307 | RÄTTAD | `lib/metering/contractMeteringResolution.ts` läser i sidor. `ratta-f-contract-resolution-pages` |
| PROD-120 | RÄTTAD | Begäran sparas före anropet. Vid osäkert svar skickas inget nytt förrän någon bekräftat att det saknas hos leverantören (`confirmedNotRegistered`). `invoice-dispute-provider-clock` |
| PROD-121 | RÄTTAD för Mina sidor | "Bestridd" visas i lista, översikt och på fakturan. Migrering 679406 nollställer betaltiden. `portal-invoice-payment-status`, `ratta-f-invoice-dispute-display`. Det publika API:et har inget tvistläge än, det kräver en ändring av kontraktet |
| PROD-140 | RÄTTAD | Händelsen skickas även för ett utkast som redan finns, med samma nyckel. `invoice-review-prepare-delivery` |
| PROD-193, PROD-194 | RÄTTAD | `lib/billing/providerEventProcessor.ts`. `billing-provider-event-transitions` |
| PROD-273 | RÄTTAD | Migrering 679407. `ratta-f-default-price-option-sql` |
| PROD-274 | RÄTTAD | Knappen når händelser upp till 365 dagar gamla: `app/admin/billing/integrations/actions.ts`. Inget eget prov, bara ett ändrat argument |
| PROD-160 | RÄTTAD | Förfallodagen skickas mitt på dagen, så att datumet är samma i UTC och svensk tid. Databasens funktion får då rätt dag utan ändring. `invoice-approved-purchase-receipt` |
| PROD-302 | RÄTTAD | Självfaktura nekas i filen med kundfakturor, med fakturans nummer i texten: `lib/billing/invoiceFileExport.ts`. `invoice-file-export` |
| PROD-286 | RÄTTAD | Tomt datum sparas inte längre som angivet: `lib/customer-contracts/signingMethod.ts`. `contract-signing-method` |
| PROD-279 | RÄTTAD | Nästa försök skjuts fram när parkeringen misslyckas, och felet från databasen läses nu. `invoice-approved-retry-selection` |

## Väntar på en annan ägare

| Id | Dom | Förslag |
|---|---|---|
| SIM-21 (spara) | VÄNTAR PAKET A | `lib/pricing/contractPricingVersioning.ts:666` nekar ersättning på 0 öre. Tillåt 0, neka bara under 0 |
| OPS-108 (prov) | VÄNTAR PAKET A | `cis-control-actions-canonical-scope`, provet "hämtar bara läsbara mätvärden", räknar med en läsning även utan underlag. Nu läses inget då. Ge provet ett underlag. Vyn och bolaget prövas i `ratta-f-underlay-meter-values` |
| OPS-165 | VÄNTAR PAKET A | `app/admin/cis/actions.ts`: läs med bolagsfilter i frågan och samma ordning och gräns som sidan |
| PROD-306 | VÄNTAR PAKET A | `lib/metering/monthlyAutopilot.ts`: låt `completeness.status = blocked` stoppa före AUTO även för bolag med fakturaleverantör |
| PROD-92 | VÄNTAR PAKET V och A | `app/admin/billing/actions.ts:112`: skicka med antal skapade, befintliga, stoppade och misslyckade. `app/admin/billing/page.tsx` visar dem och skriver inte att allt är klart när något misslyckats |
| PROD-278 | VÄNTAR PAKET V | `lib/ops/reconciliation.ts:329`: läs även period och energiriktning, gruppera på mätpunkt och riktning och larma bara när perioderna överlappar |
| PROD-254 | VÄNTAR PAKET A | `app/admin/billing/page.tsx:273, 283, 579`: visa filhistoriken när det finns filer, oavsett vald kanal |
| PROD-255 | VÄNTAR PAKET A, inte byggd | Databasen nekar över 1 000 fakturor per månad och fil. Förslag: högst 1 000 per fil i fast ordning på id, med delens nummer i nyckeln. Det ändrar urval, godkännande och sida samtidigt och bör vara en egen ändring |

## Ägarbeslut

| Id | Dom | Fråga |
|---|---|---|
| EX-03 | ÄGARBESLUT | Förslag: håll bara den berörda kundens faktura när mätvärden saknas eller punkten saknar nätägare. Övriga kunder går vidare. Inget är ändrat |
| OPS-142 | ÄGARBESLUT | Valet för framtida pris läses (`lib/pricing/marketPriceSources.ts:42`) men används inte. Vad ska de tre valen betyda i offerten? |
| AVT-015 | ÄGARBESLUT | Ska uppsägningstid kunna anges i dagar, till exempel 14? I dag finns bara månader |

## Inget fel att rätta här

| Id | Dom | Bevis |
|---|---|---|
| OPS-060 | FINNS EJ som spärrfel | Kvalitetsvyn är en översikt. Saknad fullmakt rör leverantörsbytet, inte fakturans export |
| OPS-099 | FINNS, medvetet | Mottagningen tar högst 25 väntande händelser för bolaget så att avbrutna blir klara. Ingen uppgift går förlorad |
| OPS-058, EX-05 | EJ ÄNDRAD | Rör svarstid. Låset kan inte veta vilka anrop som bara läser, och en ändring skulle försvaga ägarkontrollen. Kräver mätning |
| PROD-283 | GÅR EJ ATT AVGÖRA HÄR | Rutinen finns i koden och `customer-contract-unsigned-edit-sql` går igenom. Den installerade databasen måste kontrolleras |
| PROD-70 | GÅR EJ ATT AVGÖRA HÄR | Gäller den publicerade webbplatsen. OPS-075 och EX-08 är två möjliga orsaker och är rättade |
| PROD-205, PROD-284, EX-15, PROD-223 | FINNS EJ, skyddet kvar | `prod205-export-blocker-follow-up`, `signed-agreement-ledger-import`, `website-quote-failure-releases-key`, `website-quote-error-receipt-failure`, `website-quote-idempotency-stale-processing` |
