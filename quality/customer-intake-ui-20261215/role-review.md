# Rollgenomgång av alla sidor — 2026-12-15

Statisk granskning per roll (16 rollprofiler i `lib/admin/accessModel.ts`, plus kundportal och publika sidor). Sju läsande granskare, en per område. Varje fynd nedan kontrollerades i koden innan det rättades. Ingen sidvakt, serveraction, RLS-regel eller validering har ändrats; rättningarna gäller vad som visas.

Felklasser: R1 skrivkontroll som rollen inte får använda · R2 länk till sida som rollen inte får öppna · R3 teknisk text till bolagsroll/kund · R4 trasig länk · R5 fält utan tillgängligt namn · R6 layout · R7 fel svensk text.

## Rättat

| Commit | Område | Fynd |
|---|---|---|
| 56ee6152 | Alla admin- och portalsidor | R5: ~250 fält med bara platshållare eller utan namn fick etikett/aria-label. Edielfält fick svenska namn (`lib/admin/edielFieldLabels.ts`). |
| 26b04982 | Översikten `/admin`, `/dashboard` | R2: kort och knappar länkar bara till sidor rollens vakt godtar. R3: felkod borttagen ur "Kunde inte hämtas", svenska termer. R7: "Ediel-profil" hanteras av Gridex. |
| 26b04982 | Kundregister, segment, import, arbetskö | R2: "Ny kund"/"Kundintag"/"Ny import"/"Skapa kund" kräver `customers.write` eller `masterdata.read`; "Rätt arbetsyta" kräver `switching.read`; bolagsinställningslänk gated. R3: dubblettstatus och kundstatus på svenska, kund-id bara för plattform, "rejected" → "Avvisad". |
| 26b04982 | Kundkort | R4: `#switch-operations` öppnar nu fliken (`?tab=switch-operations`). Fliken "Ändringshistorik" visar revisionsloggen för plattform. |
| 26b04982 | Avtal `/admin/contracts` | R1: kanalformuläret kräver rollen pricing_manager/contract_manager och exakt kanalbehörighet (som `updateTenantContractChannelAction`); pricing_approver ser det inte längre. R3: publiceringshinder och juridikläge på svenska. |
| 26b04982 | Fakturering | R1: samlingsfakturans knappar kräver adminmedlemskap i bolaget (som actionen). R2: länk till bolagsinställningar endast för roller som får öppna dem. |
| 26b04982 | Datakvalitet, utskick, lagkrav, driftöversikt | R1: massåtgärder, köknappar, lagkravsformulär, "Arkivera händelse" och "Kör automatisk genomgång" visas bara när actionens krav uppfylls. R2: snabblänkar efter rollens läsrätt. R3: UUID borttagna i lagkrav, "Forbidden" ersatt med svensk text. |
| 26b04982 | White-label aktörstest | R1/R2: sidan är skrivskyddad för white-label-admin (actionerna kräver bolagsadmin eller plattform). R7: texten om vem som förbereder produktion rättad. |
| 26b04982 | Ediel certifikat, plattformssidor | R2: certifikatlänken endast för plattform. R7: plattformssidor märks "Plattform" i stället för "Bolagsyta". |
| 6ac6f56d | Mina sidor | R7: kvitto efter "Ångra avtalet". R3: interna anteckningar visas inte för kunden. Utloggning till kundinloggningen. Kompletteringsstatus på svenska. Felaktig fakturalänk ger "hittades inte". kWh med svensk formatering, interna källreferenser borttagna, "Pris per enhet". |
| 6ac6f56d | Signering, felsidor, övrigt | Avtalstyper och villkorsmoduler på svenska vid signering. Felsidor alltid på svenska med felkod och `retry()`. Inbjudans roll/status, revisionsloggens namn, energidelningens felkoder och datum, "Till översikten". |

## Oberoende granskning av 26b04982/6ac6f56d

En separat granskningsagent (ej medförfattare) läste ändringarna mot actionerna. Inga vakter, RLS eller actions hade försvagats. Sex fynd bekräftades i koden och rättades:

| Allvar | Fynd | Rättning |
|---|---|---|
| Medel | Avtalskanalens "Aktiv" visades för roller med `contracts.publish.<kanal>` men utan `pricing.publish`, som actionen också kräver. | Kräver `{ allOf: [contracts.publish.<kanal>, pricing.publish] }`. |
| Låg–medel | "Pausa" krävde adminmedlemskap i bolaget, men actionen kräver bara `contracts.pause` och att bolaget går att hantera. | Kontrollen utan bolagsadminkrav. |
| Låg | White-label aktörstest var alltid skrivskyddat, även för bolagsadmin/plattform som actionen godtar. | Formulären visas efter samma bolagsbundna kontroll som actionerna (`ediel_testing.write`/`communication.write` resp. `ediel.profile.write`). |
| Låg | Ångerkvittot kunde förfalskas med en egen länk. | Kvittot slås upp i `customer_legal_records` för inloggad kunds egna kunder i bolaget; utfallet (inom/efter fristen) kommer från posten, inte länken. |
| Låg | Energidelningens databaskoder (t.ex. andelar över 1, avslutat ärende, otillåten statusändring) gav generisk text. | Svenska texter för alla koder som funktionerna kan ge. |
| Låg | Lagkravssidans kundlänk krävde inte kundkortets layoutläsrätt; felmeddelanden släpptes igenom efter en heuristik. | `canOpenCustomerDetail`; endast en fast lista egna meddelanden visas. |

Verifiering efter rättning: app-typkontroll 0; eslint 0 fel; RBAC-audit 24/0; `git diff --check` rent; 20 berörda testfiler/243 tester gröna. Testet för ångerkvittot täcker okänd, främmande kund, främmande bolag och injicerad referens.

## Öppna fynd (ej rättade)

- **Behörighetsmodell (produktbeslut):** ingen rollprofil har `communication.write` eller `billing_underlay.write`, men flera actioner och menyposter kräver dem. Massköer för mätvärden/fakturaunderlag och certifikat-/larmsidor fungerar därför bara för plattform eller personliga tillägg. Knapparna är nu dolda i stället för att misslyckas.
- **Villkorsändring** (`/admin/contracts/villkorsandring`): ingen ingång för bolagsanvändare (kräver `?company=`), rått avtals-id som fält, formuläret visas för roller som actionen nekar.
- **Råa id/enum kvar** i drift- och Edielvyer: `operations/page.tsx` (larmnivå, UUID), `integrity` radtexter, `ready-switches`/`missing-*` tabeller, `grid-owner-requests/[id]` (E66), kundinfobegäran (syfte/läge V/VH, fält "RFF+LI"), fakturadetaljer (körnings-id, avtalstyp), `billing/quality`, `pricing/market-sources`, transportlarm och certifikatlarm (UUID, koder).
- **Kundinfobegäran och webbansökan:** formulären är redigerbara för läsroller, bara knappen är spärrad.
- **Plattform:** go-live-checklistans "Superadmin-godkännande" och två alltid gröna punkter, `api-clients`-tabell klipps på mobil, blandad engelska i legal-sidor, testmiljöfält faller tillbaka på produktionsvärden.
- **Portal:** statusmeddelanden skrivna ur personalens perspektiv på översikten, olänkad kund får "inga fakturor" i stället för kopplingsprompt, utvecklarguider på engelska.
- `gdpr`-tabeller utan horisontell scroll; `/admin/outbound/${id}` saknar sida (plattform).

## Verifiering

- `npx tsc -p tsconfig.app.json --noEmit`: 0 fel.
- `npx eslint` på ändrade filer: 0 fel (varningarna fanns före ändringen).
- `node scripts/security-audit-rbac.mjs`: 24 kontroller, 0 varningar.
- Vitest på alla testfiler som berör ändrade filer: 33 filer/418 tester, 47 filer/784 tester, 54 filer/547 tester — gröna.
- Nya tester: `admin-tenant-contracts-register` (pricing_approver ser inget kanalformulär), `portal-contract-history` (ångerkvitto, ingen injicerad referens), `scenario-portal-status-targeted-request` (interna anteckningar dolda, röd mot gammal kod), `billing-settings-pages` (länk endast med behörighet).
- Begränsning: ingen inloggad körning per roll — docker saknas och CI:s autentiserade e2e kräver staging. Granskningen är statisk mot kod och rollprofiler.
