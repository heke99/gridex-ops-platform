# Rollmatris: vilka sidor varje roll kan öppna

Framtagen 2026-12-15 ur koden (sidornas skydd och rollprofilerna i `lib/admin/accessModel.ts`). Ingen inloggad körning. Om en roll har fått andra behörigheter i databasen än profilen i koden gäller databasen. Att en roll kan öppna en sida betyder inte att knapparna där fungerar för rollen; det beskrivs i `rollgenomgang.md`.

Tecken: ● = rollen kan öppna sidan och hittar den i sin meny · ○ = rollen kan öppna sidan men den finns inte i menyn (nås via länk eller adress) · tomt = rollen skickas tillbaka · → = sidan leder bara vidare · db = databasen avgör (gallringssidor).

Plattformsägaren (PA) räknas i plattformsläge; i bolagsläge visas bolagsmenyn.

## Förkortningar

| Kort | Roll |
|---|---|
| BA | Bolagsansvarig |
| AD | Admin |
| DC | Driftchef |
| DH | Handläggare drift |
| KC | Kundtjänstchef |
| KT | Kundtjänst |
| SÄ | Sälj |
| PN | Partneransvarig |
| PR | Prisansvarig |
| PG | Prisgodkännare |
| EF | Efterlevnad |
| EK | Ekonomi (läsa) |
| LE | Ledning (läsa) |
| WL | Partnerplattform |
| TI | Teknisk integration |
| PA | Plattformsägare |

## Sammanfattning per roll

| Roll | Sidor rollen kan öppna | varav i menyn | varav utanför menyn | varav detaljsidor |
|---|---|---|---|---|
| Bolagsansvarig | 83 | 28 | 44 | 11 |
| Admin | 83 | 28 | 44 | 11 |
| Driftchef | 65 | 23 | 33 | 9 |
| Handläggare drift | 64 | 22 | 33 | 9 |
| Kundtjänstchef | 79 | 26 | 43 | 10 |
| Kundtjänst | 72 | 21 | 42 | 9 |
| Sälj | 55 | 19 | 30 | 6 |
| Partneransvarig | 59 | 20 | 32 | 7 |
| Prisansvarig | 23 | 10 | 10 | 3 |
| Prisgodkännare | 14 | 6 | 7 | 1 |
| Efterlevnad | 74 | 24 | 41 | 9 |
| Ekonomi (läsa) | 47 | 19 | 21 | 7 |
| Ledning (läsa) | 71 | 23 | 40 | 8 |
| Partnerplattform | 27 | 11 | 14 | 2 |
| Teknisk integration | 8 | 3 | 5 | 0 |
| Plattformsägare | 188 | 31 | 128 | 29 |

## Fasta sidor i personaldelen (159)

| Sida | BA | AD | DC | DH | KC | KT | SÄ | PN | PR | PG | EF | EK | LE | WL | TI | PA |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `/admin/agreements/grid-owners` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/analytics/deviations` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/analytics/forecast` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/analytics` | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● |
| `/admin/analytics/portfolio` | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● |
| `/admin/analytics/reports` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/audit` | ● | ● | ● |  | ● |  |  | ● | ● | ● | ● | ● | ● | ● |  | ● |
| `/admin/billing/ai-parser` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/billing/export-center` | → | → | → | → | → | → | → | → | → | → | → | → | → | → | → | ○ |
| `/admin/billing/full-credit-reviews` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/billing/import` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/billing/integrations` | ● | ● | ● | ● | ● | ● |  | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/billing` | ● | ● | ● | ● | ● | ● |  | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/billing/partner-invoices` | → | → | → | → | → | → | → | → | → | → | → | → | → | → | → | ○ |
| `/admin/billing/quality` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/billing/settings` | ● | ● | ● | ● | ● | ● |  | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/billing/underlays` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/companies` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/company-actor-status` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/company-settings` | ● | ● |  |  | ● |  | ● |  |  |  | ● |  | ● | ● |  | ● |
| `/admin/contracts` | ● | ● |  |  | ● | ● | ● |  | ● | ● | ● | ● | ● |  |  | ● |
| `/admin/contracts/villkorsandring` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| `/admin/controltower` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ | ○ | ○ | ○ |
| `/admin/customer-applications` | → | → | → | → | → | → | → | → | → | → | → | → | → | → | → | ○ |
| `/admin/customer-cases` | ● | ● |  |  | ● | ● | ● |  |  |  | ● |  |  |  |  | ● |
| `/admin/customer-info-requests` | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● | ● | ● |  |  | ● |
| `/admin/customer-login` | ● | ● |  |  | ● |  | ● |  |  |  | ● |  | ● | ● |  | ● |
| `/admin/customers/duplicates` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/customers/imports` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/customers/intake` | ● | ● | ● | ● | ● | ○ | ● | ○ |  |  | ○ |  |  |  |  | ● |
| `/admin/customers` | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● | ● | ● |  |  | ● |
| `/admin/customers/segments` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/customers/tenant-test` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/data-quality` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  | ● | ● |
| `/admin/ediel/actors` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/agt` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/ai-list` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/ai-purpose-sources` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/anvisningar` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/auto-readiness` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/automation` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/bilateral-prodat-sources` | ○ | ○ |  |  | ○ | ○ |  |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/brp-bortfall` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ | ○ |  | ○ |
| `/admin/ediel/business-incidents` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ | ○ |  | ○ |
| `/admin/ediel/certificate-trust/certificates` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| `/admin/ediel/certificate-trust` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| `/admin/ediel/certificates` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/certification` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/contract-originals` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/control-tower` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/customer-record-retention` | db | db | db | db | db | db | db | db | db | db | db | db | db | db | db | ○ |
| `/admin/ediel/customer-source-agreements` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/energy-sharing` | ● | ● | ● | ● |  |  |  |  |  |  |  |  |  |  |  | ● |
| `/admin/ediel/mail-readiness` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/mailboxes` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/masterdata-reconciliation` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/message-content-retention` | db | db | db | db | db | db | db | db | db | db | db | db | db | db | db | ○ |
| `/admin/ediel/messages` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/network-registry-sources` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/ny-elhandlare` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/ombud` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/operational-cases` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/ediel/outbox` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/portal-feedback` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/process-watches` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ | ○ |  | ○ |
| `/admin/ediel/prodat-recovery` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ | ○ |  | ○ |
| `/admin/ediel/readiness` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/regulated-supply` | ○ | ○ |  |  | ○ | ○ |  |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/requested-changes` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/requested-customer-changes` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/route-readiness` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/routes/legacy` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/routes` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/rule-log` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  | ○ | ○ |  | ○ |
| `/admin/ediel/rule-profiles` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/settings` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/signed-brp-declarations` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/supply-rescission-sources` | ○ | ○ |  |  | ○ | ○ |  |  |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/ediel/system-tests` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/test-center/invoice-test` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/test-center/metering-to-invoice` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/test-center` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/transport-exception-alarms` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| `/admin/ediel/unresolved` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/electricity-suppliers` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/events` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/external-contract-intakes` | → | → | → | → | → | → | → | → | → | → | → | → | → | → | → | ○ |
| `/admin/facility-requests` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/gdpr` | ● | ● | ● | ● | ● |  |  |  |  |  |  |  |  |  |  | ● |
| `/admin/gdpr/restrictions/ediel-queue` | ○ | ○ | ○ | ○ | ○ |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/inbound-mail/diagnostics` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/inbound-mail` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/integrations/routes` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/mail-review` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/manual-mailboxes` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/manual-requests` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/messages` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/metering` | ● | ● | ● | ● | ● | ● |  | ● |  |  | ● |  | ● |  |  | ● |
| `/admin/network-owners` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/operations/automation` | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  |  |  |  |  |  |  | ○ |
| `/admin/operations/integrity` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ |  | ○ | ○ |
| `/admin/operations/lagkrav` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  |  | ● |
| `/admin/operations` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ | ○ | ○ | ○ |
| `/admin/operations/perioder` | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  |  |  |  |  |  |  | ○ |
| `/admin/operations/ready-to-execute` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/operations/switches` | ● | ● | ● | ● | ● | ● |  | ● |  |  | ● |  | ● |  |  | ● |
| `/admin/operations/sync` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/operations/tasks` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/outbound/missing-billing-underlays` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/outbound/missing-meter-values` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/outbound` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● | ● | ● | ● |
| `/admin/outbound/ready-switches` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/outbound/unresolved` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ | ○ |  | ○ |
| `/admin` | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| `/admin/partner-exports` | ○ | ○ | ○ | ○ | ○ |  |  | ○ |  |  | ○ | ○ | ○ |  | ○ | ○ |
| `/admin/platform/actor-testing` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/analytics` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/api-clients` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/contract-trace` | ○ | ○ |  |  | ○ | ○ | ○ |  | ○ | ○ | ○ | ○ | ○ |  |  | ○ |
| `/admin/platform/customers/archived` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/data-cleanup` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/ediel/messages` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/ediel/routes` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/ediel/rules` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/ediel/runtime` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/ediel/versions` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/go-live` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/legal-readiness` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/legal-templates` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/metering-period-attribution` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/security` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/svk-import-runs` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/usage` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/white-labels` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/work-queue` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/powers-of-attorney` | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● | ● | ● |  |  | ● |
| `/admin/price-area-localities` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/campaigns` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/components` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/market-sources` | ● | ● |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |
| `/admin/pricing` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/period-locks` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/portfolio-prices` | → | → | → | → | → | → | → | → | → | → | → | → | → | → | → | ○ |
| `/admin/pricing/portfolio-settlements` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/price-plans` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/pricing/spot-prices` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/roles` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/system-health` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/system/auth-diagnostics` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/system/tenant-integrity` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/users` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/webhooks/deliveries` | ○ | ○ |  |  |  |  |  | ○ |  |  |  |  |  |  |  | ○ |
| `/admin/website-applications` | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● | ● | ● |  |  | ● |
| `/admin/whitelabel/actor-testing` |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ○ |
| `/admin/whitelabel/companies` |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ○ |
| `/admin/whitelabel/go-live` |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ○ |
| `/admin/whitelabel/portfolio` |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ○ |
| `/admin/work-queue` | ● | ● | ● | ● | ● | ● | ● | ● |  |  | ● | ● | ● |  |  | ● |

## Detaljsidor i personaldelen (29)

| Sida | BA | AD | DC | DH | KC | KT | SÄ | PN | PR | PG | EF | EK | LE | WL | TI | PA |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `/admin/billing/invoices/[id]` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/billing/underlays/[id]` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/companies/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/companies/[id]/users` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/customer-cases/[caseId]` | ○ | ○ |  |  | ○ | ○ | ○ |  |  |  | ○ |  |  |  |  | ○ |
| `/admin/customers/[id]/contracts/[contractId]/signature` | ○ | ○ |  |  | ○ | ○ | ○ |  | ○ | ○ | ○ | ○ | ○ |  |  | ○ |
| `/admin/customers/[id]` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/ediel/agt/[testCaseCode]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/messages/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/outbox/[id]/attempt/[attemptId]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/system-tests/cases/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/ediel/test-center/metering-to-invoice/trace/[edielMessageId]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/gdpr/[caseId]` | ○ | ○ | ○ | ○ |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/gdpr/restrictions/[restrictionId]` | ○ | ○ | ○ | ○ | ○ |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/inbound-mail/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/mail-review/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/messages/[id]` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/network-owners/[id]/contact-channels` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/operations/grid-owner-requests/[id]` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  |  | ○ | ○ | ○ | ○ |  | ○ |
| `/admin/operations/switches/[id]` | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ |  |  | ○ |  | ○ |  |  | ○ |
| `/admin/platform/actor-testing/[companyId]/evidence` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/actor-testing/[companyId]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/companies/[companyId]/analytics` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/companies/[companyId]/testing` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/go-live/[companyId]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/platform/go-live/[companyId]/route-wizard` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/users/[id]` |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |
| `/admin/website-applications/[id]` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |  | ○ | ○ | ○ |  |  | ○ |
| `/admin/whitelabel/actor-testing/[companyId]` |  |  |  |  |  |  |  |  |  |  |  |  |  | ○ |  | ○ |

## Övriga sidor (33)

Kundportalen (`/portal`) kräver inloggad kund, gallringsytan (`/retention`) har egen inloggning där databasen avgör, och övriga är publika eller inloggningssidor.

- `/portal/arenden/[caseId]`
- `/portal/fakturor/[id]`
- `/auth/action`
- `/auth/company-invite`
- `/confirm/identity/[token]`
- `/dashboard`
- `/developers/customer-portal-api`
- `/developers`
- `/developers/partner-api`
- `/developers/staff-api`
- `/legal/[slug]/[type]/[versionId]`
- `/login/forgot-password`
- `/login`
- `/login/update-password`
- `/`
- `/portal/anlaggningar`
- `/portal/arenden`
- `/portal/avtal`
- `/portal/fakturor`
- `/portal/forbrukning`
- `/portal/komplettera/[requestId]`
- `/portal/komplettera`
- `/portal/koppla-kund`
- `/portal`
- `/portal/status`
- `/retention/customer-records`
- `/retention/decision-evidence`
- `/retention/finance-copies`
- `/retention/invoice-files`
- `/retention/message-content`
- `/retention/process-journals`
- `/sign/contract/[token]`
- `/teckna-avtal`
