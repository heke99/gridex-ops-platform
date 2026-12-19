# Åtgärdsplan: fakturakedjan från mätvärde till skickad faktura

Underlag för gemensam planering mellan Claude-agenterna. Skriven 2026-12-19 mot main `75840945`.
Planen bygger på två granskningsomgångar i läsläge. Ingen produktkod är ändrad. Tester kördes inte i
granskningsmiljön (inga installerade beroenden), så alla fynd bygger på kodspårning och handräknade exempel.

Statusord i planen:

- **BEKRÄFTAD**: spårad i koden, och huvudgranskaren har stickprovat raden.
- **TROLIG**: mekanismen är klar, men effekten i data eller hos Capway är inte kontrollerad.
- **BESLUT**: kräver ägarens ställningstagande innan någon skriver kod.

---

## 1. Samarbetsregler för detta arbete

Reglerna kommer från `AGENTS.md` och gäller utan undantag.

1. **Reservera före skrivning.** Ett arbetspaket (FK-xx nedan) har en ägare åt gången. Reservera i
   samordningsärendet på GitHub (se avsnitt 8) med paket-ID, gren och exakta filer innan du ändrar något.
   Kontrollera först öppna PR:er och `.agent-memory/handover.md`.
2. **En skrivare per fil.** Flera paket rör samma filer (tabellen i avsnitt 6). Den som har filen lämnar
   över med en avgränsad överlämning innan nästa skriver.
3. **Små PR:er, ett paket per PR.** Test först. Varje effekt har ett beteendetest som anropar koden, inte
   strängmatchning av källkod.
4. **Migrationer bara framåt.** Ändra aldrig en migration som redan körts. Databastyper genereras av den
   befintliga databasproducenten, inte av varje agent.
5. **Två oberoende slutgranskare** på exakt slutversion, och grön obligatorisk CI, före merge. Den som har
   skrivit koden granskar inte sin egen slutversion.
6. **Ingen produktion utan ägarens beslut.** Det gäller även läsfrågor mot produktionsdata, riktiga utskick
   till Capway och ändringar i Capway-konton.
7. **Bolagsisolering är kritisk.** Varje läsning och skrivning ska filtreras på rätt bolag. Varje paket
   behöver ett test där bolag A inte ser eller påverkar bolag B.
8. **Dokumentation.** En rad per merge i `.agent-memory/handover.md` (med rollminne och filansvar enligt
   reglerna), och status i samordningsärendet.

---

## 2. Vad som är gjort

### 2.1 Granskning (denna session)

| Del | Resultat |
|---|---|
| Mätvärden → faktureringsunderlag | Granskad. 4 fynd (U1–U4). |
| Prissättning: avtal, spotpris, påslag, rabatter, moms, energiskatt | Granskad. 7 fynd (P1–P7). |
| Faktura och utskick via Capway, säljaruppgifter, lagkrav | Granskad. 6 fynd (C1–C6). |
| Fakturafil (Nordfin, neutral fil) och samlingsfaktura | Granskad. 6 fynd (N1–N6). |
| Fakturakopia, kundportal och kundkort i admin | Granskad. 3 fynd (K1–K3). |
| Tio öppna PR:er från andra Claude-sessioner | Granskade. Resultat i avsnitt 3. |

### 2.2 Redan levererat på main (relevant för fakturering)

| Leverans | Vad den gör |
|---|---|
| #1304 (BILLNEG01.04) | Kreditnota för enskild faktura, hel eller delvis, i egen nummerserie. Bara internt, se C3. |
| #1314 | Avtalets momssats följer med rätt hela vägen. |
| #1413 | Capways numeriska betalstatus valideras innan statusflaggorna tolkas. |
| #1418 | Uppföljningen av fakturablockerare fortsätter även när en rad fallerar. |
| #1420 | Visar skillnaden mellan godkänd och utfärdad helkredit. |
| #1472 | Capway verifierar juridisk utställare för separata arbetsytor. |
| #1506 | Bara Gridex kan importera och låsa månadens spotpris. |
| Migreringar 20261203100200 och 20261203100600 | Minst 20 dagars betaltid. Konsumentfakturor förfaller tidigast den 28:e, med dokumenterad avvikelse som enda undantag. |
| Migreringar 20261123215600–20261124035200 | Capway-utskick reserveras en gång. Oklara svar stäms av i stället för att skickas igen. Kvittot sparas. |
| Godkännandeflödet | Fakturan fryses vid attest: belopp, kund och betalvillkor. GDPR art. 18-spärr prövas före utskick. |

### 2.3 Verifierat korrekt (ska inte göras om)

- Sommartid (dygn med 23 eller 25 timmar), tim- och kvartsvärden, exakta kWh-summor. Uppskattade värden faktureras aldrig.
- Produktion och förbrukning faktureras i separata underlag.
- Elområde, timpris viktat mot förbrukning, medelspotpris (tidsviktat aritmetiskt medel), påslag och elcertifikat.
- Omräkning mellan öre och kronor, kWh och MWh.
- Moms 25 % läggs på en gång och fördelas exakt på öret.
- Prisändring mitt i månaden blockeras i stället för att ge fel pris.
- Ingen energiskatt eller nätavgift på elhandelsfakturan. Det är rätt, eftersom nätägaren fakturerar den och samfakturering inte stöds.
- Capway: inga dubbelutskick. Webhooks routas och verifieras per bolag. Raderna skickas exklusive moms med momskod.
- Filvägen räknar fakturadatum och förfallodag i svensk tid.
- Nummerserie, Nordfins ClientId och utfärdare hålls per bolag. Ingen läcka mellan bolag hittades i kedjan.

---

## 3. Pågående PR:er som berör planen

| PR | Ägare | Läge | Vad som krävs |
|---|---|---|---|
| #1544 Avtalsrader och rabatter | Claude | Utkast | Rättar P1–P3. Grön CI saknas på aktuell head och de två sista commitarna är ogranskade. Behöver grön CI och två granskare på exakt head. |
| #1530 Betalningsfrister A11–12 | Codex | Utkast | Nämner själv att datumförskjutningen i `invoiceApprovedDispatch` vid midnatt återstår (= C2). Samordna FK-04 med Codex. |
| #1531 och #1487 Fakturainformation och slutfaktura | Codex | Utkast | Rör `lib/customer-legal/obligations.ts`, som FK-07 också behöver. En skrivare åt gången. |
| #1002 Leveransens marknadsgränser i underlag | Codex | Utkast sedan 2026-11-01 | Överlappar U2 (FK-09). Ta ställning till om den ska tas vidare eller ersättas. |
| #1537 Bolagets villkor och prisrader i avtalsbekräftelsen | Codex | Utkast | Rör prisraderna i bekräftelsen. Samordna med FK-12. |
| #1470 API-moduler | Claude | Öppen | Kundsupportmodulen kan kringgås via `POST /api/v1/events`. Rätta före merge. |
| #1468, #1469, #1471 API-planen | Claude | Öppna, gröna | Kan godkännas. För #1468 måste scopen för befintliga partnernycklar fyllas på före driftsättning. |
| #1546 Fullmakt och intag | Claude | Öppen | Kan godkännas med en radrättning (`revoked` i förkontrollen). |
| #1554 Kundtexter om byte | Claude | Öppen | Rätta titeln. `z05`-felet beror på testets tidszon och ska rättas i en egen PR. |
| #1513 Stilfil och #1505 revisionslogg | Claude | Öppna | Uppdatera mot main. #1505 behöver byta bas till main och få nya databastyper. |
| #1299 admin_users | Claude | Utkast | Bygg om på aktuell main med ny migrationsversion. |

---

## 4. Beslut som ägaren behöver ta (våg 0)

| ID | Fråga | Påverkar |
|---|---|---|
| B1 | **Capway-specifikation.** (a) Tolkas `itemNetAmount` som styckpris eller radbelopp när `itemCount` är antal kWh? (b) Skriver Capway ut säljarens juridiska namn, org.nr, momsnummer och F-skatt från klientkontot? (c) Vilka kanalkoder gäller för papper och e-faktura? (d) Hur skickas en kreditnota: kreditdebt, egen endpoint eller annullering? (e) Går faktura-PDF att hämta via API? | FK-01, FK-02, FK-06, FK-11, FK-14 |
| B2 | Månadsavgift för aktiva dagar: ska valet fungera eller tas bort ur formuläret? | FK-12 |
| B3 | Fakturaavgift på samlingsfaktura: en per faktura eller en per anläggning? | FK-12 |
| B4 | Medelspotpris: stämmer tidsviktat aritmetiskt månadsmedel med villkorstexten? | Villkor och kommunikation |
| B5 | Blandad månadsfil (enskilda och samlingsfakturor): bygga fullständiga rader eller stoppa blandningen? | FK-10 |
| B6 | Ska den neutrala filen få nummerserie, eller ska bara Nordfin och Capway användas skarpt? | FK-10 |
| B7 | Får vi göra läsfrågor (bara antal) i produktion för att mäta omfattningen? Se D1–D5. | Prioritering |
| B8 | Ska enskilda fakturor få en egen PDF-kopia från Gridex, eller ska kopian hämtas från Capway? | FK-06 |

**Datakontroller efter beslut B7 (bara läsning, bara antal):**

- **D1:** antal skickade Capway-fakturor som saknar `customer_invoice_lines`.
- **D2:** antal avtal med valda tillval i camelCase (P1).
- **D3:** antal fakturor skickade kl. 00–02 svensk tid (C2).
- **D4:** antal avtal av typen `hourly_spot` utan upplösning (P6).
- **D5:** antal krediterade fakturor där Capway fortfarande driver originalbeloppet (C3).

---

## 5. Kvar att göra: arbetspaket

Prioritet: **P0** ger fel faktura eller fel pengar till kund, **P1** är lagkrav eller saknad funktion, **P2** förbättring.

### Våg 1: rätt faktura till rätt kund (P0)

**FK-01. En gemensam leveransväljare för adress, e-post, mottagare, referens och kanal** (C1, N5, N6-kanal)

- **Problem.** Capway-payloaden läser kundkolumner som inte finns (`street`, `postal_code`, `city`,
  `full_address`, `invoice_channel`, `vat_number`). Capway får därför ingen postadress, fel e-post (`email`
  i stället för `invoice_email`) och alltid kanalen e-post. Filvägen och beredskapskontrollen väljer adress
  på olika sätt (legacy-läge).
- **Bevis.** `lib/integrations/billing/capway/payloadBuilder.ts:179-217`, `capway/auth.ts:171`,
  `lib/billing/invoiceApprovalSnapshot.ts:28-30`, `lib/billing/effectiveInvoiceDelivery.ts:130-141`,
  `lib/billing/billingReadiness.ts:196,213`.
- **Klart när.**
  - En enda väljare används av beredskapskontroll, fakturadokument, fil och Capway.
  - Ordningen är fastställd: avtalets uppgifter, sedan kundens faktureringsprofil, sedan anläggningen.
  - Kundens valda leveranssätt styr kanalen, med koder enligt B1c.
  - Godkännandesnapshotet fryser de riktiga kolumnerna (`billing_*`, `invoice_email`, avtalets mottagare och referens).
  - Testerna har riktiga adresser och prövar både papper och e-post.
- **Observera.** Snapshotets kolumnlista jämförs i godkännande-SQL:en
  (`gridex_approve_invoice_export_item_v1`), så paketet kräver migration och nya databastyper.
- **Beroenden.** B1c.

**FK-02. Kreditnota till Capway** (C3)

- **Problem.** `gridex_issue_single_invoice_credit_v1` markerar bara fakturan som krediterad internt.
  Capway fortsätter driva in originalbeloppet.
- **Klart när.** En kreditnota för en Capway-faktura skickas till Capway en gång, med samma reservations-
  och avstämningsmodell som vid skapande. Kvittot sparas, och Capways status speglas tillbaka.
- **Beroenden.** B1d och FK-03, eftersom krediteringen kräver fakturarader.

**FK-03. Spara fakturaraderna på kundens faktura vid utskick** (K2, N7)

- **Problem.** Inget i flödet skriver `customer_invoice_lines` för enskilda fakturor. Portalen visar bara
  totalbeloppet, och enskild kreditering nekas (`single_credit_basis_v1` kräver rader).
- **Klart när.** Raderna kopieras från de låsta `pricing_preview_lines` i samma transaktion som fakturan blir
  utfärdad, både i Capway- och filvägen. Summan per momssats stämmer exakt mot fakturan, och raderna kan
  inte ändras efteråt (finansvakter).
- **Beroenden.** Inga. Bör göras tidigt, eftersom FK-02, FK-06 och FK-08 bygger på det.

**FK-04. Svensk tid för förfallodag och fakturadatum i Capway-vägen** (C2)

- **Problem.** `dueDate` räknas som UTC-tid plus antal dagar. Vid utskick kl. 00–01 (vintertid) eller
  00–02 (sommartid) blir förfallodag och fakturadatum en dag för tidiga, och konsumentfakturor kan få den
  27:e i stället för den 28:e. Återförsöken körs dygnet runt.
- **Bevis.** `lib/billing/invoiceApprovedDispatch.ts:438-447`, `left(dueDate,10)` i
  `gridex_reserve_direct_capway_invoice_v1`.
- **Klart när.** Den registrerade förfallodagen (`invoice_due_date_rule_records`), `customer_invoices.due_date`
  och Capways `dueDate` är samma svenska kalenderdag. Fakturadatum är utskicksdagen i svensk tid. Test med
  utskick kl. 00:30 både vinter- och sommartid.
- **Samordning.** Codex #1530 listar detta som kvarstående. Reservera med Codex innan någon skriver.

**FK-05. En rättelse ska inte stoppa hela månadskörningen** (U1)

- **Problem.** Om källan till ett redan klart underlag ändras kastas `billing_source_finalized_underlay_requires_correction`
  eller `billing_underlay_qualified_source_mismatch`. Felet isoleras inte, så hela batchen rullas tillbaka
  och bolaget får inga underlag den månaden.
- **Bevis.** `lib/billing/underlayEngine.ts:1723-1747`, `lib/billing/monthlyAutomation.ts:130-163`.
- **Klart när.** Felet isoleras per underlag på samma sätt som `refusedPriceBasisContract`, och underlaget
  markeras `needs_review` med orsaken "rättelse krävs". Övriga kunder får sina underlag. Test med två
  kunder där bara den ena har en rättelse.

### Våg 2: fakturakopia, lagkrav och synlighet (P1)

**FK-06. Automatisk fakturakopia för varje faktura** (K1)

- **Problem.** Ingen kopia skapas för enskilda fakturor. Portalens PDF-väg visar bara en fil som någon
  annan har lagt dit, och den enda skrivaren (`upsertPartnerCustomerInvoice`) anropas bara av tester.
- **Klart när.**
  - Varje utfärdad faktura och kreditnota får ett fryst fakturadokument (som samlingsfakturans `freeze_customer_document`) med en PDF.
  - PDF:en sparas på den sökväg portalen redan förväntar sig (`billing-exports/companies/{bolag}/invoices/{faktura}.pdf`) eller via `customer_invoice_documents`.
  - Dokumentet innehåller säljare, köpare, rader, moms per momssats, förfallodag, OCR och lagkrävd information (FK-07).
  - Kopian syns för kunden i portalen och för elbolaget på kundkortet (FK-08).
- **Beroenden.** B8, FK-01, FK-03 och FK-07 för innehållet. `pdf-lib` finns redan som beroende.

**FK-07. Lagkrävd information på elfakturan** (C4)

- **Problem.** `invoiceInformation()` i `lib/customer-legal/obligations.ts:95-130` har inga anropare. Det
  gäller kostnad per timme eller kvart vid timpris, jämförelse med samma månad året innan, energimix och
  treårshistorik (EIFS 2024:2 7 §, EIFS 2025:4). Anläggnings-ID, avtalstyp och avtalets slutdatum skickas
  inte till Capway.
- **Klart när.** Informationen räknas fram när utkastet förbereds och fryses i beräkningssnapshotet.
  Fakturan stoppas om obligatoriska delar saknas. Informationen följer med till Capway (rad- eller
  dokumentfält enligt B1), till filen och till fakturakopian.
- **Samordning.** Codex #1531 och #1487 rör `obligations.ts`. Reservera filen eller bygg på deras gren efter merge.

**FK-08. Fakturor på kundkortet för varje elbolag** (K3)

- **Problem.** `app/admin/customers/[id]` läser aldrig `customer_invoices`. Fliken "Fakturor" visar bara
  underlagsstatus.
- **Klart när.**
  - Kundkortet listar kundens fakturor och kreditnotor inom valt bolag: nummer, period, belopp, förfallodag och status internt och hos Capway eller filmottagaren.
  - Varje rad har en länk till fakturakopian och till fakturadetaljen.
  - Behörighet krävs (fakturering, läsa), och ett test visar att bolag A aldrig ser bolag B:s fakturor.
- **Beroenden.** FK-03. FK-06 krävs för att kopian ska kunna visas.

**FK-09. Konsekvent tidsram i underlaget vid månadsskifte** (U2)

- **Problem.** Normaltid (UTC+1) och svensk tid blandas mellan månader. Första timmen faktureras aldrig när
  leveransen startar den 1:a under april–oktober, eller så faktureras en timme två gånger.
- **Bevis.** `lib/billing/underlayIntervals.ts:51-110`, `lib/billing/underlayEngine.ts:244-265, 884-914`.
  Unikheten för källvärden gäller bara inom ett underlag (`ux_billing_underlay_items_normalized_source`).
- **Klart när.**
  - Varje leveransperiod har en tidsram under hela sin livstid, och perioder laddas efter exakt tidpunkt.
  - Ett källvärde kan bara ingå i ett fakturerat eller låst underlag.
  - Test för start den 1:a på sommartid och för avslut i månaden efter.
- **Samordning.** Codex #1002 (utkast) överlappar. Ta beslut om den gamla grenen först.

**FK-10. Fakturafilen** (N1–N6)

- **N1:** blandad månadsfil ska ha fullständiga rader för enskilda fakturor, eller stoppas (B5).
  Bevis: `supabase/migrations/20261123210300_prepare_mixed_invoice_month_file.sql:165-168`.
- **N2:** löpande fakturanummer för den neutrala filen (B6). Bevis: `lib/billing/invoiceFileExport.ts:932`.
- **N3:** säljare (namn, org.nr, momsnummer, adress, bankgiro/IBAN, F-skatt) och köpare i filerna och i samlingsdokumentet.
- **N4:** OCR/betalningsreferens. Bevis: tom `PaymentReference` i `lib/billing/nordfinInvoiceXml.ts:106`.
- **N6:** kreditfaktura ska referera till originalfakturan. Tal skrivs som decimal, aldrig `1e-7`.
- **Klart när.** Varje punkt har eget test. Filen valideras mot Nordfins XSD (finns som blockerare i minnet).

### Våg 3: säljaruppgifter, pris och övrigt (P1/P2)

**FK-11. Säljaruppgifter till Capway** (C5)

- `claimantName` ska vara juridiskt namn (`legal_name`) även för fristående bolag.
- `creditorReference` får aldrig falla tillbaka till bolagets UUID. Saknas org.nr ska utskicket stoppas.
- Momsnummer och adress skickas om B1b visar att Capway inte har dem.

**FK-12. Pris efter #1544** (P4–P7)

- **P7:** korrigeringen ska utgå från de lagrade, kapade raderna på den preliminära fakturan.
- **P5:** fakturaavgift på samlingsfaktura enligt B3.
- **P4:** aktiva dagar enligt B2.
- **P6:** äldre `hourly_spot` utan upplösning ska prissättas per timme eller stoppas.

**FK-13. Underlag, smått** (U3, U4)

- **U3:** E73-begäran från autopilot och massutskick ska lagra svenska datum. Bevis: `utiltsSupplierRequest.ts:91-93`.
- **U4:** energiriktningen ska kontrolleras mot avtalet. Motor och databas ska tolka `net_production` på samma sätt.

**FK-14. Capway, smått** (C6 med mera)

- Antal och styckpris enligt B1a.
- `vatCodeForRate` ska stoppa i stället för att falla tillbaka till SE0 när momsbelopp finns.
- Förnamn och efternamn tas från `first_name`/`last_name` i stället för att namnet delas på sista ordet.
- Tak för `rounding` mot radsumman.
- Föreningar ska räknas som juridisk person.

**FK-15. Uppföljning av andra PR:er** (avsnitt 3)

- #1470 F1.
- #1546 en rad.
- #1554 titel och tidszonen i z05-testet.
- Uppdatera #1513 och #1505 mot main.
- Bygg om #1299.

---

## 6. Filer som flera paket rör (en skrivare åt gången)

| Fil | Paket |
|---|---|
| `lib/integrations/billing/capway/payloadBuilder.ts` | FK-01, FK-07, FK-11, FK-14 |
| `lib/billing/invoiceApprovedDispatch.ts` | FK-01, FK-02, FK-03, FK-04 |
| `lib/billing/invoiceApprovalSnapshot.ts` och godkännande-SQL | FK-01, FK-07 |
| `lib/billing/effectiveInvoiceDelivery.ts` | FK-01, FK-10 |
| `lib/billing/invoiceFileExport.ts`, `nordfinInvoiceXml.ts` | FK-01, FK-03, FK-10 |
| `lib/customer-legal/obligations.ts` | FK-07, Codex #1531, Codex #1487 |
| `lib/billing/underlayEngine.ts`, `underlayIntervals.ts` | FK-05, FK-09, FK-13, Codex #1002 |
| `lib/pricing/priceComponentCalculator.ts`, `engine.ts`, `priceSourceResolver.ts` | FK-12, #1544 |
| `app/admin/customers/[id]/*`, `components/admin/customers/*` | FK-08 |
| `supabase/schema.sql`, `database.types.ts`, manifest | Alla paket med migration. Bara databasproducenten. |

---

## 7. Föreslagen ordning och parallellisering

```
Våg 0  B1–B8 beslut  (ägaren + Capway)        D1–D5 datakontroller (efter B7)
Våg 1  FK-03 ─┬─> FK-02 (efter B1d)
              │
       FK-01 (efter B1c)        FK-04 (samordna #1530)        FK-05
       #1544 till merge (CI + två granskare)
Våg 2  FK-07 (samordna #1531/#1487) ─> FK-06 (efter B8, FK-01, FK-03) ─> FK-08
       FK-09 (beslut om #1002)          FK-10 (efter B5/B6)
Våg 3  FK-11  FK-12  FK-13  FK-14  FK-15
```

Kan köras parallellt direkt utan att krocka i filer:

- FK-03 (dispatch- och fil-SQL plus migration)
- FK-05 (underlayEngine)
- FK-15 (andra PR:er)
- FK-08:s läsdel (kundkortet), med en tom lista tills FK-03 är klar

FK-01 och FK-04 rör båda `invoiceApprovedDispatch.ts`. Antingen tar en agent båda, eller så görs FK-04 först.

---

## 8. Samordning

Förslag: ett GitHub-ärende "Fakturakedjan – samordning" som tavla. Varje agent skriver där:

```
CLAIM FK-xx | gren | exakta filer | förväntad migration ja/nej
STATUS FK-xx | PR | head | CI | granskare 1/2
RELEASE FK-xx | orsak
```

Den seriella leveransägaren slår ihop i ordning. Den här planfilen uppdateras bara av den som har den
reserverad. Status hålls i ärendet, inte i filen.

---

## 9. Inte verifierat

- Effekterna i produktionsdata (D1–D5).
- Capways faktiska tolkning av fälten (B1). Ingen testfaktura är skickad i denna granskning.
- Testsviterna är inte körda i granskningsmiljön. Varje paket ska köra riktade tester, typkontroll,
  migrationskontroll och OPS hardening före merge.
- Visning för företagskund kontra privatkund och SQL:ens egen omräkning av belopp (`verify_money_receipt_v1`).
