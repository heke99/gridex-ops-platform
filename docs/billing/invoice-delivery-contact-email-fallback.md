# Kontaktmejl som reserv för faktura-e-post

**Ägarbeslut 2026-12-02 (OPS-1811B-01):** kundens kontaktmejl får även i fortsättningen användas som reserv för faktura-e-post. Ingen kod ändras av beslutet.

## Gällande beteende

Beteendet styrs av `resolveInvoiceDeliveryFor` i `lib/billing/effectiveInvoiceDelivery.ts`. Standardläget är `legacy`. Läget `shared` slås på med `GRIDEX_INVOICE_DELIVERY_RESOLVER=shared`.

| Konsument | Läge `legacy` (standard) | Läge `shared` |
|---|---|---|
| Beredskap (`billingReadiness.ts`) | Faktura-e-post väljs i ordningen avtalets `invoice_email`, kundens `invoice_email`, kundens kontaktmejl `email`. | Kontaktmejlet används aldrig. |
| Dokument och export (`invoiceReviewPrepare.ts`, `exportCenter.ts`) | Läser bara avtalets `invoice_email`. | Avtalets `invoice_email` och sedan kundens `invoice_email`. Kontaktmejlet används aldrig. |

Beslutet innebär att reserven i beredskapen ligger kvar. En kund som bara har kontaktmejl blir alltså inte blockerad i beredskapen på grund av saknad faktura-e-post.

## Kvarstående skillnad

Även med beslutet läser dokumentet och exporten i läget `legacy` bara avtalet. En faktura som klarar beredskapen enbart tack vare kontaktmejlet får därför ingen e-postadress i det frusna underlaget. Kontaktmejlet hamnar alltså aldrig på fakturan via den här vägen.

- Om e-post är vald som leveranssätt stoppas fakturan redan vid beredningen. Beskedet är att bekräftad faktura-e-post saknas.
- Filexporten stoppar en faktura som varken har e-post eller komplett fryst adress (`invoice_distribution_missing`).
- Utfallet för API-leverantörer avgörs av leverantörsvägen och är inte prövat här.

Att låta dokumentet använda samma reserv är ett separat beslut och ingår inte här.

## Bevis

`__tests__/ops-1811b-01-contact-email-invoice-fallback.test.ts` kontrollerar standardläget, ordningen mellan källorna och den dokumenterade skillnaden mellan beredskap och dokument.
