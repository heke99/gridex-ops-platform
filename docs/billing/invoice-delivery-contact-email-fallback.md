# Kontaktmejl används aldrig som faktura-e-post

**Ägarbeslut 2026-12-19 (QB6-7):** kundens kontaktmejl används aldrig som reserv för fakturautskick.
Beslutet ersätter OPS-1811B-01 (2026-12-02), där kontaktmejlet var reserv för faktura-e-post.

## Gällande beteende

Beteendet styrs av `resolveInvoiceDeliveryFor` i `lib/billing/effectiveInvoiceDelivery.ts`. Standardläget är `legacy`. Läget `shared` slås på med `GRIDEX_INVOICE_DELIVERY_RESOLVER=shared`.

| Fält | Läge `legacy` (standard), beredskap och dokument | Läge `shared` |
|---|---|---|
| Faktura-e-post | Avtalets `invoice_email`, sedan kundens `invoice_email`. Kontaktmejlet används aldrig. | Samma regel. |
| Mottagare och postadress | Beredskapen kan ärva från kunden. Dokumentet läser bara avtalet. | Samma regel för alla konsumenter. |

Beredskapen använder alltså samma e-postregel som fakturadokumentet. Dokumentet (fakturagranskningens
utkast i `invoiceReviewPrepare.ts` och den äldre exporten i `exportCenter.ts`) fryser e-postadressen i
fakturaadressen, och utskicket läser bara den frysta adressen (`lib/billing/invoiceDistribution.ts`).
Samlingsfakturans förberedelse i databasen använder samma regel (avtalets och sedan kundens `invoice_email`).

En kund som bara har kontaktmejl blockeras i beredskapen med `invoice_distribution_missing` tills en
faktura-e-post eller en komplett fakturaadress finns.

## Bevis

- `__tests__/qb6-invoice-delivery-no-contact-email.test.ts`
- `__tests__/ops-1811b-01-contact-email-reaches-invoice.test.ts`
- `__tests__/invoice-review-prepare-delivery.test.ts`
- `__tests__/invoice-delivery-rollout.test.ts`
