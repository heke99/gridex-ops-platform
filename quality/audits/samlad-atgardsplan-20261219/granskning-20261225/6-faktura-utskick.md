# Faktura, betalning och utskick
main = `5eb5f351fe`, vår gren = `60690029a5`. Bara läsning. `M/` = `bas-main/supabase/migrations`, `V/` = `granska/supabase/migrations`.

**Svar i korthet:** Main har en bättre månadskörning, kundbytesfaktura och hantering av rättade mätvärden. Main kan inte fakturera om efter vanlig kredit och saknar manuella rader, betalregister, återbetalning, betalsätt och lagtext på fakturan. Båda behövs. Vår gren kan inte läggas på som den är: 8 databasfunktioner skulle ersättas så att mains version försvinner utan felmeddelande, och flera migreringar stoppar.

## 1. Fungerar
- Prisberäkningen ger samma öre i båda träden (avsnitt 6). Varje rad avrundas en gång, moms räknas på summan per momssats.
- Main: månadslås och omstart utan dubbletter (`lib/billing/monthLease.ts`), dygnskontroll av förbrukning, slutfaktura till tidigare kund, stopp av utkast och export när mätvärden rättats, hel kredit via servern (18.7).
- Vår: kredit, omfakturering, kreditnota, avdrag på nästa faktura, återbetalning, betalregister, manuella rader med två personer, betalsätt, lagstadgad fakturainformation, uppskattad förbrukning, förlängningspåminnelser.
- Klagomålsspärren vid frånkoppling finns i båda (`lib/customer-legal/complaintBlock.ts`, `disconnectionReview.ts`).
- Kunden ser inte makulerade utkast (`void`) i portal eller API i något av träden: bara en fast lista av lägen visas.
- SMS: ingen sändning finns i något av träden.

## 2. Fynd
### P0 (vid sammanslagning)
**F1. Våra migreringar skriver över mains rättningar.** Gäller sammanslagningen. Se tabellen i avsnitt 4. Värst:
- Kundbytesspärren (19.0): `V/20261231990100` godtar vilken tidigare leverans som helst för kunden på mätpunkten. Main kräver exakt leverans och avtal.
- Planerad utflytt: samma fil räknar med `Europe/Stockholm`; main använder marknadens fasta tid. En timme fel på sommaren.
- Portalens förbrukning per månad kan skilja sig från fakturan, eftersom mains 20.7 och 21.4 skrivs över.
- Hel kredit (18.7) skrivs också över av `V/20261231380000`, men vår `V/20261231890500` löser samma behörighetsfel på ett annat sätt. Troligen inget fel, men prova hel kredit via servern efter sammanslagningen.
- **Rättning:** numrera våra efter `20270120640001`, utgå från mains funktion och lägg till bara vår del. Kör sedan mains och våra SQL-tester för varje funktion i tabellen.

### P1
**F2. "Krediterad" godtas utan kredit.** Main. `M/20261226500000` rad 1055 och framåt kräver bara en ifylld text. Systemet kollar inte att fakturan är krediterad. Månaden räknas om och kunden kan få betala två gånger. Vår `V/20261231999998` kräver hel kredit när fakturan finns i systemet. Vår bör vinna.

**F3. Ingen väg att fakturera om i main.** Fel pris, avgift eller avtal går inte att debitera om efter kredit: `underlay_finance_hold_v1` (`M/20261223820000:221`) räknar även en krediterad faktura som "fakturerad". 18.7 gäller bara rättade mätvärden. Vår `gridex_rebill_underlays_v1` behövs.

**F4. P2-A samlingsfaktura finns i båda.**
- Vår: hela samlingsfakturan krediteras och en anläggning avgörs som "krediterad". Den får nytt underlag i månadskörningen. Omfaktureringen kräver sedan alla anläggningar (`V/20261231999100:285`) och stoppar med `invoice_rebill_period_has_underlay` (rad 344). Övriga anläggningar kan då aldrig faktureras.
- Main: värre. Bara den anläggning som har en rättelse kan räknas om. För de andra finns varken uppgift eller väg.
- **Rättning:** en anläggning på en krediterad samlingsfaktura ska alltid gå via omfaktureringen, och omfaktureringen ska hoppa över anläggningar som redan har nytt underlag men markera dem som klara.

**F5. Engångsavgift försvinner när utkast makuleras.** Main; vår får det vid sammanslagning. Avgiften skrivs i `contract_charge_ledger` när priset låses (`M/20261129215200:573`). `gridex_release_corrected_underlay_v1` släpper priset (`M/20261226500000:785`) men tar inte bort raden. Nästa beräkning hoppar över avgiften (`lib/pricing/priceSourceResolver.ts:310`). Startavgiften faktureras aldrig. Samma sak när beslutet "krediterad" leder till vanlig ny beräkning (båda). Vår omfakturering (`999100:355`) och vårt återöppnade utkast (`965000:313`) gör rätt. **Rättning:** ta bort raden på samma sätt i mains funktion och i beslutet.

**F6. Vår kod känner inte till `void`.** Sammanslagningen. Main inför läget för makulerade utkast. Vår kod undantar bara `cancelled`: `V/20261231999100` (rad 160, 320, 421, 439), `892000:170`, `965000:282`, `999410:18`. Ett makulerat utkast räknas som levande faktura, så omfakturering nekas och "helt krediterad" blir falskt. **Rättning:** undanta `void` överallt, även i `invoiceReviewPrepare.ts:95` och `invoiceReviewData.ts` (den senare i båda träden, kontrollera avsikten).

**F7. Fakturan saknar lagstadgad information.** Main. Ingen kod för den hittades i fakturadelen. Från 2027-01-01 kräver 12 kap. 12 § förordning 2026:1522 bland annat leveranspunktens kod, avtalets giltighetstid, uppsägning, klagomål och tvistlösning. Vår `lib/billing/invoiceLegalInformation.ts` väljer regelverk efter fakturadatum. Vår behövs före årsskiftet.

**F8. Kundmejl från plattformens adress.** Main skickar kundmejl via reservavsändare när bolagets domän inte är verifierad. Strider mot ägarbeslutet. Vår håller mejlet och skapar uppgift (`lib/email/verifiedSenderRule.ts`). Vår bör vinna för kundmejl, main för driftlarm.

### P2
**F9. Studs ger ingen uppgift.** Båda. `lib/email/resendWebhookEvents.ts` sparar studsen och den syns på kundkortet, men ingen uppgift skapas. Ett förlängningsbesked kan stå som skickat fast det studsat. **Rättning:** uppgift "skicka på annat sätt" för förlängning, ånger, uppsägning, kreditnota och faktura.

**F10. Kredit saknar knapp.** Main. `app/api/internal/invoices/[id]/credit/route.ts` finns men ingen knapp för enskild faktura hittades. Vår har knappen.

**F11. Roller.** Main styr beslutet med `billing_underlay.write`, inte med rollerna. Vår `V/20261231986100` ger rätten till ägare och bolagsadmin. Behåll vår. Personligt tilldelad rätt fungerar fortfarande.

**F12. Betalsätt når inte leverantören automatiskt.** Vår (main saknar funktionen). Personal ändrar hos Capway/Nordfin och kvitterar. Det är rätt tills leverantören svarat om fält (`paymentMethods/providerQuestions.ts`).

## 3. Där vi gör olika
| Funktion | Bör vinna | Varför |
|---|---|---|
| Månadskörning, lås, omstart | Main | Skydd mot dubbel körning, saknas hos oss |
| Dygnskontroll av värden | Main | Stoppar negativa och orimliga dygn. Ska även gälla våra uppskattningar |
| Prisfönster | Båda | Main: fast marknadstid. Vår: förlängningspris, månadsavgift en gång, timmen vid månadsskifte. Båda skapade filen `underlayPriceWindows.ts` |
| Slutfaktura vid flytt | Main + våra undantag | Exakt leverans måste krävas |
| Kreditera hel faktura | Vår + mains 18.7 | Vår klarar avdrag och betalt belopp |
| Fakturera om | Vår | Main saknar |
| Makulera utkast, stoppa export | Main + F5, F6 | Vår saknar stopp i exportfil |
| Uppskattad förbrukning | Vår | Main saknar avräkning med sparade fakturarader |
| Fakturaavgift | Vår | Borttagen enligt ägaren; 9 kap. 27 § ellagen förbjuder avgift för fakturan |
| Självfakturering | Main | Saknas hos oss |
| Manuella rader, betalningar, återbetalning, betalsätt | Vår | Main saknar |
| Kundmejl | Vår | Ägarbeslut |

Filkrockar: `lib/billing/` billingGate, invoiceFileExport, invoiceReadiness, invoiceReviewPrepare, meterValueBillingMatcher, underlayCorrectionDecision, underlayCorrectionTask, underlayEngine, underlayIntervals, underlayPeriodOverlap, underlayPriceWindows; samt sidor under `app/admin/billing`.

## 4. Databasfunktioner som båda ändrar
"Skriver över" = tyst förlust av mains rättning. "Stoppar" = migreringen avbryts. Gäller om våra körs efter mains.
| Funktion | Main | Vår | Följd |
|---|---|---|---|
| `gridex_issue_single_invoice_credit_v1` | 587001: kontrollerar summan direkt | 380000 ersätter; 998100, 998500; 890500 löser samma fel | Skriver över, troligen ofarligt |
| `gridex_enforce_customer_contract_chain_v1` | 600000: exakt leverans + avtal | 990100 ersätter, lösare | Skriver över |
| `gridex_transfer_metering_point_customer_v1` | 542100: exakt marknadstid | 990100, 990300 ersätter, hela dagar | Skriver över |
| `planned_move_out_supply_window_v1` | 577101: fast marknadstid | 990100 ersätter, överlämning mellan kunder | Skriver över |
| `portal_consumption_supply_windows_v1`, `portal_site_monthly_consumption_v1`, `gridex_portal_consumption_authority_v1` | 627000, 627100: samma månad som fakturan | 990100 ersätter | Skriver över; portal och faktura visar olika |
| `gridex_store_billing_underlay` | 577101: utflytt slutar 24.00 | 341000, 892000, 995300, 999990 | Stoppar (341000 kontrollerar gammal text) |
| `gridex_set_metering_billing_gate` | 577101 | 341000, 995300 | Stoppar |
| `gridex_portal_relationship_state_v1` | 26500000: hoppar över `void` | 580000 kontrollerar gammal text | Stoppar |
| `gridex_finalize_admin_imported_signed_agreement_v1` | 0101100000, 639001 | 551000, 862000, 985200, 986000 | Stoppar (avtalsområdet) |
| `gridex_finalize_customer_contract_signature_v2` | 0101100000: spärr för ny försäljning | 260000, 771000 ersätter | Skriver över (avtalsområdet) |
| `gridex_decide_billing_underlay_correction_v1` | 26500000 ersätter; 587001 | 999998: kräver hel kredit | Bör gå att slå ihop, prova |
| `gridex_begin_invoice_file_transfer_v1` | 26500000: stopp vid rättelse | 998600: faktura utfärdas vid leverans | Prova |
| `ordinary_ended_supply_v1` | 577001, 636001 | 980000 byter namn och bygger ovanpå; 981000, 982000, 995300 | Bra efter main; stoppar main om våra körs före |
| `ordinary_ended_pricing_v1` | 636001 | 980000 likadant | Samma |
| `supply_period_source_basis_v1` | 629001 | 980000 | Prova |
| `gridex_register_customer_lifecycle_decision_v1` | 0101100000 ersätter | 922000: klagomålsspärr | Prova |

Fyra till ändras på båda håll men hör till andra områden: `gridex_apply_exact_z02_core_before_current_source_v1`, `gridex_assert_verified_site_owner_for_manual_outbox`, `gridex_materialize_company_operational_routes`, `canonical_approve_first_live_send_v1_unchecked`. De två Ediel-delarna: till Ediel-sessionen.
Om våra i stället körs i nummerordning (före mains 2027-filer) stoppar mains `20270120587001`.
Listan bygger på textjämförelse av migreringarna, inte på en körd databas.

## 5. Beslut för ägaren
A. Ska studsade viktiga mejl (förlängning, ånger, uppsägning, faktura) bli en uppgift eller skickas med brev automatiskt? Förslag: uppgift.

Inget nytt beslut behövs om hel månadsavgift vid flytt: avtalsmallen säger hel avgift per påbörjad månad (`starter-templates/fastpris.private.md` 3.2). Personligt tilldelade rättigheter gäller som förut enligt `V/20261231986100`.

## 6. Handräknade exempel
Exempel 1–4 och de nya fakturorna i 5 är även körda i båda trädens prisfunktioner; alla gav samma svar. Priserna är påhittade.
1. **Fast:** 1 234,567 kWh × 0,895 = 1 104,94. Månadsavgift 39. Netto 1 143,94, moms 285,99, **1 429,93 kr**.
2. **Rörligt månad:** 850 × 0,6234 = 529,89. Påslag 5 öre = 42,50. Avgift 39. Netto 611,39, moms 152,85, **764,24 kr**.
3. **Tim:** 1,2 × 0,50 + 0,8 × 1,10 + 2,0 × −0,05 = 1,38. Påslag 4 kWh × 5 öre = 0,20. Netto 1,58, moms 0,40 (0,395 avrundas upp), **1,98 kr**. Jag vägde timmarna för hand och matade in medelpriset; hämtningen av timpriser är inte körd.
4. **Kundbyte 16 januari:** A 300 × 0,80 + 39 = 279, moms 69,75, **348,75 kr**. B 340 × 0,90 + 39 = 345, moms 86,25, **431,25 kr**. Hel avgift för båda enligt avtalsmallen.
5. **Kredit och ny debitering:** 100 kWh × 1,00 = 100 + moms 25 = 125. Kredit −125 (−100, −25). Ny mängd 94 kWh: 94 + 23,50 = **117,50 kr**. Skillnad −7,50. Main utan kontroll (F2): kunden kan få 125 + 117,50 = 242,50.
6. **Samlingsfaktura (F4):** A 125 och B 250, summa 375, allt krediteras. A rättas till 117,50. I dag faktureras 117,50 och B:s 250 kr aldrig. Rätt: 367,50.

Tester körda: `quote-equals-invoice` i vår gren 39 av 39, `r4456-invoice-correction-chain` i main 3 av 3.

## 7. Regler
Läst i lokal kopia av källan:
- Slutfaktura inom sex veckor vid leverantörsbyte: 9 kap. 13 § [ellagen 1997:857](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/ellag-1997857_sfs-1997-857/); från 2027-01-01 12 kap. 9 § elmarknadslagen (2026:1281).
- Uppmätt förbrukning i första hand, annars beräknad: 9 kap. 24 § ellagen. Ingen avgift för faktura: 9 kap. 27 §.
- Från 2027-01-01: minst en faktura per kvartal med fjärravläst mätare, annars en per år (12 kap. 10 §), fakturans innehåll (12 kap. 12 §), förordning 2026:1522.

Antagande, inte läst nu: innehållet i en kreditnota enligt 17 kap. 22 § mervärdesskattelagen (2023:200).

## 8. Hann inte
- Köra migreringarna i en databas. F1, F4, F5 och F6 är läsning av kod, inte körda fel.
- Capways och Nordfins filformat fält för fält, inkassokrav, och frånkoppling hela vägen.
- Sexveckorsgränsen för slutfaktura i mains kod, dubbelutskick vid samtidiga körningar och mejlmallarnas text.
- Öppna riksdagen.se direkt; lokala kopior användes.
