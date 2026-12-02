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

## Fördelning av gruppmoms på rader

Momsen beräknas per momssats på summan av radnettona. För att varje rad ändå ska ha
sparad moms och sparat brutto fördelas gruppmomsen i radordning: radens moms är
ökningen av den avrundade löpande gruppmomsen,
`moms(rad k) = avrunda(sats × Σ netto(1..k)) − avrunda(sats × Σ netto(1..k−1))`.
Radens brutto = radens netto + radens moms. Därmed summerar radmomsen exakt till
gruppmomsen och radbruttona exakt till fakturans brutto, även med negativa rader.
TS (`finalizePricingPreview`) och SQL (`project_invoice_group_vat_v1`) använder samma
fördelning. Ägarens fall: rad 1 100,02 + 25,01 = 125,03; rad 2 0,02 + 0,00 = 0,02;
summa 125,05.

## Skrivare av fakturarader och exportrader

| Tabell | Skrivare | Moms/brutto per rad |
| --- | --- | --- |
| `pricing_preview_lines` | `engine.persistPreview` → `public.gridex_persist_pricing_run` (senast `20261129215200`) | `vat_amount`, `amount_inc_vat` skickas alltid från `finalizePricingPreview` och sparas |
| `invoice_export_items` | `public.gridex_*` reservation (`20261023150000`, `20261123214300`) | fakturans `amount_ex_vat`/`vat_amount`/`amount_inc_vat` från prissättningskörningens totaler |
| Nordfin-/filexportrader | `buildInvoiceFileRow` läser `pricing_preview_lines` och exportposten | kopierar sparade värden; saknat radbrutto stoppar exporten |
| Hel kredit | `fullCreditProjection.ts` | spegelvända sparade decimalsträngar |
| `customer_invoice_lines` (partner-API) | `lib/customer-portal/partnerInvoices.ts` | partnerns värden; saknad moms/brutto räknas med exakt avrundning. Används för portalvisning, inte för Nordfin-export |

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

### Export (Nordfin XML)

`lib/billing/nordfinInvoiceXml.ts` återger sparade belopp. Belopp formateras exakt
(decimalsträng → öre, halva bort från noll, aldrig `-0`). En ny export där en rad saknar
sparat brutto (`amount_inc_vat`) stoppas med `nordfin_line_amount_inc_vat_missing`;
bruttot räknas aldrig fram. Ny export fryser artefaktbytes (`renderInvoiceFileArtifacts`)
och ompublicering returnerar de sparade bytesen. Endast omrendering av en redan
exporterad historisk fil utan sparad artefakt (`app/admin/billing/invoice-files/[id]`)
använder `legacyReplay`, som behåller den historiska formateringen och reserven så att
filens bytes blir identiska med de redan levererade.

### Offert

`lib/pricing/offerQuote.ts` årsuppskattning (presentationsbelopp): månadsbeloppet × exakt
faktor 12 med `scaleInvoiceMoney`, avrundat en gång.

### Medvetet undantag: intervallevidens

`lib/pricing/intervalPricing.ts` fältet `amount_ex_vat` i intervallevidensen avrundas
fortfarande med flyttal. Det är inget fakturabelopp: fakturaraden räknas från de exakta,
oavrundade intervallbeloppen. Fältet ingår i `evidence_sha256` och i låsta prisbevis och
kvitton; en ändrad avrundning skulle ge andra hashar för samma underlag och bryta
verifieringen av redan låsta prissättningskörningar. Det lämnas därför oförändrat.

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
