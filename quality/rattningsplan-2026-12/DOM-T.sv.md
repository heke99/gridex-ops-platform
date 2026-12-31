# Domar för spår T

66 fall. RÄTTAD 52, VÄNTAR 13, ÄGARBESLUT 1, FINNS EJ 0 (en del av PROD-52 finns inte).

RÄTTAD betyder att koden är ändrad på grenen och att ett prov visar det nya beteendet, med de två undantagen nedan. Inget är driftsatt.
Prov: `drift` = `__tests__/ratta-t-drift.test.ts`, `siffror` = `__tests__/ratta-t-siffror.test.ts`, `logik` = `__tests__/ratta-t-logik.test.ts`.
Migreringar skrivs med sina sista siffror, till exempel 550 = `20270120679550`.

Rött före: samma prov mot main utan migreringarna gav 48 fel. Grönt efter: alla prov för spår T går igenom.
77 befintliga provfiler för de berörda delarna är körda. Typkontrollen är grön.
Två fall saknar eget beteendeprov och är bara typkontrollerade: PROD-49 (ett borttaget val) och PROD-313 (en ändrad rubrik).

## Rättade

| Id | Vad som ändrades | Bevis |
|---|---|---|
| PROD-111 | Ett pausat bolag prövas som om det vore aktivt. Pausens egna följder är inte längre hinder. Verkliga hinder stoppar som förut och allt förblir pausat. | 550, drift |
| PROD-201 | Stängning avslutar även det som pausen stoppat. Det bolaget själv pausat rörs inte. | 550, drift |
| PROD-34, PROD-06 | Startraden följer bolagets status. Aktiva bolag rättas en gång i migreringen. Gamla hinder och felkoder nollställs när bolaget blir aktivt. | 550, drift |
| PROD-132 | Utgången eller återkallad inbjudan ger en ny. Ett pågående utskick dubbleras inte. Äldre öppna länkar till samma person och bolag slutar gälla, även med annan roll. Faller det steget görs det vid nästa försök. | `companyInvitationFlow.ts`, siffror |
| PROD-289 | En utgången inbjudan visas som utgången och nekas med samma besked. | siffror |
| PROD-98 | Ett befintligt kontos namn skrivs inte över. Det gäller även ett inbjudet konto som aldrig loggat in. | siffror |
| PROD-133, PROD-21 | Ett nytt konto får välja lösenord även när kvittot eller loggen inte kan sparas. | siffror |
| PROD-49 | Valet att skapa en inbjudan utan mejl är borttaget ur kommandot, eftersom det aldrig gällde. | typkontroll |
| PROD-262, PROD-05 | Saknat elområde larmar. Kontrollen löser bara sina egna larm. | 551, drift |
| PROD-01, PROD-31 | Manuella steg och systemkonton larmar inte. | 551, drift |
| PROD-40 | Interna händelser läggs inte i webhookkön. Händelser som gett upp larmar och har ett eget tal i systemstatus. | 551, drift, `system-health/page.tsx` |
| PROD-151 | En saknad tabell redovisas som fel. Listan i `lib/ops/health.ts` är V:s och kan läggas till där. | 551, drift |
| PROD-103 | En uttryckligt avstängd funktion förblir avstängd trots webbplatsens nyckel. Avstämningen av webbplatsen skriver inte heller över den. | 552, `tenantWebsiteReadiness.ts`, drift, formagor |
| PROD-102 | Produktion förbereds först när bolaget är aktivt. | 552, drift |
| PROD-114 | Valet energitjänst går att spara. Valen "agent" och "other" nekas fortfarande och bör tas bort i A:s `companies/[id]/page.tsx`. | 552, drift |
| PROD-115 | Avsändare och svarsadress sparas per miljö. | 552, drift |
| PROD-55 | Startjobb som gett upp visas i systemstatus och kan köas om med skäl och logg. | 553, drift, logik |
| PROD-107 | Nytt hinder nekas medan en fil tas bort och går igenom efteråt. Ingen gallring är påslagen. | 554, drift |
| PROD-163, PROD-164 | Gallrade kundmånader skrivs inte om. Bolagets alla roller styr lagringstiden. | 555, siffror |
| PROD-270 | In- och utträde räknas från sammanhängande tid. Aktivitetsrapporten följer samma regel. Dess rad heter nu "Nya och återkommande kunder". | 555, siffror, `analytics-activity-metrics` |
| PROD-314 | Månadsgränsen är svensk tid. | 555, siffror |
| PROD-315 | En fullmakt räknas i de månader den gällde. | 555, siffror |
| PROD-316, PROD-325 | Bara skickade mätvärdesbegäranden räknas, efter sin typ, lika i analys och portfölj. | 555, siffror |
| PROD-310 | Bolagets plattform sparas med från och till. Historiken stannar där den hör hemma. En tidigare plattform ser bara sparade siffror för sina egna månader, med namn och status från flytten. | 556, siffror |
| PROD-313 | Talet heter "Skapade fullmakter". | `whitelabel/portfolio/page.tsx`, bara typkontroll |
| PROD-309 | Plattformsmedlem utan bolag kommer in på plattformens läsvyer. Bolagssidor och åtgärder nekas. V:s `lib/ediel/actorTesting.ts` utelämnar fortfarande läsrollen: lägg till `viewer` i `listWhiteLabelPlatformIdsForUser`. | logik |
| PROD-235 | Läsfel ger "Otillgängligt", inte noll. | logik |
| PROD-236 | Kontroller som inte kunde köras är gula och räknas för sig. | `admin-system-health-dashboard` |
| PROD-238 | En krasch lämnar ett kvitto med status "failed". | `ops-health-route` |
| GDX-03 | Läsfel visas som läsfel. | logik |
| PROD-105 | Vyn säger vad som saknas i avsändaren. Databasens nekande översätts. Databasspärren finns kvar. | logik |
| PROD-246 | Verifieringen nollställs bara när domän eller adress ändras. | logik |
| PROD-247 | DNS-listan byts när posterna skiljer sig. | logik |
| PROD-224 | En nyckel som aldrig visades ersätts vid nästa försök. En visad eller äldre nyckel rörs aldrig. Vid samtidiga försök lämnas bara den gällande nyckeln ut. | logik |
| PROD-225 | Nekas bolaget läggs den tidigare portaladressen tillbaka. Adressen kontrolleras fortfarande innan en nyckel skapas. | logik, `tenant-website-go-live-selection` |
| PROD-320 | Avtal utan signeringsdag eller underlag gäller som förut men ger en tydlig varning. Registret visar en lista att fylla i. | logik, `grid-owner-agreements-page.test.ts` |
| PROD-317 | Nyckeln släpps vid nekande. Samma fel fanns i `requestMeteringAccess.ts` och är rättat. | logik |
| PROD-35 | Bara vald meddelandetyp märks klar. Båda märks när båda vägarna skapas. | `ratta-t-testforberedelse` |
| PROD-42 | Klockan mäts mot en annan dators tid. Utan svar blir det en varning. Plattformens mätning gäller alla bolag. Driftkontrollen visar en osäker klocka som varning. | logik |
| ONB-06, ONB-07, ONB-08, ONB-09, ONB-10, ONB-11, GDX-01 | Startlistan räknas om på ett ställe, i databasen, med rätt krav. Energitjänsteföretag prövas mot sin egen roll. | 557, siffror |

## Väntar

| Id | Dom | Färdigt förslag |
|---|---|---|
| PROD-29 | VÄNTAR A | Databasdelen är klar (553, drift). I `automation.part-3.ts`: lägg till `job?: { id: string; companyId: string }` i `processCustomerOperationJobs` och hämta då jobbet med `gridex_claim_customer_operation_job_v1(p_worker_id, p_company_id, p_job_id)`. Skicka sedan `job` från `customers/[id]/actions.part-2.ts` rad 737 och 793. |
| PROD-47 | VÄNTAR A | Läsläget finns i `getCompanyProductionReadiness` och är provat (`ediel-production-readiness-mailbox`). I `go-live/[companyId]/page.tsx` rad 105: `{ checkedBy: admin.userId, readOnly: true }`. |
| PROD-43 | VÄNTAR A | Spara `metadata.test_company = true` i `createCompanyAction` när provet skickar ett dolt fält, och låt bara plattformens administratör sätta det. Skicka sedan fältet från `tenant-bootstrap.spec.mjs`. |
| PROD-52 | VÄNTAR A och V | Databasen stoppar redan status `deleted_test_only` när historik finns (`gridex_guard_company_disposable_status_v1`), så den delen FINNS EJ. Kvar: låt `safeCount` i `governance.ts` kasta vid läsfel, och kräv testmärkningen från PROD-43 i `deleteTestCompanyAction`. |
| PROD-200 | VÄNTAR A och V | Lägg `expected_version` i formuläret i `companies/page.tsx`. Skicka det som förväntad version i `actions.ts` i stället för att läsa en färsk, och visa databasens konflikt. |
| ONB-02 | VÄNTAR A | Lägg till rollval, elhandlare eller energitjänst, i skapandeformuläret. Skicka valt värde i stället för fast `electricity_supplier`. |
| ONB-03 | VÄNTAR A | Skapa nyckeln när formuläret visas, skicka den som dolt fält och använd den i `tenant-provision:`. |
| ONB-05 | VÄNTAR A | Läs `error` från båda uppdateringarna i städningen. Säg om bolaget arkiverades eller finns kvar. |
| ONB-12 | VÄNTAR A | Ersätt `edielPrepared` i `companies/[id]/page.tsx` med svaret från `gridex_company_go_live_readiness`, samma som go-live-sidan. |
| PROD-165 | VÄNTAR V | Visa inte Återaktivera när rollen är `owner` i `companies/[id]/users/page.tsx`. Databasen nekar den redan. |
| PROD-269 | VÄNTAR V | Databasen (556) och åtgärden är klara och provade. Lägg till `<input type="hidden" name="expected_white_label_platform_id" value={company.white_label_platform_id ?? ''} />` i `white-labels/page.tsx`. Tills dess sparas som förut. |
| GDX-14 | VÄNTAR G | Kontrollera på servern i `ediel/readiness/actions.ts` att bolaget är aktivt, att rollen finns i `tenant_actor_roles` och att meddelandetypen är känd. |
| PROD-15 | VÄNTAR G | Läs aktiv testkonfiguration i `environmentGate.ts` med samma villkor som `canonical_bind_test_run_active_configuration`. Visa hindret före start. |

## Ägarbeslut

| Id | Fråga |
|---|---|
| PROD-321 | Avtalet säger inte vilken part eller vilket ombud det gäller. Ska registret få ett sådant fält, och vem ska fylla i det för gamla avtal? I dag stoppas sändningen säkert när två avtal passar. |

## Att tänka på före driftsättning

- PROD-111: en webbplatsnyckel utan slutfört installationskvitto stoppas av den befintliga spärren även vid återaktivering. Då faller hela bytet och bolaget är fortsatt pausat. Kontrollera kvittot innan ett sådant bolag slås på.
- PROD-320: ofullständiga nätägaravtal stoppar ingenting. En hård spärr är ägarens beslut.
- PROD-224: nycklar som skapats före ändringen saknar märkning och antas vara i bruk. En förlorad äldre nyckel byts för hand som i dag.
- PROD-310: tidigare plattformsbyten hämtas ur loggen. Saknas logg gäller dagens plattform bakåt. För redan avslutade perioder används bolagets namn vid migreringen, och dåvarande status är okänd. Månader utan sparade siffror visas inte för den tidigare plattformen.
- PROD-21: den som redan tagit emot inbjudan och öppnar länken igen får inte lösenordssteget på nytt. Glömt lösenord gäller då.
- Schemafil och databastyper är inte ändrade. De tas ut i det ordinarie flödet.

## Kontrollsummor till migreringsmanifestet

Raderna läggs under `files` i `scripts/migration-history-manifest.additions.json`.

```json
"20270120679550_tenant_lifecycle_reactivation.sql": "d49cfbcb2d678489e4d89a4ad93ebf00df2308522e140dbf9598b75370b3a33c",
"20270120679551_reconciliation_findings_scope.sql": "1105002be15e969188ea79fceee70f56ccbf9289fb4199daee0b06450145a961",
"20270120679552_company_capability_and_actor_profile.sql": "1c3331b3b3fd709c9ee63a5f04b8325fe0a9e2e077c9662a24010ef6c608c616",
"20270120679553_selected_background_jobs.sql": "ec087dcc688833e141ac64a36bcdd0722f32e03399745c20b66df01df55feecd",
"20270120679554_customer_file_deletion_hold.sql": "0e9a67ffcb44cd54a73672950b4a3a166c0fe3dfacbd517e53204f9afeb6202f",
"20270120679555_portfolio_and_analytics_counts.sql": "b81e7202c4871218c54ff3a180d8897657637423323fabf1f2350d6ed066e913",
"20270120679556_white_label_history.sql": "b170ef93f9f5956f7524164e8ff071d3417e62f377b56bd95c39464de2eb5f54",
"20270120679557_company_onboarding_single_path.sql": "3d21498cdc3c48b118221c5be5a6a7ffad47dd226022341defe1031e69441fe1"
```
