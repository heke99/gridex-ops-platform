# RLS-policyinventering 2026-12-11 (BL-004 baslinje)

Skrivskyddad körning av `scripts/sql/rls-policy-inventory.sql` (endast pg_catalog/pg_policies, inga kunddata) mot staging och produktion 2026-12-11. Underlag för GRIDEX-OPS-BL-004; ingen policy ändrad.

| Miljö | Policyer | Permissive | Restrictive | Tabeller med RLS | Policyer med oinlindade helper-anrop | `gridex_mp_*` | RLS utan policy | Tabeller utan RLS |
|---|---|---|---|---|---|---|---|---|
| staging | 2686 | 1487 | 1199 | 538 | 1495 (2092 anrop, 311 tabeller) | 690 (113 tabeller) | 114 | 0 |
| production | 3094 | 1830 | 1264 | 553 | 1637 (2716 anrop, 323 tabeller) | 1039 (165 tabeller) | 107 | 0 |

Tolkning:
- Inga tabeller i `public` saknar RLS i någon miljö.
- "RLS utan policy" = default deny för icke-service-roller (avsiktligt för tjänsteinterna tabeller; granskas per familj).
- Oinlindade helper-anrop (`gridex_can_*_company(` m.fl. utan `(select …)`) utvärderas per rad och är den främsta kandidaten för BL-004-åtgärder, en tabellfamilj i taget med EXPLAIN ANALYZE före/efter.
- Produktionen har fler policyer än staging (drift i genererade `gridex_mp_*`), vilket bör förklaras innan ändringar.
