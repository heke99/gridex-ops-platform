# Avslutad fullmakt återaktiveras via kundsynk (`tenantSync.ts`): överlämning

Status: **BLOCKERAD av filreservation**. Felet är reproducerat och rättningen verifierad lokalt, men den är inte införd i källkoden. Den här mappen innehåller allt underlag så att en annan agent kan ta över.

Grundläge: main `f8324870` (2026-12-19). `lib/customer-portal/tenantSync.ts` är oförändrad sedan `44702388`, och patchen går att applicera rent på main.

## Innehåll i mappen

| Fil | Vad |
|---|---|
| `README.md` | Den här planen: fel, bevis, vad som är gjort och vad som är kvar. |
| `terminal-poa-tenant-sync.patch` | Färdig patch: rättning i `lib/customer-portal/tenantSync.ts` och nytt test `__tests__/customer-sync-poa-terminal-reference.test.ts`. |
| `customer-sync-poa-terminal-reference.test.ts.txt` | Samma test som fristående fil för läsning. Ändelsen `.txt` gör att testet inte körs i CI innan rättningen är införd. |

Ingen fil utanför den här mappen ändras av grenen.

## 1. Felet

`writePowerOfAttorney` i `lib/customer-portal/tenantSync.ts` (cirka rad 1075–1233 på main) väljer `exactExisting` bland befintliga fullmakter utifrån referens, omfattning och dokument, men **inte status**. När en integrationsklient skickar om samma fullmakt med signeringsbevis uppdateras en `revoked`-rad till `signed`. Triggern `gridex_power_of_attorney_revocation_stamp_v1` (`supabase/migrations/20261211000100_data_attribution_poa_company_point.sql`, cirka rad 199–203) nollar sedan `revoked_at` när status lämnar `revoked`.

I samma körning händer dessutom (bekräftat i test):
- fångstbeviset kompletteras (`completePoaCaptureEvidence`),
- ett **nytt behörighetsdokument skapas från den återupplivade fullmakten** (`ensureAuthorizationDocumentFromPowerOfAttorney`),
- PDF-arkiv skapas (`ensurePoaPdfArchive`) och `power_of_attorney.signed` skickas.

Följd: en avslutad fullmakt kan åter användas för leverantörsbyte, och tiden för återkallelsen går förlorad.

Samma problem gäller fullmakter som är utgångna (lagrad status eller passerad giltighetstid), avvisade och ersatta.

Felet hittades i en oberoende granskning av #1546. #1546 rättar samma regel i `savePowerOfAttorney` (`lib/operations/db.part-1.ts`) men rör inte `tenantSync.ts`.

## 2. Rättningen (i patchen)

Samma regel som i #1546: en fullmakt är avslutad om den har status `rejected`, eller om `derivePowerOfAttorneyLifecycleStatus` (`lib/customers/poaReadiness.ts`) ger `revoked`, `replaced` eller `expired`.

- **Med referens:** om referensen tillhör en avslutad fullmakt kastas `POWER_OF_ATTORNEY_REFERENCE_CONFLICT`, samma fel som redan används när en referens återanvänds med annat dokument eller annan omfattning. En ny rad går inte att skapa, eftersom referensen är unik per bolag (`uq_powers_of_attorney_company_reference`, `supabase/migrations/20260816101505_partner_api_v1_multicompany_foundation.sql`).
- **Utan referens:** avslutade rader väljs inte som `exactExisting`. Den gamla raden lämnas orörd och omsändningen sparas som en ny fullmakt.
- **Villkorad uppdatering:** uppdateringen (även omförsöket vid `23514`) görs bara om status är densamma som när raden lästes (`.match({ status })`) och `revoked_at` fortfarande är null. Om fullmakten återkallas mellan läsning och skrivning uppdateras ingenting, och synken avbryts med det befintliga felet `POWER_OF_ATTORNEY_PERSISTENCE_FAILED`. Klienten kan då försöka igen och får vid nästa läsning konflikt eller en ny rad.
- **Urval:** `revoked_at`, `valid_from` och `valid_to` läses nu också. Alla tre är riktiga kolumner. `replaced_by_id` är ingen kolumn och läses inte.

Rättningen hänger inte på #1546 och fungerar på main.

## 3. Bevis

Testet anropar `syncTenantCustomerRecords` med en databas i minnet som efterliknar det unika referensindexet och återkallelsetriggern. Utvärdering, behörighetskedja och arkiv är stubbar som loggar sina anrop.

| Kontroll | Resultat |
|---|---|
| Nytt test mot oförändrad main | **7 fallerar**, 1 godkänt (kontrollfallet: öppet utkast kompletteras som tidigare) |
| Nytt test med rättningen | **8/8 godkända** |
| Befintliga synktester (`customer-sync-metering-point-owner-conflict`, `customer-sync-profile-patch`) med rättningen | 30/30 godkända |
| `tsc --noEmit` med rättningen | inga fel |
| Sondkörning mot main, återkallad rad efter omsändning | `{"status":"signed","revoked_at":null,"effects":["evidence:ended-poa","authorization:ended-poa","archive:ended-poa","event","event"]}` |

Fall i testet: återkallad, utgången (lagrad status), utgången (giltighetstiden passerad), avvisad, ersatt (alla med referens: konflikt och oförändrad rad), omsändning utan referens (ny rad, gammal orörd), samtidig återkallelse (ingen skrivning), samt öppet utkast (uppdateras som förut).

Kör så här, från en ren gren på aktuell main:

```bash
git apply quality/audits/poa-terminal-tenant-sync-20261219/terminal-poa-tenant-sync.patch
```

```bash
npx vitest run __tests__/customer-sync-poa-terminal-reference.test.ts __tests__/customer-sync-metering-point-owner-conflict.test.ts __tests__/customer-sync-profile-patch.test.ts
```

Så här ser du att testet fallerar utan rättningen (lägg bara till testet):

```bash
git apply --include='__tests__/*' quality/audits/poa-terminal-tenant-sync-20261219/terminal-poa-tenant-sync.patch
```

## 4. Samordning och blockering

- **Uppdraget sade att #1529 (A01) reserverar `tenantSync.ts`. Det stämmer inte.** #1529 ändrar bara fem filer i `customer-legal`. Ingen R443-gren och ingen av de 89 öppna PR:erna (2026-12-18) ändrar filen.
- **#840, kvitto 7836553289** (steg 1a för #1546) lämnar uttryckligen `tenantSync.ts` orörd och planerar steg 1b, en databasspärr.
- **Den verkliga reservationen** är taggen `refs/tags/agent-claims/masterplan/file-ecd85d8e41252448322899dcbfd07cde806a9c11b36e72c933406168b70b6a14` (sha256 av sökvägen `lib/customer-portal/tenantSync.ts`), pekande på receipt-commit `df8d149e613ed117b8faddb880b73d65b3ad9202` från 2026-11-19. Den gäller även `__tests__/customer-sync-legal-preflight.test.ts`. Den hör till Codex-PR #1107 (`codex/gridex-ops-customer-sync-legal-preflight`), som stängdes omergad vid PR-rensningen 2026-12-13 ("rättningen finns redan på main"). **Reservationen släpptes aldrig.**
- **Min reservation stoppades.** `masterplan-claim.py` stoppade på den befintliga taggen (`STOPPED_NO_WRITE_RIGHT`). Inget reserverades. Den privata planen och journalen stannade lokalt enligt protokollet och ingår inte här.
- Enligt `.agent-memory/masterplan-reservations.md` får en främmande reservation bara släppas på ägarens begäran eller med ett uttryckligt, avgränsat adminmandat.

**Avvikelse att känna till:** inför typkontrollen kopierades rättningen tillfälligt över `tenantSync.ts` i arbetskopian och återställdes direkt. Inget committades eller pushades.

## 5. Kvar att göra, i ordning

**A. Lös reservationen (blockerar B och C).** Antingen ger repoägaren ett uttryckligt, avgränsat adminmandat att släppa `file-ecd85d8e…` (kvitto `df8d149e`), eller så ber någon Codex-ägaren på #840 om frisläppning eller exakt filöverlämning. Därefter reserverar den agent som tar uppgiften `lib/customer-portal/tenantSync.ts` och `__tests__/customer-sync-poa-terminal-reference.test.ts` med `.agents/tools/masterplan-claim.py` och skriver en kort #840-kvittens.

**B. För in rättningen.** Ny gren från aktuell main, applicera patchen (eller skriv om enligt avsnitt 2), kör testet rött utan rättning och grönt med, kör typkontroll och synktesterna. Ta sedan bort `customer-sync-poa-terminal-reference.test.ts.txt` här, eftersom testet då finns i `__tests__/`.

**C. Granskning och leverans.** Två oberoende slutgranskare, ingen medförfattare. Normal leverans via den seriella leveransägaren, och en rad i `.agent-memory/handover.md`. Inget masterplan-ID berörs, så ingen rad i `coverage.json` ska ändras.

**D. Rätt HTTP-svar för konflikten (separat liten PR).** `POWER_OF_ATTORNEY_REFERENCE_CONFLICT` saknas i feltabellen i `lib/customer-portal/externalApi.ts` (cirka rad 407–480). Klienten får därför troligen 500 i stället för 409. Lägg till en mappning till 409 med ett svenskt meddelande, till exempel "Fullmakten med denna referens är avslutad eller binder annat dokument. En ny fullmakt kräver ny referens." Felet fanns redan före rättningen. Filen kräver egen reservation.

**E. Databasspärr, steg 1b (separat framåtriktad migrering).** En trigger som vägrar statusbyte bort från `revoked` (och övriga slutlägen) och aldrig nollar `revoked_at`. Den stänger alla skrivvägar på en gång, även `lib/ediel/portalTestCustomer.ts` (ändras i #1516 och #1535). Enligt kvitto 7836553289 skrivs den av befintlig GEN-tjänst först efter #1499, eftersom den kräver ny schemafångst. Samordnas på #840 innan någon skriver. Ändra inga redan applicerade migreringar.

**F. Gemensam regel efter #1546.** När både #1546 och den här rättningen är mergade bör regeln för avslutad fullmakt flyttas till en gemensam hjälpfunktion i `lib/customers/poaReadiness.ts`, så att kopiorna i `db.part-1.ts` och `tenantSync.ts` inte glider isär.

**G. Leta efter samma felklass på andra ställen.** Sök efter andra vägar som uppdaterar `powers_of_attorney.status` utan att först kontrollera slutläge, till exempel webbplatsens fullmaktsflöde (`lib/website/`), manuella mejlflöden, partner-API (`lib/partner-api/`) och `lib/ediel/portalTestCustomer.ts`. Varje bekräftad träff blir ett eget litet paket med egen reservation och eget test.

## 6. Lärdomar för samordningen

- Kontrollera reservationstaggarna (`refs/tags/agent-claims/masterplan/file-<sha256 av sökvägen>`) innan arbetet börjar. Ett namngivet PR-nummer räcker inte: här pekade uppdraget på #1529, men det var #1107 som höll filen.
- Stängda PR:er kan ha kvar reservationer som aldrig släppts. En inventering av sådana taggar mot stängda PR:er rekommenderas.
