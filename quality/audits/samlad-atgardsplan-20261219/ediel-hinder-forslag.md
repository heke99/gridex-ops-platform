# Hinder för det skarpa bytet som ligger i Ediel-zonen: förslag

Inget av detta är infört. Förslag 1 och 2 är provade tillsammans i en kopia utanför repot. De övriga är lästa i koden men inte provade.

## 1. Vägen till nätägaren kan aldrig godkännas

**Fil:** `lib/ediel/routeProfileProductionReadiness.ts:287`

```ts
// före
if (production && (profile.is_production_ready === false || lower(profile.production_mode) === 'disabled')) {
// efter
if (production && !input.approveProduction && (profile.is_production_ready === false || lower(profile.production_mode) === 'disabled')) {
```

**Varför:** godkännandet är det som sätter `is_production_ready`. I dag nekas godkännandet för att vägen inte redan är godkänd.

**Test:** `approveRouteProfileProductionAction` på en ny Z03-väg där allt annat är klart ska ge `route_profile_production_approved`. I dag blir svaret `production_route_profile_not_ready`.

**Risk:** låg. Ediel-ID, adress, certifikat, säkerhetspolicy och referens prövas som förut vid godkännandet, och vid varje sändning gäller villkoret oförändrat.

## 2. Första sändningen kräver ett meddelande som inte får skapas

**Filer:** `lib/ediel/routeProfileProductionReadiness.ts:301` (ta bort villkoret om `production_send_locked`) och `lib/routes/routeDecisionEngine.ts`, blocket med koden `production_send_locked`: `addIssue(blockingReasons, {` blir `addIssue(warnings, { severity: "warning",`.

**Varför:** aktiveringen kräver ett sparat, utgående produktionsmeddelande för torrkörning. Meddelandet får inte förberedas förrän första sändningen är godkänd, och den godkänns efter aktiveringen.

**Prövat:** med förslag 1 och 2 och ett påhittat certifikatsvar skapades en Z03 med rätt mottagare och referens `23-DDQ-PRODAT`. Utkorgen stoppade den ändå: `canonical_production_state_missing`, status `blocked_tenant_state`, noll skickade. De 13 befintliga testfilerna som rör vägarna (440 test) var gröna i kopian.

**Risk:** medel. Låset flyttas från förberedelsen till sändningen, där `lib/ediel/outbox/readinessGuard.ts:21` redan prövar det. Ta inte bort den kontrollen. Lägg till ett test som visar att ett förberett meddelande inte lämnar utkorgen utan godkännande.

**Återstår även efter ändringen:** `resolveSwitchEnvironment` nekar personalen produktion tills bolaget är i drift. Det första meddelandet behöver därför ett eget steg för plattformens administratör, "förbered för torrkörning". Ägaren behöver besluta om det.

## 3. Vägen skapas med Z01 när registret saknar meddelandekod

**Fil:** `lib/ediel/routeMaterializer.ts:130` (`defaultMessageCode` ger `Z01` för PRODAT) och rad 433 (kopian av sändlåset).

**Förslag:** utan kod skapas en väg för Z01 och en för Z03, som databasfunktionen gör efter `20261231992200`. Referensen hämtas med `resolveProdatApplicationReferenceForProcess`. Kopian av låset tas bort; läs `ediel_actor_settings` i stället. Raderna 633 och 904 stoppar vägar med `auto_send_allowed = false`, men `ediel_verify_registry_el_actor_v1` sätter alltid det värdet efter kontroll. Där behövs ett beslut om vilket som ska gälla.

**Test:** en PRODAT-väg utan kod ger både Z01 och Z03, och ett godkänt lås syns utan ny körning.

**Risk:** medel. Fler vägprofiler skapas. Personalens knapp för Ediel-vägar använder databasfunktionen, så bytet är inte beroende av detta.

## 4. Fel referens i startöversikten och för UTILTS

**Fil:** `lib/ediel/platformGoLive.ts`: `routeMatchesFamily` känner bara igen referensen `PRODAT`, och reservvärdet är `"PRODAT"`.

**Förslag:** känn igen `23-DDQ-PRODAT` och ta bort reservvärdet, så att saknad referens syns som saknad.

**UTILTS:** guiden skriver fortfarande `UTILTS`, eftersom det låsta testet `__tests__/ediel-route-wizard-mailbox-scope.test.ts` kräver det. I ops-dev har 174 UTILTS-profiler `23-DGI-PRODAT`. Ediel-sessionen behöver fastställa rätt värde och ändra testet.

**Risk:** låg för översikten.

## 5. Tyst testmiljö och kvarblivet testutskick

**Filer:** `lib/ediel/flows/prodatSwitch.ts:142` och `:188`: `params.environment ?? 'test'`.

```ts
// efter, före första användningen
if (params.environment !== 'test' && params.environment !== 'production') throw new Error('switch_environment_required')
```

Samma sak gäller `lib/ediel/prodat/compatAdapter.ts:648` (`input.environment ?? 'test'`).

**Test:** anrop utan miljö ska ge felet och inte skapa något meddelande.

**Risk:** låg. Alla anrop utanför Ediel-zonen anger miljön. Andra anrop i zonen måste kontrolleras först.

**`lib/ediel/flows/shared.ts:138`:** felet är löst utanför zonen. `lib/operations/leftoverTestOutbound.ts` stänger testutskicket innan det skarpa skapas. Den som senare ändrar `findOrCreateSwitchOutbound` bör söka per miljö där.

## 6. Nätägarens kvitto

Mätmetodens underlag kräver i dag ett kvitto och en nyckel från varje nätägare (`network_registry`). Att de kommer från nätägaren intygas av två personer i bolaget utifrån nätägarens handling, en som registrerar och en som godkänner; systemet kan inte se det självt. Edielportalens registerfil innehåller samma uppgift om vem som är nätägare.

**Förslag:** godta den inlästa registerfilen, granskad av en annan person, som källa i stället för ett kvitto per nätägare. Det kräver ett beslut av ägaren och Ediel-sessionen, eftersom det ändrar vad som räknas som underlag.

**Risk:** hög om det görs utan beslut.

## 7. E2SE7A från 2027-04-01

Regelutgåvan på main har övergången: båda versionerna 1–14 april, därefter bara E2SE7A. Paketet i `ediel_rule_packs` finns bara för 26.A (E2SE6A), och ingen migrering på main eller fil i #1607 lägger till 27.A. Migreringarna med utgåvan är inte heller körda i ops-dev.

**Krävs:** en ny framåtmigrering från Ediel-sessionen med PRODAT 27.A (E2SE7A, från 2027-04-01), dess profiler, förmågor och källor, samt slutdatum på 26.A. Väljaren kräver exakt ett träffat paket per datum, så mottagningen under 1–14 april måste hanteras uttryckligen.

**Test:** ett byte som skapas 2027-03-31 får E2SE6A och ett som skapas 2027-04-01 får E2SE7A. Inget datum får två eller noll paket.
