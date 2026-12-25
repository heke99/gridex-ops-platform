# Avstämning: main `5eb5f351fe` mot vår gren `60690029a5` (gemensam bas `8f26edb089`)

Läsning av kod, inga ändringar. "Oss" = `granska`, "main" = `bas-main`. Sökvägar är från repots rot.
Kört: 35 testfiler i `granska` med `npx vitest run --maxWorkers=1`: 534 av 534 gröna. Inga tester är körda i main eller på en sammanslagen kod.
Lagtext är inte läst i denna granskning. Hänvisningar till krav kommer från punkterna i dok102.txt (antagande, inte källäst).

## Del A. De 102 punkterna

Huvudresultat: main saknar nästan alla rättningar i avtals-, pris- och fullmaktsdelen. `lib/pricing` är oförändrad i main sedan basen.
Lägen: **KLAR main**, **KLAR oss** (öppen i main), **DELVIS**, **ÖPPEN**, **INAKTUELL**, **EJ PRÖVBAR** (koden ligger i ett annat repo).

| AVT | Läge | Belägg |
|---|---|---|
| 001, 002, 008 | KLAR oss | `supabase/migrations/20261231911000_legal_text_version_identity_and_audit.sql`: lås, versionskonflikt 23505, uttrycklig publicering, revision i samma transaktion. `__tests__/tenant-legal-text-identity-sql.test.ts` |
| 007 | DELVIS oss | Databasen klar som ovan. `app/admin/companies/[id]/legal-actions.ts:36-94` skriver dessutom en egen loggrad utan felkontroll, och beskedet byggs på begäran i stället för på det som sparades |
| 003, 004, 006, 040, 042, 052 | KLAR oss | `20261231912000_legal_text_choice_per_product.sql`, sidan `app/admin/companies/[id]/villkor/`, `lib/legal/tenantLegalChoices.ts`. `__tests__/tenant-legal-choice-page.test.ts` |
| 005 | DELVIS oss, ÖPPEN main | Nya sidan kräver ett aktivt val. Det gamla formuläret finns kvar i `app/admin/companies/[id]/page.tsx` (cirka rad 895) med förvalet `replacement`, och `legal-actions.ts` faller tillbaka på samma |
| 009 | KLAR oss | `lib/pricing/frozenFeeCompleteness.ts`, `priceSourceResolver.ts:987`, `lib/customer-contracts/frozenFeeGate.ts` |
| 010 | KLAR oss | "exkl. moms" i `ContractForms.tsx`, `CustomerIntakeForm.tsx:1289-1325`, `ContractOfferAdminForm.tsx`. Main visar priser utan momsuppgift |
| 011, 013, 018, 048 | KLAR oss | `lib/pricing/markupBasis.ts`, `feeChargedOnce.ts`, `priceNumber.ts`. Main: `snapshotComponents.ts:8-15` läser tal på gammalt sätt |
| 012 | KLAR oss | `lib/customer-contracts/pricingValidation.ts` jämför alla avgifter, rabatt, tillval och bindning. Main jämför fem priser |
| 014, 056 | KLAR oss | `priceSourceResolver.ts` cirka 275-300. Main fel kvar: `priceSourceResolver.ts:344-355` jämför datum som text och använder periodens start när kampanjens start saknas |
| 015 | KLAR oss | `lib/customer-contracts/contractTerm.ts`, `20261231620000`, `861000`, `862000` |
| 016 | KLAR oss | Main fel kvar i `commitment.ts:12-13,76` |
| 017 | KLAR oss | `lib/billing/agreedPaymentTerms.ts` |
| 019 | KLAR oss | `__tests__/avtal-pris-uppfoljning.test.ts:276` |
| 020 | KLAR oss | `20261231891300`, `20261231996400`, `lib/customer-legal/termsChange.ts`: prisändring kräver intyg om skickat besked |
| 021-024, 065 | KLAR oss | Eget typsnitt i `assets/fonts` och `@pdf-lib/fontkit`. Saknas i main |
| 025 | INAKTUELL | Beskriver ett tidigare läge |
| 026, 028 | KLAR oss | `20261231260000_poa_validity_choice.sql`, `poaConfirmationTemplate` |
| 027, 030, 034-036, 041, 066 | KLAR båda | Fanns redan. Behåll. 036: `tenant-legal-text-reading.test.ts` |
| 029, 071 | DELVIS båda | Ingen gemensam kontroll av fullmakten för alla meddelanden. Till Ediel-sessionen |
| 031 | KLAR oss | `lib/customer-legal/portalWithdrawal.ts`, `20261231100000`, `170000` |
| 032, 033 | KLAR oss | `dynamicPriceConsent.ts`, `20261231160000`, `700000` |
| 037, 046, 047, 051 | KLAR oss | Prövade med testerna ovan |
| 038 | KLAR oss | `app/portal/avtal/page.tsx:430-439` visar både avtal och fullmakt. Main `:242-243` visar ett av dem |
| 039, 057 | KLAR oss | `lib/tenant/customerFacingSupport.ts`. Saknas i main |
| 043, 044 | KLAR oss | `20261231190000`, `260000`, `771000` |
| 045 | KLAR båda, olika lösning | Main: `lib/customer-legal/earlyStartRequest.ts`, `lib/website/earlyStart.ts`. Oss: bevis i `portalWithdrawal.ts` och `20261231170000`. Se del C |
| 049 | KLAR oss | `lib/customers/intakeOptionalFees.ts:52` skiljer "inget val" från "borttaget". Main: tomt värde ger erbjudandets tillval |
| 050 | **ÖPPEN båda** | `companies/[id]/page.tsx:488` (oss), `:495` (main) länkar till `#tenant-legal-master`, men delen heter `legal-master`. Publicera visas även för arkiverad text |
| 053 | KLAR båda | `contractEndNotices.ts`: räknas inte som skickat, blir en uppgift |
| 054 | **ÖPPEN båda** | Utskicket hoppar över avtal som någon gång fått ett slutbesked. Slutdatumet jämförs inte. Oss: `20261231882000…sql:236` och `:264`. Main: `20261212530000…sql:34` |
| 055 | KLAR oss, DELVIS main | Uppgiften kräver att personal beskriver följden. Oss förbereder även text i förnyelseflödet |
| 058 | KLAR oss | `contract-price-change-notice-sql.test.ts:118`: avtalsparten kan inte flyttas. Ett eget flöde för partsbyte finns inte |
| 059, 060 | KLAR oss | `electricityInvoiceFee.ts`, rabattperiod i `frozenPriceDisplay` |
| 061-064, 067-070, 074 | KLAR oss | `20261231110000`, `20261231130000`, `poaDocuments.ts`, `poaRecipientExtract.ts`, `poa-original-versions.test.ts`. Main godtar tom omfattning (`20261208550000…sql`) |
| 072 | Ägarbeslut | En nyare fullmakt som väntar stoppar en äldre som gäller |
| 073 | DELVIS oss | Webbansökan och partner-API använder inte mallen. Mall för tredelad prismix saknas |
| 075-084 | KLAR oss | `manualGridOwnerSendGuards.ts`, `lib/email/manualEmailOutbox.ts:374-438`, `manual-mail-guard-*`. Main: bara delar |
| 080 | KLAR oss | Adress av typen `general` räcker inte (`manualGridOwnerSendGuards.ts:262-309`). Main godtar den (`:188`) |
| 085, 086 | KLAR oss | `helpers.ts:675,873` och dokumentvägen `:126-130` |
| 087-090, 099, 100 | KLAR oss i detta repo, EJ PRÖVBAR på webben | `publicDto.ts:103-164`, `avt-087-090-100*`. Webbens repo finns inte här |
| 091 | DELVIS, ägarbeslut | Kundens intyg sparas. `gridAgreementGap` (`obligations.ts:253`) anropas inte någonstans, i någon gren |
| 092 | EJ PRÖVBAR | Webbens repo |
| 093-095 | KLAR oss | `app/sign/contract/[token]/SignSubmitButton.tsx:6`, `customerDocumentPackage.ts:85`. Main har ingen text om betalningsskyldighet på knappen |
| 096 | KLAR oss | `resolveSupplyStartType`, `automation.part-3.ts:205-236`, `supplierSwitchOrchestration.ts:957-968`. Main fel kvar: `customerSiteProcessContext.ts:433-442` |
| 097, 098, 102 | KLAR oss | Main har kvar `.limit(20)` i `customerSiteProcessContext.ts:306,479`. Hos oss finns `.limit(20)` kvar i `customerIntakeOrchestrator.ts:272` och `siteSwitchPreparation.ts:62`: fråga, inte prövat om de stör urvalet |
| 101 | EJ BELAGD | Main har `20261231885000_ediel_message_own_sender.sql` och ombudsrelationer. Jag har inte bevisat hela flödet. Till Ediel-sessionen |

**Inte klart någonstans:** 050, 054. **Delvis:** 005, 007, 029, 071, 073, 091. **Ägarbeslut:** 072, 091. **Kan inte prövas här:** 092 och webbdelen av 087-090, 099, 100. **Inte belagd:** 101.

## Del B. De fyra andra planerna

Bara punkter som inte är klara i vår gren står här. "Båda" betyder öppen även i main. Punkter utan rad är antingen klara hos oss eller står under "Kunde inte prövas".

### B1. Fakturakedjan (intelligent-hypatia)
| Punkt | Läge | Belägg |
|---|---|---|
| FK-01, FK-08, FK-10, FK-14 | Klara oss, öppna main | `lib/integrations/billing/capway/`, `components/admin/customers/CustomerInvoicesCard.tsx`, `nordfinInvoiceXml.ts:132` |
| FK-01, koder för papper och e-faktura | Öppen båda | Väntar på Capways koder |
| FK-10, Nordfins schema | Ej belagd | Filen är inte prövad mot deras XSD |
| FK-13 U3 | Öppen båda, till Ediel-sessionen | `lib/ediel/flows/utiltsSupplierRequest.ts`: datumkontrollen är oförändrad |
| FK-15 (#1470, #1505, #1513, #1299) | Inte belagd i koden | Gå igenom utkasten innan de stängs |

### B2. Avtalsplanen (contract-plan)
| Punkt | Läge | Belägg |
|---|---|---|
| Rad 4, spärr för enheterna per anläggning och per år | Delvis båda | Enheterna räknas i `priceComponentCalculator.ts:165-167,372`. Ingen spärr i databasen. `sek_year` räknas som `fixed_once`: fråga om årsavgiften tas en gång eller varje år |
| Rad 11, låsta prisrader på kundkortet | **Öppen båda** | Varken `frozenPriceDisplay` eller `customerPriceText` används i `components/admin/customers` eller `app/admin/customers`. Personalen ser inte det kunden godkände |
| Rad 5, brytavgift | Delvis oss | Regeln finns i `lib/pricing/breakFeePolicy.ts`. Avgiften tas ut som manuell rad (`20261231996100`), inte automatiskt |
| Rad 16, antal anläggningar | Delvis | Offerten bär antalet (`websiteQuotes.ts:293,613,734`). Jag har inte följt det till fakturan |
| Rad 12 (#1468, #1469), rad 18 (#1174) | Ej avgjorda | Partnerdelen finns i vår `lib/partner-api/core.ts`. Utkasten är inte jämförda rad för rad |

### B3. Fullmakter som återupplivas (dazzling-bell)
A-F är klara oss, med spärr i databasen (`20261231110000`) och tre testfiler. **Main är öppen:** `lib/customer-portal/tenantSync.ts` prövar inte om fullmakten är avslutad (vår kontroll finns på rad 1143-1163).
G, övriga vägar: 14 filer hos oss uppdaterar fullmakter. Databasspärren gäller alla, men jag har inte läst varje fil. `lib/ediel/portalTestCustomer.ts:1013-1053` är till Ediel-sessionen.

### B4. Fullmakt, Ediel och signering (tender-sagan)
| Punkt | Läge |
|---|---|
| L6, uppgifter ur inläst dokument till granskning, och val av AI per bolag | Öppen båda. `lib/customers/documentAiExtraction.ts` läser. Ingen inställning per bolag hittad |
| 4.4, kontroll av anläggnings-ID vid all inmatning | Klar oss på de flesta vägar (`lib/identity/gsrn.ts`), delvis main |
| 2.3 S/MIME, steg 3, 5, 6 och 5.1-5.5 mejltolkning | Till Ediel-sessionen. Main har ändrat 25 filer i `lib/inbound-mail`, bland annat ett original per meddelande. Läs därifrån, bygg inget nytt |
| L5/E3, L7/4.1, L9, 4.3, steg 11, 14-16, 19 | **Kunde inte avgöras.** Jag har läst dokument 01 men inte 02-05 |
| J6 dödsbo och socialnämnd, ånger som återkallar fullmakt | Klara oss (`20261231924000`, `20261231923000`) |

### B5. Huvudplanen (happy-albattani)
Omprövade och klara hos oss, trots "kvar" i äldre listor: H07, H08, H22, H34, H40, H41, H43, H45-H47, H49, H51, H71 (`20261231986000`), H20-resten (`20261231461000`), F013 (`20261231460000`), arkiv för fullmakter (`app/admin/powers-of-attorney/PoaArchiveActions.tsx`).
I **main** är bland andra H22, H40, H43, H46, H49, H51 och H71 fortfarande öppna. H49: `app/admin/customers/actions.part-2.ts:931` sparar kundstatus `pending_review`, som `customers_status_check` i `supabase/schema.sql:33331` inte tillåter.

Inte klara någonstans:
| Punkt | Vad som saknas |
|---|---|
| H53 | Trasig länk till juridiken. Samma som AVT-050 |
| H44 | Valet av uppgiftsbegäran finns kvar i `CustomerIntakeForm.tsx:402,508` och styr vidare i `actions.part-2.ts:1243` |
| H58, H65 | Interna feltexter kan visas (sökning på `error.message`): `companies/[id]/legal-actions.ts` (4 ställen), `ediel-actions.ts` (2), `pricing/portfolio-settlements/actions.ts` (6), `customers/[id]/switch-create-actions.ts` (1) |
| H28, F024 | 16 sidor under `/admin/ediel` öppnas med `communication.read` hos oss, 18 i main. Till Ediel-sessionen |
| H72 | Kundtjänst saknar smal rätt att ändra kontaktuppgifter |
| H73, F023, F026 | `communication.write` saknas hos bolagets roller. Beslut krävs före 2027-01-01 (bortfall av balansansvar, enligt H-listan, inte läst i lagen) |
| H74 | Fyra ögon vid prispublicering, i databasen |
| H75, H76 | Smalare rätter och rätt att tilldela dem |
| H80-H86, H91-modulkrav, H122, H206 | Avstängning av moduler. Finns bara i #1469/#1470 |
| H92, H204 | Test som jämför alla roller i appen med databasen |
| H93, H95-H107, H110-H115, H121 | Struktur, sammanslagningar och startsida. `/dashboard` och 57 filer `part-N` är kvar |
| H108 | 46 rapportfiler i roten är kvar |
| H109, H116, H120, H188 | Dokumentation och tester som läser text i stället för beteende |
| H130-H132, H187 | Avveckling av gammalt API, tidigast 2027-03-31 |
| H150 | Klagomål på en enskild faktura. Betalsätt finns nu på egen sida hos oss (`app/portal/betalsatt`) |
| H151 | "Mina uppgifter" saknas i portalen |
| H152-H156 | Nya funktioner, inte påbörjade |
| H161-H164 | #1468-#1471 är inte avgjorda |
| H180-H185, F027, N001-N006 | Oanvänd kod, dubbletter och olänkade sidor |
| H205, H207-H209 | Prov i webbläsare roll för roll och slutkontroll |
| H210, H212-H214, F015, F017-F019 | Gemensam stil, mobil och ett sätt att visa besked |
| H211, F016 | Cirka 40 filer visar tid med `toLocaleString('sv-SE')`. Fråga: tidszon måste prövas per ställe |
| F002, F003, F028 | Fem textkontroller föll då. Inte körda här |
| F012 | Inte omprövad |

### B6. Övrigt ur spårbarheten
Öppet: riskinformation i det publika erbjudandet (25v), nyare arkivversion i påminnelse (32v), avisering till företag och publicering av portföljpris (34v). Risktexten finns hos oss i signering och partner-API, inte i prisvisningen.
Mallpunkten "kunden intygar en sammanfattning som inte finns" är klar oss: sammanfattningen visas före signering (`app/sign/contract/[token]/page.tsx`).
Kräver läsning i drift: fyra fastnade ansökningar, ny kontroll av fem bolag i drift, 36 migreringar i ops-dev, H10, H123, H140, H141.
Kända rester i vår plan: P2-A (samlingsfaktura som krediteras), P2-B, P2-C, startdatum enligt NY.12 och fakturaadress i avtal från kundkortet.

## Del C. Krockarna

Metod: båda sidornas ändringar mot basen, plus `git merge-tree` mellan de två versionerna. Den visar alla 105 filer med krock och de exakta ställena. Ingen gren eller fil ändrades. Ytterligare cirka 60 kodfiler är ändrade på båda sidor men slås ihop automatiskt (se C4).

### C1. Databasen: det här måste lösas först

**Sju versionsnummer är identiska** på båda sidor: `20261231500000`, `600000`, `700000`, `800000`, `880000`, `881000`, `882000`. Main har 267 nya migreringar, vi 208. Main slutar på `20270120640001`, vi på `20261231999999`. Alla våra måste få nummer efter main:s sista.

**Omnumrering räcker inte.** Flera av våra filer ersätter hela funktionen med en kopia från före main:s ändring. Körs de sist försvinner main:s rättning utan felmeddelande:

| Funktion | Main ändrade | Vår fil som skriver över | Vad som går förlorat |
|---|---|---|---|
| `gridex_finalize_customer_contract_signature_v2` | `20270101100000` | `20261231260000` (rad 714) | Kundens godkännande sparas inte längre när bolaget väntar på aktörstest. Spärren på avtalet finns kvar, så kunden får ett fel |
| `gridex_materialize_company_operational_routes` | `20270102203000`, `20270102212000`, `20270120500000`, `20270120596200` | `20261231992200` (rad 159, 566) | Kryptering av UTILTS i produktion. Vår kopia ger `none` för allt utom PRODAT. Till Ediel-sessionen |
| `gridex_apply_exact_z02_core_before_current_source_v1` | `20261229800000` | `20261231990200` (rad 1641) | Mätpunkten väljs på eget id. En produktionspunkt kan förväxlas med förbrukningspunkten |
| `gridex_transfer_metering_point_customer_v1` | `20270120542100` | `20261231990100`, `990300` | Byte av kund räknas på marknadsdygn |
| `gridex_enforce_customer_contract_chain_v1` | `20270120600000` | `20261231990100` (rad 444) | Fakturering av tidigare kund när mätpunkten har ny kund |
| `planned_move_out_supply_window_v1` | `20270120577101` | `20261231990100` (rad 816) | Sista dygnet vid flytt |
| `portal_consumption_supply_windows_v1`, `portal_site_monthly_consumption_v1`, `gridex_portal_consumption_authority_v1` | `20270120627000`, `627100` | `20261231990100` | Förbrukning vid flytt och rätt faktureringsmånad i portalen |
| `gridex_issue_single_invoice_credit_v1` | `20270120587001` | `20261231380000` (rad 115) | Kontrollen att alla kreditrader är klara innan kreditnotan godkänns |
| `canonical_approve_first_live_send_v1_unchecked` | `20270120632001` anropar den och låser dess innehåll med kontrollsumma | `20261231992200` (rad 894) | Inget säkert förlorat. Pröva att main:s nya godkännande fungerar med vår version |

Rättning: bygg om våra filer så att de ändrar main:s nyaste funktion i stället för att ersätta den.

**De här stannar med ett fel**, eftersom vi kontrollerar att funktionen är oförändrad eller att en viss textrad finns. Bra skydd, men de måste skrivas om:
- `gridex_store_billing_underlay` och `gridex_set_metering_billing_gate`: vår `20261231341000` mot main `20270120577101`. Även `892000`, `995300` och `999990` bygger på dem.
- `gridex_finalize_admin_imported_signed_agreement_v1`: våra `551000`, `862000`, `985200` mot main `20270101100000` och `20270120639001`.
- `gridex_register_customer_lifecycle_decision_v1`: vår `922000` mot main `20270101100000`, som bytte namn på originalet.
- Pröva även `gridex_portal_relationship_state_v1` (`580000`), `gridex_begin_invoice_file_transfer_v1` (`998600`), `gridex_decide_billing_underlay_correction_v1` (`999998`) och `supply_period_source_basis_v1` (`980000`) mot main `20261226500000`, `20270120587001` och `20270120629001`.

**Två lösningar på samma sak:**
- `ordinary_ended_supply_v1` och `ordinary_ended_pricing_v1`: vi lägger ett skal runt main:s funktion (`980000`). Main:s rättning finns då kvar inuti. Pröva det tillsammans med main `20270120636001`.
- Arkiv för importerade avtal: main har `20270120633001` med bevis per fil. Vi har `985200`. Main:s modell är starkare och bör vinna. Behåll vår kopia till kund.
- Tidig start: main `gridex_record_early_start_v1`, vi `20261231170000`. Se C3.

**Gemensamt villkor:** `customer_operation_tasks_customer_id_state_check` byggs om sex gånger i main och en gång hos oss (`999980`). Bygg vår version på den sista i main (`20270120602000`), annars faller main:s uppgifter utan kund.
Tabellerna `billing_underlays`, `customer_invoices`, `customer_contracts` och `customer_sites` ändras på båda sidor, men i olika delar. Main tvingar radskydd (`20261231886000`). Kontrollera att våra nya rutiner klarar det.

### C2. Alla 105 filer

**S** = svår, **M** = måttlig, **L** = lätt. "Båda" = behåll båda ändringarna.

**Tester och listor**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `__tests__/admin-website-application-copy` | L | Prov av feltexter | Prov av kundkontroll och stoppade mejl | Båda |
| `__tests__/customer-document-upload-site-scope` | L | Testdatabas | Fler rättigheter i testet | Båda |
| `__tests__/customer-legal-flow-wiring` | M | Fyra prov av ånger | Flyttade till `portal-withdrawal-flow` | Ta vår fil. Kontrollera att main:s fyra fall finns där |
| `__tests__/customer-onboarding-final-audit-regression` | L | Tidig start | Säljkanal, fullmakt | Båda |
| `__tests__/fixtures/protected-customer-catalogue.json` | M | Nya funktioner | Nya funktioner | Slå ihop, skriv inte över |
| `__tests__/invoice-readiness-ended-supply-freeze` | L | Kundbyte mitt i månaden | Omfakturering | Båda |
| `__tests__/invoice-review-prepare-delivery` | M | Slut- och startfaktura, fel som inte läcker | Betalvillkor, en faktura i taget | Båda |
| `__tests__/poa-mail-review-cron-isolation` | L | `waitingNewBusiness` | `heldSwitchRecheck`, `withdrawnSupplyEnds` | Alla steg |
| `__tests__/r443-underlay-correction-decision-action` | M | Makulera och släppa | Omfakturering | Båda |
| `__tests__/r443-value-vocabulary-guard` | L | Undantag för två filer | Fler SQL-satser | Båda |
| `quality/assurance/two-tenant-fixtures.json`, `two-tenant-matrix.md` | L | Radnummer | Radnummer | Räkna om efter hopslagning |
| `scripts/ediel-rule-traced-routes.json` | L | Nya vägar | Nya vägar | Slå ihop, sortera |
| `scripts/gridex-batch-m-ops-master-regression.cjs` | L | Skärpt kontroll av juridisk text | Nytt namn | Behåll main:s krav, anpassa namnet |
| `scripts/gridex-invoice-fee-canonical-regression.cjs` | L | Rubriktext | Rubriktext | Efter vald sida |
| `scripts/migration-history-manifest.additions.json` | M | 253 rader | 11 rader | Alla. Våra räknas om efter omnumreringen |
| `scripts/security-audit-rbac.mjs` | L | Granskade sidor | Granskad sida | Båda |
| `docs/external-website-api-integration-guide.md` | M | Tidig start i webben | Information före avtal, knapptext | Båda, med en gemensam modell för tidig start |

**Fakturering**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `app/admin/billing/actions.ts` | L | Ofullständig månad | Sparar fakturakopia | Båda |
| `app/admin/billing/ai-parser/page.tsx` | M | Bedömer fullmaktens mottagare, läser råtext | Visar varningar | Båda. Skicka inte råtexten till sidan |
| `app/admin/billing/integrations/page.tsx` | L | Rubrik | Rubrik | Vår rubrik |
| `app/admin/billing/invoice-files/[id]/route.ts` | M | Stoppar även vid rättade mätvärden | Avvisad fil får eget svar | Båda, main:s text |
| `app/admin/billing/page.tsx` | L | Lista över stoppade fakturor, omstart | Filutfall, nummerserier | Båda |
| `app/admin/billing/underlays/page.tsx` | L | Granskning av förbrukning | Uppskattad faktura | Båda |
| `app/api/cron/metering/deadline/route.ts` | M | Körs via gemensam jobbhantering | Larm om sen faktura | Lägg vårt larm i main:s jobb |
| `app/api/internal/billing/generate-underlay/route.ts` | M | Manuell väg med kvitto | Tydliga avslag | Main:s väg med våra avslag |
| `lib/billing/billingGate.ts` | M | Planerad flytt, vanligt dygn | Marknadsslut | Båda |
| `lib/billing/invoiceFileExport.ts` | M | Rättade mätvärden stoppar | Egen felkod | Båda |
| `lib/billing/invoiceReadiness.ts` | M | Tidigare kund | Omfakturering, betalvillkor | Båda |
| `lib/billing/invoiceReviewPrepare.ts` | **S** | Månadslås. Hoppar över kunder där uppdateringen föll. En i taget vid automatik | Utesluter ersatta underlag, en kund i taget, leveranssätt för alla | Båda filtren. Vår ordning per kund inom main:s lås |
| `lib/billing/meterValueBillingMatcher.ts` | **S** | Planerad flytt | Marknadsslut med tak | Main:s fönster först, sedan vårt tak. Prov för varje fall |
| `lib/billing/underlayCorrectionDecision.ts`, `underlayCorrectionTask.ts` | M | Makulera, avbryt, släpp pris | Kreditera och fakturera om | Båda. En gemensam lista över besked |
| `lib/billing/underlayEngine.ts` | **S** | 670 rader: månadslås, sidvis läsning, fel per kund, kontroll av dygnsvärden, kvitto i delar | Marknadsslut, förnyelsepris, fast avgift en gång, spärr mot dubbelfakturering, isolerade rättelser | 18 ställen. Utgå från main:s stomme. Lägg in våra regler en i taget med eget test |
| `lib/billing/underlayIntervals.ts` | **S** | `plannedMarketWindow` | Tak för flytt, avtalsslut och avtalsbyte | Main:s fönster går före, våra tak efter |
| `lib/billing/underlayPeriodOverlap.ts` | L | `history_need` | `rebilled` | Båda orden |
| `lib/billing/underlayPriceWindows.ts` | **S** | Ny fil med samma namn | Ny fil med samma namn | Slå ihop funktionerna, inga dubbletter. Vår avgiftsdelning måste följa med |

**Avtal, signering och ånger**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `app/sign/contract/[token]/page.tsx` | **S** | "Avtalet väntar", tidig start, stängt erbjudande | Sammanfattning, avtalsmall, samtycke, "Teckna elavtal med betalningsskyldighet" | Vår sida. Lägg in main:s väntande läge och stängda erbjudande |
| `app/sign/contract/[token]/actions.ts` | M | Loggar misslyckad signering | Orsak till kunden | Båda |
| `lib/customer-contracts/onlineSigning.ts` | **S** | Väntande avtal, tidig start | Dokumentsignering v3, låsta avgifter, säljkanal | Vår v3 anropar v2 och måste förstå svaret "väntar" från main. I dag läser den alltid ett kvitto |
| `app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx` | M | Registrera tidig start | Registrera säljkanal | Båda |
| `lib/customer-legal/portalWithdrawal.ts` | **S** | Läser main:s bevis för tidig start | Eget ärende, kvitto med mejl, regel per kundtyp | Vår. Läs båda bevisen, eller flytta till ett |
| `app/portal/avtal/actions.ts` | M | Bara kontots ägare (`withdrawalCustomerIds`) | Vårt nya anrop | Vårt anrop med main:s lista |
| `app/portal/avtal/page.tsx` | M | Bara ägaren kan ångra, supportlänk | PDF, villkor, sammanfattning, ånger | Vår sida, main:s ägarregel |
| `lib/customer-contracts/db.ts` | M | Filtrerar stängd produktion | Filtrerar erbjudanden som inte får säljas | Båda filtren |
| `lib/customer-contracts/importSignedAgreement.ts` | **S** | Kontroll av filen, arkivbevis | Säljkanal, låsta avgifter, kopia till kund | Kontroll, vår spärr, main:s arkiv, sedan kopia |
| `components/admin/customers/contracts/ContractForms.tsx` | L | Text om avslut | Fler fält, momstext | Vår med main:s val för uppsägning |
| `components/admin/customers/contracts/CustomerContractsCard.tsx` | M | Visar bara verifierat arkiv | Fler dokument, ångerläge | Båda. Main:s krav på verifiering |
| `components/admin/customers/contracts/actions.ts` | **S** | Avslut väntar på aktörstest, avbrutet aktivt avtal räknas som avslut | Orsak vid uppsägning, låsta avgifter, fullmakt | Båda kontrollerna. Kundens ånger får aldrig stoppas |

**Kundregistrering och kundkort**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `app/admin/customers/actions.part-1.ts` | M | Startdatum per byte | Kräver byte, inflytt eller övertagande | Vår, med main:s datumval |
| `app/admin/customers/actions.part-2.ts` | **S** | Produktionsspärr, beräknat startdatum, arkiv, väntan | Avgiftskontroll, uppsägning i dagar, förnyelse, tillval | Alla spärrar. **Vår hantering av tillval måste vinna** (AVT-049) |
| `app/admin/customers/actions.part-3.ts` | M | Nätägare inom bolaget | Bara exakt eller ensam träff | Båda: bolagets urval och exakt träff |
| `app/admin/customers/tenant-test/page.tsx` | L | Text | Svensk text | Vår |
| `components/admin/customers/CustomerIntakeForm.tsx` | M | Startdatum beror på flöde, fakturaavgift | Moms, inget förval, ingen fakturaavgift | Vår. Fakturaavgiften ska inte komma tillbaka |
| `components/admin/customers/CustomerIntakeEnhancer.tsx` | L | Städning av lyssnare | Markerar förifyllda tillval | Båda |
| `app/admin/customers/[id]/actions.part-2.ts` | M | Utgånget sändfönster | Ångerbeslut, typ av start | Båda |
| `app/admin/customers/[id]/actions.part-4.ts` | **S** | Bolagskontroll innan nätägaren läses. Avslut väntar | Gemensam nätägarkontroll. Stopp vid klagomål | Main:s bolagskontroll, sedan vår gemensamma väg. Båda stoppen |
| `app/admin/customers/[id]/document-actions.part-2.ts` | **S** | Avtal och mätpunkt kopplas och kontrolleras | Kontrollerat avtal, omfattning, låsta avgifter | Vår kontroll plus main:s kontroll av mätpunkt |
| `app/admin/customers/[id]/page.part-4.tsx` | L | Hopslagna kort, tidig start | Faktura, kredit, betalsätt | Båda |
| `app/admin/customers/[id]/profile-actions.part-1.ts` | **S** | Avslut väntar, kundens begäran går alltid | Skäl till uppsägning, `close_v2` | Main:s kontroll först, sedan vår v2 |
| `app/admin/customers/[id]/switch-create-actions.ts` | **S** | Beräknad start, allt i en transaktion | Ångertid i startdatum | Main:s transaktion med vårt tidigaste datum |
| `app/api/admin/customer-documents/[documentId]/route.ts` | **S** | Direkt nedladdning med gallringskontroll | Förhandsvisning, verifierad kopia, utlämning med logg | Main:s gallringskontroll även i vår väg |
| `components/admin/customers/CustomerAuthorizationDocumentsCard.tsx` | L | Avtal | Avtal och personal | Vår |
| `components/admin/customers/CustomerOperationsCard.tsx` | L | Länk till uppsägning | Länk till ångerbeslut | Båda |
| `components/admin/customers/CustomerProfileCard.tsx` | M | Vem avslutar | Vem och varför | Vår, om alla main:s val finns |
| `components/admin/customers/CustomerSitesBusinessView.tsx` | L | Produktion | Typ av start | Båda |
| `components/admin/customers/CustomerSwitchCreatePanel.tsx` | M | Förhandsvisning av start | Val av typ och datum | Båda |
| `components/admin/customers/SupplierSwitchBusinessView.tsx` | L | Nya värden | Nya värden | Alla |

**Leverantörsbyte**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `lib/customer-operations/automation.part-1.ts` | M | Rättad begäran är ett eget jobb | Avtalets id följer med | Båda |
| `lib/customer-operations/automation.part-2.ts` | L | Två koder för sändfönster | Gemensam kontroll | Vår, om den täcker båda koderna |
| `lib/customer-operations/automation.part-3.ts` | **S** | Jobbet är bundet till sin begäran, utgånget datum | Eget bolag byter inte till sig självt, ny kontroll, förberedelse | Main:s bindning först, sedan våra steg |
| `lib/customer-operations/customerSiteProcessContext.ts` | M | Säkrare filter | Typ av start, fler rader | Båda. AVT-096 och 097 måste finnas kvar |
| `lib/customer-operations/supplierSwitchOrchestration.ts` | **S** | Nytt datum för utgånget byte | Typkrock, väntande anläggning | Båda. Vårt datumgolv gäller även det nya datumet |
| `lib/customer-operations/switchReadiness.ts` | **S** | Kontroll av köat byte, tidig start | Typ av start, spärrad kund | Båda. Hämta alla kolumner |
| `lib/operations/businessActions/startSupplierSwitch.ts` | **S** | Kontroll av underlag innan nyckeln förbrukas | `ensureSwitchSendBasis` | En kontroll före nyckeln. Miljön läses på ett ställe |
| `lib/operations/db.part-1.ts` | L | Avtal och mätpunkt | Avtal | Main:s form |
| `lib/operations/db.part-2.ts` | **S** | `planSwitchStart`, signerat startdatum | Ångertid och annan kunds slut som golv | En startmotor: main:s plan med våra två golv |
| `lib/operations/edielAutomation.ts` | **S** | Köat byte har egen väg | Samlad stoppväg | Till Ediel-sessionen för granskning. Båda |
| `app/admin/operations/actions.ts` | M | Kontroll av bolag, ny prövning | Svensk text, typ av start | Main:s prövning med vår text och regel |
| `app/admin/operations/switches/page.tsx`, `switches/[id]/page.tsx` | M | Gemensam bedömning av listan | Egen bedömning och paus | Main:s, utökad med typ av start. Behåll vår paus |
| `app/admin/ediel/actions.part-4.ts` | **S** | Miljön tas från bolaget, aldrig från formuläret | Miljön kan väljas | Main vinner. Till Ediel-sessionen |
| `app/admin/ediel/route-readiness/actions.ts`, `page.tsx` | M | Öppna stängda vägar | Bekräfta tom underadress | Båda. Till Ediel-sessionen |
| `app/api/internal/customer-operations/cron/route.ts` | M | Släpper väntande avtal | Kopplar mätpunkt, avtalsbyte | Alla steg, main:s först |

**Drift, plattform, portal och webb**
| Fil | Grad | Main | Vi | Förening |
|---|---|---|---|---|
| `app/admin/companies/[id]/page.tsx` | L | Råd om mejl | Tydligare avsändare | Båda. Rätta AVT-050 samtidigt |
| `app/admin/companies/[id]/users/page.tsx` | M | Två rollval | Ett rollval | Vår |
| `app/admin/manual-requests/page.tsx` | L | Texter för mejlfel | Texter för databasfel | Båda |
| `app/admin/operations/grid-owner-requests/[id]/page.tsx` | L | Ord | Ord | Vår |
| `app/admin/operations/tasks/UnderlayCorrectionDecision.tsx`, `correctionActions.ts` | M | Fler åtgärder | Omfakturering | Båda |
| `app/admin/operations/tasks/page.tsx` | M | Vägledning, version av uppgift | Sista dag, ångerbeslut | Båda. Main:s version måste skickas med |
| `app/admin/platform/api-clients/actions.ts` | M | Besked om inaktivt bolag | Säkra feltexter | Vår med main:s villkor |
| `app/admin/platform/go-live/[companyId]/page.tsx`, `approval-actions.ts` | M | Nytt godkännande av drift | Automationskonto, säkra feltexter | Main:s godkännande plus vår kontroll |
| `app/admin/work-queue/page.tsx` | L | Råd, teknisk del bara för Gridex | Sista dag | Båda |
| `lib/admin/adminPathAccess.ts` | L | Nya sidor | Nya sidor | Alla |
| `lib/customer-portal/db.ts` | **S** | Mätpunkt visas bara för rätt kund | Tidigare kund ser sin gamla mätpunkt, 36 månader | Main:s ägarkontroll på levande punkter. Vår historik bara via överlämningen |
| `lib/customer-portal/format.ts`, `types.ts` | M | Krediterat belopp, nätbolagets rättning | Avdragna kreditnotor, ersatt faktura | Båda texterna. De beskriver olika saker |
| `lib/website/customerApplicationCommunication.ts` | **S** | Tidig start | Information före avtal, ångerrätt per kundtyp | Båda i samma signaturunderlag |
| `lib/website/customerApplicationCore.ts` | M | Datum ger inte inflytt | `websiteSupplyStart` | Vår, om main:s fall är grönt |
| `lib/website/customerApplicationProcess.ts` | **S** | Avtalet kan väntas in, eget commitsteg | Signering krävs, säljkanal | Flytta våra steg in i main:s `customerApplicationCommit.ts` |
| `lib/website/customerApplicationShared.ts` | M | Gemensam datumräkning | Svensk dag | Main:s, som även ska utgå från svensk dag |
| `lib/website/customerApplicationStatus.ts` | L | Läget väntar | Ingen egen rad här | Main:s |

### C3. Krockar i sak
1. **Tidig start finns i två register.** Main frågar bara kundtypen `private` och läser bara sitt eget register. Vi har ett annat. Slås de ihop rakt av kan kunden få två rutor, och varje sida missar den andras bevis. Välj ett register. Det måste omfatta enskild firma (ägarbeslut).
2. **Startdatum räknas på två sätt.** Main använder det signerade datumet. Vi använder ångertid och annan kunds slut som tidigaste dag. Main:s nya datum för ett utgånget byte går runt vårt golv om det inte läggs in.
3. **Väntande avtal.** Ett avtal som väntar är inte tecknat. Vår bekräftelse, kopia och ångertid får inte starta förrän det är tecknat.
4. **Fakturaavgift.** Main har kvar fältet. Ägarens beslut är att avgiften är borttagen.
5. **Tillval.** Main:s rad `length > 0 ? … : offer` får inte komma tillbaka.

### C4. Filer som slås ihop automatiskt men behöver läsas
Störst ändring på båda sidor: `lib/email/emailOutbox.ts`, `lib/customers/documentAiExtraction.ts`, `app/admin/contracts/actions.ts`, `lib/billing/invoiceApprovedDispatch.ts`, `lib/customer-operations/manualGridOwnerFollowUps.ts`, signaturens `actions.ts`, `lib/operations/switchStartDate.ts`, `lib/website/customerApplicationOnboarding.ts`, `app/api/v1/contracts/route.ts`, `lib/rbac/catalog.ts`. Jag har inte läst dem i hopslagen form.
Vi har tagit bort `app/admin/pricing/actions.ts` och ett test. Main har inte ändrat dem.
En grov sökning visade inga saknade namngivna importer i den hopslagna koden. Det ersätter inte typkontrollen.

# Sammanfattning enligt REGLER.md

## 1. Fungerar
De flesta av de 102 punkterna är klara i vår gren. 534 tester är gröna. Main är starkare på lås, felhantering, aktörstest och marknadsdygn.

## 2. Fynd
**P0, uppstår vid hopslagning**
1. Sju identiska versionsnummer och överskrivna funktioner (C1). Rättning: numrera om och bygg våra ändringar på main:s nyaste funktioner. Lägg till ett test som jämför funktionerna efter att alla migreringar körts.

**P1**
2. Main: en återkallad fullmakt kan bli giltig igen när samma referens skickas på nytt. `lib/customer-portal/tenantSync.ts:1165-1192` uppdaterar raden utan att pröva dess läge. Rättat hos oss.
3. Main: kampanj, prisjämförelse, avrundning och tillval räknas fel (AVT-012, 014, 048, 049). Rättat hos oss.
4. Main: knappen saknar text om betalningsskyldighet (AVT-095). Rättat hos oss.
5. Båda: slutbesked skickas inte på nytt när slutdatumet ändras (AVT-054). Rättning: jämför även slutdatumet.
6. Main: spärrad ny kund sparas med `pending_review`, men `customers_status_check` (`supabase/schema.sql:33331`) tillåter inte värdet. Skapandet bör därför misslyckas. Läst i koden, inte kört. Rättat hos oss.
7. Hopslagning: tidig start i två register och två startmotorer (C3).

**P2**
8. Båda: trasig länk och publicering av arkiverad text (AVT-050).
9. Oss: gammalt formulär med förval (AVT-005) och dubbel loggrad (AVT-007).
10. Båda: låsta prisrader syns inte på kundkortet (avtalsplanen rad 11).
11. Oss: upp till 13 rader kan visa interna feltexter (H58). Räknat med sökning på `error.message`, inte läst rad för rad.

## 3. Vilken sida bör vinna
- **Vi:** pris, avtal, juridisk text, fullmakter, ångerrätt, signeringssida, kreditering och betalsätt.
- **Main:** månadslås, fel per kund, marknadsdygn, aktörstest, arkivbevis, val av miljö, krypterade vägar, gallringskontroll och all Ediel-kod.
- **Båda måste byggas ihop:** underlagsmotorn, startdatum, tidig start och importen av signerade avtal.

## 4. Beslut för ägaren
1. AVT-072: ska en nyare fullmakt som väntar stoppa en äldre som gäller?
2. AVT-091: räcker kundens intyg om nätavtal, eller ska det stoppa bytet?
3. H73: vilken roll ska få registrera bortfall av balansansvar?
4. Vilka av H80-H86 och H152-H156 ska byggas, och vilka ska strykas?

## 5. Hann inte
- Dokument 02-05 i tender-sagan och hela huvudplanen rad för rad. H-punkterna utgår från listan 2026-12-22 och riktade kontroller i koden.
- AVT-101, webbens repo, driftdata, svar från Capway och Nordfin.
- Lagtext vid källan.
- Provkörning av den hopslagna koden och migreringarna.
- Hela innehållet i de filer som slås ihop automatiskt.
