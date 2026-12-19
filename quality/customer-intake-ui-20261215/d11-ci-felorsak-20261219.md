# D11 – Varför CI är rött för #1505 och #1513 (2026-12-19)

Underlaget är läst direkt ur GitHub Actions (jobbloggar och check-runs) utan att
något kördes om. Den fullständiga replay-loggen (`rem002-clean-replay.log`)
skrivs inte ut i jobbloggen. Den finns bara i den redigerade artefakten
`gridex-rem-002-clean-replay`, och den gick inte att hämta härifrån eftersom
nätverksproxyn stoppar nedladdningar från `*.blob.core.windows.net`. Där orsaken
nedan är en slutsats och inte en utskriven felrad står det uttryckligen.

Main vid kontrollen: `0560405` (OPS hardening grön, clean- och upgrade-replay
gröna). På main är bara `targeted-regressions` röd, av en orsak som redan fanns
där (`unknown masterplan ID tag __tests__/user-facing-error-messages.test.ts:
F008/F009/F010/H35`). Den gäller inte de här två PR:erna.

## #1505 Revisionsloggen visar vem och vilken kund

Head `f0c9821`, bas `a08474c`, 82 commits efter main. Main har inte lagt till
någon migration sedan dess. Senaste migrationen på main är fortfarande
`20261215403000`, så `20261216500000` ligger redan sist och tidsstämpeln är
inget problem. Migrationen ska alltså inte döpas om.

### verify (jobb 153506271338)
- **Fel:** `npm run db:migrations:check` stannar i `db:types:check`:
  - `full migration source changed; capture types from the current canonical replay and adopt its receipt`
  - `migration tail changed (20261216500000_audit_business_actor_customer.sql); regenerate Supabase types and update the manifest`
- **Orsak:** PR:en lägger till en migration men tar inte med de genererade
  typerna och schemat från en kanonisk replay. Det gäller
  `supabase/database.types.ts`, `supabase/schema.sql`,
  `supabase/schema.fingerprint.json` och `scripts/supabase-types-manifest.json`.
  Felet ligger i PR:en själv. Det beror inte på att grenen är gammal.
- **Åtgärd:** Ägaren av genererade typer (GEN-producenten) tar in den kanoniska
  capture som redan finns för PR:en: körning 49821901865 ("Staff API schema
  capture"), artefakt 17012278785 `staff-schema-capture-f0c9821…` (giltig till
  2026-12-30). Migrationskällan efter sammanslagningen med main är exakt samma
  som vid PR-headen (`gridex-supabase-replay-source-v2`, 1904 poster, sha256
  `f62b7f1c…c8c9e`), så den capturen gäller fortfarande. Det här är röd zon
  (genererade typer och `schema.sql`) och har inte gjorts lokalt.
- **Verifiering:** Lokalt på `claude/qb4-ui-revisionslogg` ger
  `node scripts/check-supabase-generated-types.cjs` samma två fel. Felen
  försvinner först när capturen är adopterad.

### smoke (jobb 153579656520)
- **Fel:** `FAILED migrations [database_or_migration_drift]`, `Gridex E2E failed: 14/15 passed, 1 failed`.
- **Orsak:** Samma typkontroll (`db:types:check`) som i verify. Övriga 14 steg är gröna.
- **Åtgärd:** Samma som för verify.

### clean-migration-replay (jobb 153506271425)
- **Fel:** Steget "Clean empty-database replay and verify generated types" slutar
  med `REPLAY: completed; exit=1` efter ungefär 50 minuter. Detaljerna finns
  bara i artefakten 17022776370, som inte gick att hämta.
- **Orsak (slutsats):** Steget jämför typerna från en ren replay med de
  incheckade typerna. De incheckade typerna saknar den nya vyns kolumner
  (`actor_label`, `customer_id`, `customer_number`, `customer_label`), så
  jämförelsen kan inte bli grön förrän capturen är adopterad. Själva
  migrationen gick igenom upgrade-förberedelserna, och `check-migration-versions`
  är grön.
- **Åtgärd:** Samma som för verify. Därefter körs CI på nytt i normal ordning.

### upgrade-migration-replay (jobb 153506271817)
- **Fel:** `REPLAY: completed; exit=1` efter ungefär 6 minuter. Detaljerna finns bara i artefakten 17018532847.
- **Orsak (slutsats):** Typ- och paritetsjämförelsen mot de incheckade
  typerna, samma orsak som ovan. Inte bekräftad med en felrad.
- **Åtgärd:** Samma som för verify.

### pr-certificate (jobb 153640788091)
- **Fel:** `Run OPS hardening (49821901247) has already completed with 'failure'`.
- **Orsak:** Följdfel. Certifikatet kräver en grön OPS hardening-körning.
- **Åtgärd:** Inget eget. Blir grönt när felen ovan är åtgärdade.

## #1513 Gemensam stilmall och synlig fokusring (H210)

Head `2389168`, bas `336ab8e`, 99 commits efter main. Ändringen gäller bara
`app/globals.css` och bevisfiler. verify, smoke, upgrade-migration-replay,
quality-release-gates och coverage är gröna. Bara clean-migration-replay och
pr-certificate är röda.

### clean-migration-replay (jobb 153611978410, 153733046584, 153837008300)
- **Fel:**
  - Försök 2 (153733046584): `{"status": "failed", "reason": "pinned_public_image_pull_failed"}`.
    Det är ett infrastrukturfel som inte beror på koden.
  - Försök 1 och 3 körde hela replayen (cirka 70 respektive 53 minuter) och
    slutade med `REPLAY: completed; exit=1`. Felraden finns bara i artefakten
    17060924995, som inte gick att hämta.
- **Orsak:** Inte fastställd. Två fullständiga körningar föll på samma head,
  så det är troligen inte slumpmässigt. Upgrade-replay och typkontrollen är
  gröna, så felet ligger sannolikt i de inbyggda Ediel-sviterna eller i
  Playwright-specarna som körs i samma steg. Flera specar kontrollerar
  `scrollWidth <= clientWidth + 2` vid 375 px och `html{zoom:2}`. H210 ändrar
  bland annat två saker som kan påverka det:
  1. regeln `.retention-workspace :where(.grid){grid-template-columns:minmax(0,1fr)}` är borttagen
  2. en ny regel ger textfält 16 px på smala skärmar

  En lokal statisk rendering av gallringsytan med båda stilmallarna visade
  inget överflöd. Hypotesen är alltså inte bekräftad, och därför har ingen
  CSS-ändring gjorts. Basen `336ab8e` har aldrig fått en färdig clean-replay
  på main (körningen avbröts), så ett fel i den gamla basen går inte heller att
  utesluta.
- **Åtgärd:** Grenen har slagits ihop med aktuell main (`0560405`, där
  clean-replay är grön) på `claude/qb4-ui-h210`, utan konflikter. Nästa
  CI-körning visar om felet hör till den gamla basen eller till CSS:en. Om den
  fortfarande är röd hämtar ägaren `rem002-clean-replay.log` och
  `e2e-artifacts/` ur artefakten för den körningen, så att rätt spec eller svit
  pekas ut innan något ändras.
- **Verifiering:** Kan bara göras i CI. Docker saknas lokalt, så den kompletta
  replayen med webbläsarspecar kan inte köras här.

### pr-certificate (jobb 153710043954)
- **Fel:** `X clean-migration-replay … (ID 153733046584)` och därefter exit 1.
- **Orsak:** Följdfel av clean-migration-replay.
- **Åtgärd:** Inget eget.

## Lokala grenar (inte pushade)

| Gren | Innehåll |
|---|---|
| `claude/qb4-ui-h210` | PR-headen `2389168` + sammanslagning med `origin/main` (`0560405`), inga konflikter |
| `claude/qb4-ui-revisionslogg` | PR-headen `f0c9821` + sammanslagning med `origin/main`, inga konflikter, plus den här filen |

Kontroller som körts lokalt på `claude/qb4-ui-revisionslogg`:

- `node scripts/check-migration-versions.cjs`: godkänd (1803 filer, 1706 versionsgrupper).
- `node scripts/check-service-role-tenant-ratchet.cjs`: oförändrad (2336 anrop i 507 filer).
- `node scripts/check-public-contract-legal-migration.cjs` och `check-database-contract-hardening.cjs`: godkända.
- `npx vitest run` med de fem berörda testfilerna (bland annat `audit-business-actor-customer-sql`, `two-tenant-matrix-manifest` och `two-tenant-p3-admin-lists`): 130 av 130 gröna.
- `npm run typecheck` och `npm run typecheck:tests`: gröna.
- `node scripts/check-supabase-generated-types.cjs`: röd, av den orsak som beskrivs ovan och som väntar på GEN-producenten.
