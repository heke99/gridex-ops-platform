# Avrundning av fakturabelopp (OPS-1811C-08)

## Beslut (ägaren, ordagrant i sak)

Gridex använder exakt decimalaritmetik för fakturabelopp. Full precision behålls för
kWh, enhetspriser och intervallbelopp fram till fakturaraden.

1. **Radnetto.** De oavrundade delbeloppen för varje fakturarad summeras och radens
   netto avrundas en gång till två decimaler, halva bort från noll
   (+0,005 kr → +0,01 kr, −0,005 kr → −0,01 kr).
2. **Moms.** De avrundade radnettona summeras per momssats. Momsen beräknas på gruppens
   sammanlagda underlag och avrundas en gång med samma regel. Brutto = netto + moms.
3. **Kredit och omdebitering.** Hel kredit spegelvänder originalfakturans låsta netto,
   moms och brutto exakt och refererar originalet. En ny faktura efter rättelse
   beräknas från det korrigerade underlaget. Utfärdade fakturor behåller sina sparade
   belopp (ingen backfill).
4. **En beräkning.** Förhandsvisning, fakturering och omdebitering använder samma
   beräkning. PDF, export och portal återger den utfärdade fakturans sparade belopp.

## Källor

- Halvöresregeln (halva bort från noll) är Gridex eget beslut.
- Moms per momskategori/momssats på summerat underlag följer Peppol BIS Billing 3:s
  modell (VAT breakdown per kategori och sats).
- Kreditfakturans referens till originalet följer Skatteverkets vägledning om
  ändringsfakturor (hänvisning till den ursprungliga fakturan).

## Implementering

| Väg | Kod |
| --- | --- |
| Exakt decimalmodul (BigInt-bråk, halva bort från noll) | `lib/pricing/exactInvoiceDecimal.ts` (`invoiceMinorUnits`, `roundInvoiceMoney`) |
| Radnetto + moms per momssats (förhandsvisning, fakturering, omdebitering, produktion, kredit-underlag) | `lib/pricing/pricePreviewBuilder.ts` `finalizePricingPreview` – en enda regel, `rounding: "invoice_decimal_v1"` styr bara taggning/kvitto mot SQL |
| Bas-, komponent- och produktionsrader | `basePriceCalculator.ts`, `priceComponentCalculator.ts`, `productionSettlement.ts` (exakt avrundning, inget flyttal ×100) |
| Gruppfaktura i SQL | `gridex_invoice_groups.project_invoice_group_vat_v1` (migration `20261129215200`): `numeric`, `round()` på numeric är halva bort från noll, moms per sats på löpande summerat underlag |
| Hel kredit | `lib/billing/fullCreditProjection.ts` spegelvänder den frusna dokumentets decimalsträngar exakt och binder originalets id/nummer/sha256 |
| PDF/export/portal | läser sparade belopp (`invoices`/`invoice_lines`, fryst gruppdokument) |
| Partner-API-rader utan moms | `lib/customer-portal/partnerInvoices.ts` använder samma exakta avrundning |

Kända undantag som inte räknar fakturabelopp: `intervalPricing.ts` evidensfältet
`amount_ex_vat` (hashat bevis, oförändrat för att inte bryta bevishashar);
`offerQuote.ts` årsuppskattning i offert; `nordfinInvoiceXml.ts` formatering av redan
sparade tvådecimalsbelopp (byte-stabil) och historisk reserv för rader som saknar
`amount_inc_vat`.

## Facit (TERM02.08 m.fl.)

| Fall | Netto | Moms | Brutto |
| --- | --- | --- | --- |
| Två rader 100,015 + 0,015 kr, 25 % | 100,02 + 0,02 = 100,04 | 25,01 | 125,05 (radvis moms gav 125,06) |
| Rad +0,005 / −0,005 kr | +0,01 / −0,01 | – | – |
| 25 %: 10,015; −0,015; 0,03 · 12 %: 0,04; 0,04 · 6 %: 0,09; −0,005 · 0 %: 1,005 | 11,20 | 2,51 + 0,01 + 0,00 + 0 = 2,52 | 13,72 |
| Produktion 1,005 kWh × 1 kr, 25 % | −1,01 | −0,25 | −1,26 |
| TERM02.01 | 4,40 | 1,10 | 5,50 |
| TERM02.02 | −1,00 | −0,25 | −1,25 |
| TERM02.03 | 49,00 | 12,25 | 61,25 |

Test: `__tests__/invoice-rounding-policy.test.ts`, `__tests__/term0208-invoice-decimal-rounding.test.ts`,
`__tests__/full-credit-frozen-group-projection.test.ts`.
