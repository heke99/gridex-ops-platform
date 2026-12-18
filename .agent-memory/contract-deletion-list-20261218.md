# Raderingslista för gamla avtal (2026-12-18, endast läst, inget raderat)

Ägarens regel: radera gamla avtal i produktion och staging efter uttrycklig lista
och ägarens ja; Ediel- och E2E-testtenants undantas.

## Staging (`gridex-ops-staging`)

Alla 27 bolag är syntetiska test-/E2E-bolag (E2E Disposable/Operational,
"Gridex OPS Staging E2E", SIA bolag A/B, Two-tenant assurance A/B).
SIA bolag A har Ediel-rutter. Alla undantas → **inget att radera i staging.**

## Produktion (`gridex-ops-dev`)

Endast Gridex El AB (`b3ad1bf6-fa45-41a6-8054-2e0862e82aca`) har avtal. Bolaget
är också Ediel-aktivt (20 425 rader ruthistorik, 260 bearbetningskörningar,
222 testkörningar), så det kräver ägarens uttryckliga beslut. Övriga bolag
(E2E-GRIDOPS-20261111-01, gridex el 2, Nibela AB, Test bolag) har inga avtal.

Inga kundavtal, kunder, fakturor, prissnapshots eller avgiftsrader finns.

### Avtalsprodukter (contract_offers, alla stängda eller arkiverade)

| Namn | Typ | Status | Skapad |
|---|---|---|---|
| Fast Pris SE4 140 | fast | stängd | 2026-04-14 |
| Gridex Rörligt sport pris | rörligt månad | stängd | 2026-07-14 |
| Rörligt Månadspris | rörligt månad | arkiverad | 2026-07-21 |
| Gridex Fast | fast | arkiverad | 2026-07-21 |
| Rörligt Månadspris | rörligt månad | arkiverad | 2026-07-21 |
| Rörligt Månadspris | rörligt månad | arkiverad | 2026-07-21 |
| Gridex Månads | rörligt månad | stängd | 2026-07-26 |
| Gridex Månad | rörligt månad | stängd | 2026-07-26 |
| Gridex Månad | rörligt månad | stängd | 2026-07-27 |
| Gridex Månad | rörligt månad | stängd | 2026-07-28 |
| Gridex Fast pris | fast | stängd | 2026-08-03 |
| Gridex Fast pris | fast | stängd | 2026-08-04 |

Ingen av de sex publika raderna är publicerad på webben.

### Tillhörande rader i Gridex El AB

| Tabell | Antal |
|---|---|
| contract_offers | 12 |
| contract_products | 12 |
| price_plans | 12 |
| price_plan_versions | 16 |
| contract_price_options | 11 |
| contract_price_option_area_prices | 32 |
| public_contract_offers | 6 |
| tenant_contract_assignments | 20 |
| contract_publication_revisions | 3 |
| contract_publication_graph_issues | 3 |
| contract_pricing_migration_reviews | 12 |
| contract_lifecycle_operation_errors | 25 |
| contract_lifecycle_backfill_issues | 10 |
| contract_invoice_fee_remediation_tasks | 2 |
| website_contract_quotes (webboffertar) | 228 |
| price_books | 15 (öppen fråga) |
| legal_bundles / legal_bundle_versions | 2 / 14 (öppen fråga) |

Före radering: läs främmande nycklar och skyddstriggers, kör i en transaktion
med räkning före/efter, och bara efter ägarens ja.
