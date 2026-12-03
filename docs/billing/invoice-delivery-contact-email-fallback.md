# Kontaktmejl som reserv för faktura-e-post

**Ägarbeslut 2026-12-02 (OPS-1811B-01):** kundens kontaktmejl är reserv för faktura-e-post. Reserven ska nå fakturan, inte bara beredskapen.

## Gällande beteende

Beteendet styrs av `resolveInvoiceDeliveryFor` i `lib/billing/effectiveInvoiceDelivery.ts`. Standardläget är `legacy`. Läget `shared` slås på med `GRIDEX_INVOICE_DELIVERY_RESOLVER=shared`.

| Fält | Läge `legacy` (standard), beredskap och dokument | Läge `shared` |
|---|---|---|
| Faktura-e-post | Avtalets `invoice_email`, sedan kundens `invoice_email`, sedan kundens kontaktmejl `email`. | Avtalets och sedan kundens `invoice_email`. Kontaktmejlet används aldrig. |
| Mottagare och postadress | Beredskapen kan ärva från kunden. Dokumentet läser bara avtalet. | Samma regel för alla konsumenter. |

Dokumentet omfattar fakturagranskningens utkast (`invoiceReviewPrepare.ts`) och den äldre exporten (`exportCenter.ts`). Båda läser kunden inom bolaget och fryser den valda e-postadressen i fakturaadressen. Filexporten läser sedan den frysta adressen. Ett satt `invoice_email` på avtalet vinner alltid.

## Bevis

- `__tests__/ops-1811b-01-contact-email-invoice-fallback.test.ts`
- `__tests__/ops-1811b-01-contact-email-reaches-invoice.test.ts`
- `__tests__/invoice-review-prepare-delivery.test.ts` (fallen för OPS-1811B-01)
