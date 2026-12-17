# Struktur, arkitektur och samordning – plan

Datum 2026-12-15. Hör ihop med `plan-rattning.md` (beslut och rättningar) och `oversyn-enkelhet.md` (målbild). Det här dokumentet svarar på två frågor:

1. Hur ska systemet byggas för att bli så enkelt och tåligt som möjligt?
2. Hur ändrar vi allt utan att krocka med andra som arbetar i samma projekt?

**Inget i planen påbörjas utan ägarens ja.** Planen kompletteras när API-agenten har svarat (avsnitt 6).

---

## 1. Grundidé i en mening

**Varje sak beskrivs på ett ställe, och allt annat läser därifrån.** I dag beskrivs till exempel en sidas behörighet på tre ställen: i sidan, i menyn och i länkarna. Därför kan de säga olika saker, och då uppstår döda länkar och knappar som nekas. När en sak bara finns på ett ställe kan de inte längre säga emot varandra.

---

## 2. Fem "en källa"-register – kärnan i arkitekturen

| Register | Vad det innehåller | Vad som läser det | Vad det ersätter i dag |
|---|---|---|---|
| **Sidregistret** | Varje sida: adress, svenskt namn, vem som får öppna den, var den finns i menyn | Sidornas kontroll, menyn, alla länkar, rollmatrisen och den automatiska behörighetskontrollen | Krav som skrivs i sidan, i menyn och i länkkontrollen var för sig |
| **Rollregistret** | Varje roll: svenskt namn, beskrivning och rättigheter | Appen, databasen (genereras därifrån) och inbjudan | Rollerna beskrivs i dag i både appen och databasen och måste hållas lika för hand |
| **Behörighetskontrollen** | En enda fråga: "får den här personen göra det här i det här bolaget?" | Alla knappar, åtgärder, gränssnitt och schemalagda jobb | Ett femtontal olika sätt att fråga, med olika beteende vid nej |
| **Ordlistan** | Varje status och fackord med ett svenskt namn och en förklaring | Personaldelen, kundportalen och e-posten | Samma sak heter olika på olika sidor |
| **Felregeln** | Hur ett fel visas: kort svensk text, aldrig databasens text eller en kod | Alla åtgärder | Två regelböcker med motsatt hållning |

Varje register får ett automatiskt test som stoppar en ändring om någon går runt registret. Exempel: en länk till en sida som rollen inte får öppna, eller en roll som är olika i appen och databasen.

**Behörighetskontrollen är alltid bunden till ett bolag.** Granskningen hittade ett ställe där kontrollen läser rättigheter från det bolag användaren har valt, medan handlingen gäller ett annat bolag (avtalskanaler, `plan-rattning.md` 3.3). Med en enda kontroll som alltid får bolaget som indata kan det felet inte uppstå igen.

---

## 3. Lager – vem får prata med vem

Systemet delas i fem lager. Ett lager får bara använda lagret under sig:

1. **Skärmar** – det personal och kunder ser. Hämtar färdiga uppgifter och visar dem.
2. **Åtgärder** – det som händer när man trycker på en knapp. Kontrollerar behörighet och anropar verksamhetsreglerna.
3. **Verksamhetsregler** – hur ett byte, ett avtal eller en faktura fungerar. Här finns logiken, en gång.
4. **Databasåtkomst** – läser och skriver, alltid inom rätt bolag.
5. **Databasen** – med sina egna skydd, som aldrig tas bort.

Det som går fel i dag är främst att skärmar innehåller regler och databasanrop direkt. Avtalssidan på 1 743 rader är egentligen två sidor plus regler i en fil. Regeln införs **för ny och ändrad kod**. Befintlig kod flyttas efter hand, aldrig i en stor omtag.

---

## 4. En låda per verksamhetsområde

I dag finns 62 lådor, och samma sak ligger i flera av dem. Förslaget är elva områden. Det är ett förslag: placeringen bekräftas fil för fil när flytten görs.

| Område | Innehåll | Dagens lådor (ungefär) |
|---|---|---|
| **Kund** | Kundregister, anläggningar, mätpunkter, ärenden, kundservice, kundnummer, kundaviseringar | customers, customer-operations, customer-service, customer-cases, customer-sites, customer-numbers, customer-notifications, facility, masterdata, intakes |
| **Avtal och pris** | Avtalsutbud, kundavtal, externa avtal, priser och spotpriser | contracts, customer-contracts, external-contracts, pricing |
| **Leverans och drift** | Byten, flyttar, arbetskö, automation, mätvärden, prognoser | operations, ops, automation, metering, energy, forecasting |
| **Elmarknaden** | Meddelanden med nätbolag, kommunikationsvägar, aktörer, nätbolag | ediel, routes, actor-registry, grid-owners |
| **Fakturering** | Underlag, fakturor, export, fakturaleverantörer | billing, cis |
| **Bolag och plattform** | Bolag, användare, roller, inloggning, uppstart | tenant, platform, onboarding, launch, rbac, auth, admin |
| **Kundportal och webb** | Mina sidor och bolagens webbplatser | customer-portal, website |
| **Kopplingar** | API för partner, personal och webb, e-post, inkommande post | integrations, partner-api, staff-api, api, email, inbound-mail |
| **Juridik och dataskydd** | Juridiska texter, villkor, gallring, GDPR | legal, customer-legal, gdpr, opsMaster |
| **Uppföljning** | Rapporter, analys, revisionslogg, händelser | analytics, read-models, audit, events |
| **Gemensamt** | Databaskoppling, tid, validering, fel, loggning, ordlista | supabase, http, time, validation, errors, logging, ui, env, runtime, security, documents, performance |

Elmarknadens låda är i dag nästan hälften av all kod (143 000 rader, 909 filer). Den delas inte om nu. Den ägs av elmarknadsarbetet (masterplanen), och bara den kan ändra den. Där gäller bara att gemensamma ord och fel går via ordlistan och felregeln.

**Filer delade i "del 1–4":** 57 filer. De byter namn efter innehåll, en mapp i taget, i samma ändring som mappen flyttas.

---

## 5. Hur vi ändrar allt utan att krocka

### 5.1 Vem arbetar med vad just nu (2026-12-15)

| Vem | Pågående arbete | Filer som berör oss |
|---|---|---|
| **API-agenten** (sessionen "Ops development API dokumentation granskning") | PR #1468–#1471, staplade på varandra: säkerhet, kontrakt, moduler per bolag och avveckling av gamla gränssnitt | `lib/partner-api/**`, `lib/integrations/**`, `lib/customer-portal/apiData.ts`, `lib/customer-portal/customerEvents.ts`, `app/admin/companies/[id]/TenantPlatformControls.tsx`, `app/admin/companies/[id]/CompanyApiModulesPanel.tsx`, `app/admin/platform/api-clients/**`, `scripts/security-audit-rbac.mjs`, `app/api/v1/**`, `app/api/partner/**` |
| **Öppna PR från andra** | #1430 aktiveringsläge, #1427 partnerplattformens portfölj, #1465 testbevis, #1299 databasmanifest, #1174 signeringsgenväg | `app/admin/companies/page.tsx`, `app/admin/platform/companies/[companyId]/activation/**`, `app/admin/whitelabel/portfolio/**`, `lib/analytics/customerPortfolio.ts`, `app/admin/customers/[id]/layout.tsx` |
| **Elmarknadsarbetet** (masterplanen, samordnas i #766) | Regler och kontrakt för meddelanden med nätbolag | `lib/ediel/**`, täckningsregistret. Kräver reservation enligt projektets reservationsregler |
| **Den som genererar databasbilden** | Helbild av databasen, typer och manifest | `supabase/schema.sql`, `supabase/database.types.ts`, `scripts/supabase-types-manifest.json`, `scripts/migration-history-manifest.json`. Vi skriver aldrig i dem |
| **Vi** (den här sessionen) | 15 ändringar på grenen `claude/happy-albattani-uq13mu`, ännu inte i huvudgrenen | Se `plan-rattning.md` |

### 5.2 Sju regler

1. **En skrivare per fil.** Före varje steg listas filerna steget ändrar. Steget jämförs med öppna PR och med #766. Rör ett annat arbete samma fil väntar vi, eller så kommer vi överens om en uttrycklig överlämning.
2. **Heta filer har en ägare i taget.** Rollregistret, sidregistret, behörighetskontrollen, menyn och den automatiska behörighetskontrollen ändras bara i *ett* spår, i tur och ordning. API-agenten och vi turas om; ingen ändrar dem parallellt.
3. **Små ändringar från aktuell huvudgren.** Ett steg blir en PR som läggs in samma dag som den är grön och granskad. Inga långlivade grenar som samlar på sig.
4. **Ersatt 2026-12-15 av kön i `plan-ui-och-api.md` 5.2** (tidsnummer efter senaste i huvudgrenen, efter elmarknadens väntande ändringar). Ursprungligt förslag: **Egna tidsintervall för databasändringar.** Varje spår får sitt intervall i filnamnet, så att ordningen aldrig krockar. Förslag: UI- och rollspåret använder `20261216100000`–`20261216199999` och framåt per dag. API-agenten anger sitt. Listan med kontrollsummor för databasändringar ändras bara genom att lägga till rader längst ned.
5. **Flyttar sist, och med vägvisare.** En mapp flyttas först när ingen öppen PR rör den. Den gamla platsen pekar vidare till den nya under en övergångstid, så att andras pågående arbete fungerar. Flytten meddelas på #766 innan.
6. **Fyra spår, tydliga gränser.**
   - **A, gränssnitt och texter:** kan gå parallellt, fil för fil.
   - **B, roller och behörighet:** ett enda spår i tur och ordning, eftersom alla rör samma heta filer.
   - **C, struktur och flytt:** sist, ett område i taget.
   - **D, API:** API-agentens; vi rör inte dess filer.
7. **Två oberoende granskare** innan något läggs in i huvudgrenen. Den som har skrivit ändringen granskar den inte.
8. **API-agentens regler gäller också oss:** se 6.4 (rör inte elmarknadsarbetet, kontrollera öppna PR och #840, ny databasändring via databasägaren, bevisrader högst tre rader bort, granskade filer i behörighetskontrollen).

### 5.3 Konkreta krockar att lösa först

| Krock | Lösning |
|---|---|
| PR #1468 ändrar partnerns rättigheter och kundportalens gränssnittsdata | Roller för partneransvarig och teknisk integration (B10, B18) väntar tills #1468 är inne. Kundportalens textändringar rör inte `apiData.ts` och `customerEvents.ts`. |
| PR #1470 ändrar plattformens bolagssida och den automatiska behörighetskontrollen | Plattformens texter (del 2 i textlistan) och ändringar i `security-audit-rbac.mjs` väntar tills #1470 är inne. |
| PR #1174 ändrar signeringsgenvägen på kundkortet | Signering (B11) rör samma fil. Ägaren avgör om #1174 läggs in först eller ersätts av B11. |
| PR #1427 och #1430 rör partnerplattformen och bolagslistan | Sammanslagning av partnerplattformens sidor (steg 25) väntar tills de är avgjorda. |
| Vår gren har 15 ändringar som inte är i huvudgrenen | Delas upp i några PR efter innehåll (granskningsdokument, gränssnitt, avstängning och revisionslogg) och läggs in först, innan nya steg börjar. |

---

## 6. Bygga tillsammans med API-agenten

API-agenten svarade 2026-12-15 med en lista på 38 punkter: `quality/audits/api-yta-granskning-2026-12-14/ATGARDSLISTA.md` på grenen `claude/adoring-goldberg-t8f65q`. Den listan är källan; här står bara hur den passar ihop med vår plan. Inget av detta är påbörjat av oss.

### 6.1 API-agentens lista i korthet

| Grupp | Punkter | Vad det handlar om | Vem gör det |
|---|---|---|---|
| Få in det som redan är gjort | 1–4 | Fyra färdiga ändringar (#1468–#1471) ska granskas och läggas in i ordning. Efter #1468 måste databasägaren köra en engångsrättning så att befintliga partnernycklar fungerar igen | API-agenten, databasägaren |
| Säkerhet | 5–9 | **5:** alla inloggade kan i dag läsa alla bolags inställningar för kopplingar (bekräftat, medelallvarligt). **6:** nya bolag ska som standard kräva att kundportalen styrker vem kunden är. **7:** regel som hindrar att nya kopplingar går förbi bolagsspärren. **8:** kundportalens åtkomstlogg är tom. **9:** kontroll att en kundreferens inte kan användas för att slå upp fel kund | 5: databasägaren. 6–9: API-agenten |
| Moduler per bolag | 10–15 | Varje funktion i kopplingarna hör till en modul. Formuläret för nycklar och bolagskortet ska visa vilka moduler bolaget har, och utvecklarsidan ska förklara felet "modulen är avstängd". **12 kräver beslut** om vad ett nytt bolag får från start | 10, 14: API-agenten. 11, 13: gränssnitt (se 6.3). 15: databasägaren |
| Utvecklarsidan | 16–22 | Ett språk (**16 kräver beslut**), en sida per modul, länkar till alla beskrivningar, lista över det som avvecklas. 20–22 kräver en ny utgåva och samordning med den som släpper utgåvor och med elmarknadsarbetet | 16–19: API-agenten. 20–22: utgåveansvarig och elmarknadsarbetet |
| Avveckling efter 2027-03-31 | 23–26 | Kontakta de få som fortfarande använder gamla vägar, ta bort dem efter slutdatum. **26 kräver beslut:** kundnotiser har ingen avsändare och är tomma – ta bort, eller bygg dem och ge Mina sidor en notisvy | API-agenten, efter slutdatum |
| Förenkling inuti | 27–35 | En gemensam väg för varje koppling, en enda källa för behörigheter, en gemensam tabell mot dubbla skrivningar, rensning av oanvända databasdelar, ett partnerlager i stället för fyra | API-agenten. 28, 29, 31: databasägaren. 33: blockerad av elmarknadsarbetet |
| Inte kontrollerat än | 36–38 | Användningssiffrorna kommer bara från en testmiljö. Antal personalnycklar okänt. Elmarknadens och interna vägar är bara listade, inte granskade | Kontrolleras innan något tas bort |

### 6.2 Så passar de två planerna ihop

**Två lager, en modell.** API-agentens moduler säger *vad bolaget har köpt*. Våra roller säger *vad personen får göra*. En åtgärd kräver båda. Det betyder:
- Våra fem register (avsnitt 2) får en sjätte rad: **modulregistret**, som API-agenten äger (`lib/integrations/apiModules.ts`). Sidregistret ska kunna säga "sidan kräver modul X och rättighet Y".
- Rollerna partneransvarig och teknisk integration (B10, B18) byggs ovanpå API-agentens nya partnerrättigheter i #1468 och modulerna i #1470, inte bredvid.
- Felregeln (avsnitt 2) får en känd svensk text för "modulen är avstängd för bolaget", samma ord i personalens gränssnitt som på utvecklarsidan.

**Samma fel hittat av båda.** API-agentens punkt 5 (alla ser alla bolags inställningar) är samma typ av fel som vårt prisfynd (rättigheter hämtas från ett bolag men åtgärden gäller ett annat). Båda hamnar under *bolagsbunden behörighetskontroll* i avsnitt 2, och rättas först.

**Inga krockar i spår A och B så länge vi följer turordningen nedan.** Vår plan rör inte utvecklarsidan (`app/developers/**`) eller kopplingarnas kod. API-agentens plan rör inte våra personalsidor, utom tre filer (6.3).

### 6.3 Filer som båda vill ändra – turordning

| Fil | API-agenten vill | Vi vill | Turordning |
|---|---|---|---|
| `app/admin/companies/[id]/TenantPlatformControls.tsx` | Visa "styrk kunden" som standard (6) och avstängda moduler (11) | Byta tekniska ord (textlistan, del 2) | API-agenten först (6, 11), sedan våra texter i samma fil |
| `app/admin/platform/api-clients/CreateApiClientForm.tsx` | Grå ut avstängda moduler (11) | Samma namn på sidan i menyn och rubriken | API-agenten först, sedan våra texter |
| `app/admin/companies/[id]/page.tsx` (bolagskortet) | Märke per modul (13) | Fel länk, dubbel redigering av bolagsuppgifter, texter | Vi först (rättning av länk och texter är små), sedan märket. Kan också göras som en gemensam ändring av en av oss efter överenskommelse |
| `lib/admin/accessModel.ts`, `lib/admin/navigation.ts`, `scripts/security-audit-rbac.mjs` | Påverkas av 7 och om nya sidor kräver rättigheter | Rollernas rättigheter (etapp 3) | Regel 2: ett spår i taget. API-agentens #1470 först, sedan vårt spår B |
| Mina sidor (kundportalen) | Bara om ägaren väljer att bygga kundnotiser (26) | Kundtexter (textlistan, del 1) | Våra texter först; en eventuell notisvy byggs efter beslutet |

### 6.4 Regler vi tar över från API-agenten

Dessa gäller nu även våra steg (läggs till som regel 8 i 5.2):
1. **Rör inte elmarknadsarbetet:** `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`, `app/api/ediel/**`, `app/api/{admin,internal,cron}/ediel/**`, `lib/ediel/**`, `scripts/*ediel*`, `scripts/helpers/ediel*`, `__tests__/ediel*`. Inte heller `.github/workflows/**` eller `.agent-memory/masterplan-*`.
2. **Öppna PR från andra:** kontrollera filerna med `gh api repos/heke99/gridex-ops-platform/pulls/<n>/files` och läs senaste kommentarerna i #840 före varje steg. Känt exempel: `quality/assurance/two-tenant-fixtures.json` (#1427).
3. **Ny databasändring kräver databasägaren.** En ny migrationsfil kräver en ny typfångst som skriver i elmarknadens filer. Våra steg som behöver databasändring (signering B11, kundtjänst B12, priser B13, drift B14) görs därför tillsammans med databasägaren, eller lämnas som färdig körbok.
4. **Bevisrader i tvåbolagstestet** får inte flyttas mer än tre rader. Nya hjälpfunktioner läggs sist i filer som citeras, t.ex. `lib/integrations/apiAuth.ts` och `lib/customer-portal/apiData.ts`.
5. **Den automatiska behörighetskontrollen:** varje personalsida som använder den breda databasnyckeln ska stå i listan över granskade filer i `scripts/security-audit-rbac.mjs`, med en kommentar.

Obs: vår revisionsloggsändring (commit 71b6f68a) innehåller en ny migration. Enligt regel 3 ska den gå via databasägaren innan den läggs in i huvudgrenen.

### 6.5 Beslut som ägaren behöver ta (samlat)

**Alla fem är beslutade 2026-12-16: 1A, 2A, 3A, 4A och 5A. Se `plan-ui-och-api.md` avsnitt 7.**

| # | Fråga | API-agentens eller vårt förslag |
|---|---|---|
| 1 | **Punkt 12:** vilka moduler får ett nytt bolag från start? | Webbplats, Mina sidor och Händelser på, övriga av. Gäller bara nya bolag |
| 2 | **Punkt 16:** vilket språk på utvecklarsidan? | Vårt förslag: svenska för förklaringar, engelska bara för tekniska namn som utvecklare skriver i kod. Ägaren avgör |
| 3 | **Punkt 26:** kundnotiser – ta bort eller bygga? | Vårt förslag: ta bort nu (ingen avsändare, inga rader); bygg senare om ett elbolag behöver det, då med en notisvy i Mina sidor |
| 4 | **#1174 eller B11** för signeringsgenvägen på kundkortet | Se 5.3 |
| 5 | **Punkt 31:** får oanvända databasdelar med data tas bort? | Först efter kontroll i alla miljöer (punkt 36) |

### 6.6 API-agentens direkta svar (2026-12-15)

API-agenten svarade också direkt till den här sessionen. Det bekräftar listan ovan och tillför:

- **Status:** #1468–#1470 har röda kontroller som beror på testmiljön; #1471, som innehåller allt, är helt grön. Ägaren har bett API-agenten vänta med omkörning. Ingen av de fyra är granskad än.
- **Inga databasändringar och inga personalroller ändrade** i #1468–#1471. API-agenten har inte rört `lib/admin/accessModel.ts` eller rollprofilen i databasen.
- **Partnerroller:** partnerkopplingen använder en nyckel med egna rättigheter, inte en personalroll. Att skapa nycklar och slå på moduler kräver i dag plattformsadmin. Om partneransvarig (B10) ska få göra det måste det byggas – det blir en del av vårt spår B efter #1470.
- **Ensam skrivrätt för API-agenten tills #1468–#1471 är inne:** `lib/partner-api/**`, `app/api/partner/v1/[[...path]]/route.ts`, sju filer i `lib/integrations/` (`apiAuth.ts`, `apiClientScopes.ts`, `apiModules.ts`, `apiModuleGate.ts`, `legacyApiCompatibility.json`, `legacyCompatibilityStatus.ts`, `openApiReleaseManifest.ts`), `lib/customer-portal/apiData.ts`, `lib/customer-portal/customerEvents.ts`, `app/admin/companies/[id]/TenantPlatformControls.tsx`, `app/admin/companies/[id]/CompanyApiModulesPanel.tsx`, `app/admin/platform/api-clients/CreateApiClientForm.tsx`, `app/admin/platform/api-clients/moduleActions.ts`, de ändrade vägarna under `app/api/v1/**`, `app/developers/page.tsx`, `app/developers/customer-portal-api/page.tsx`, `scripts/security-audit-rbac.mjs`, `scripts/check-api-documentation-version.cjs`.
- **Fritt för oss:** övriga filer i `lib/customer-portal/**` och `app/admin/companies/[id]/**` (bland annat bolagskortets `page.tsx` och `layout.tsx`).
- **Om vi behöver en av dess filer före merge:** vi säger till och avgränsar exakta rader. Nya rader i listan över granskade filer i behörighetskontrollen krockar sällan om de står på egna rader.

Detta stämmer med turordningen i 6.3 och kräver ingen ändring av den.

### 6.7 Nästa steg i samarbetet

1. Ägaren godkänner den sammanslagna planen och tar besluten i 6.5.
2. API-agenten får tillbaka 6.3 och 6.4 så att vi är överens om turordningen.
3. Ingen av oss börjar på en fil i 6.3 utan att den andra har lämnat över den.

---

## 7. Ordning för hela arbetet

| Steg | Vad | Spår | Förutsättning |
|---|---|---|---|
| 0 | Lägg in vår gren i huvudgrenen i några små PR. API-agenten lägger in #1468–#1471 i ordning | – och D | Ägarens ja, två granskare. Revisionsloggens databasändring via databasägaren |
| 0b | Säkerhetsfel först: API-punkt 5 (alla ser alla bolags inställningar) och vårt prisfynd (fel bolag) | D + B, databasägaren | Steg 0 |
| 1 | Etapp 1 i `plan-rattning.md`: fakturafliken, teknisk integration ute, tekniska sidor stängs, bolagskontroll för avtalskanaler | A + B | Steg 0. B10 efter #1468 |
| 1b | API-agentens kodpunkter utan databasändring: 7, 8, 10, 11, 13, 14, 17–19 | D | Turordningen i 6.3 för de tre gemensamma filerna |
| 2 | Texter: personal, kundportal, "Ansök om avtal" | A | Kan gå parallellt med steg 3 |
| 3 | Rollerna gör sitt jobb: signering, kundtjänst, priser med fyra ögon, drift, fakturor | B, en i taget, databasägaren för rättigheterna | #1174 avgjord; #1470 inne (gemensamma heta filer) |
| 3b | API-punkter med databasändring: 15, 28, 29, 31 | D, databasägaren | Beslut 12 och 31 tagna |
| 4 | Bygg de fem registren (avsnitt 2) plus koppling till API-agentens modulregister, ett i taget, med test | B, sedan A | Steg 3 klart, så att rollerna inte ändras samtidigt |
| 5 | Menyer per rolltyp och sammanslagna sidor (etapp 3 och 5 i `oversyn-enkelhet.md`) | A | Sidregistret finns |
| 6 | Flytt till elva områden, ett i taget, med vägvisare | C | Inga öppna PR i området |
| 7 | 16 roller blir 8 | B | Allt ovan klart |
| 8 | Ny utgåva av gränssnittsbeskrivningarna (API 20–22) och borttag av gamla vägar efter 2027-03-31 (API 23–25, 32) | D, utgåveansvarig, elmarknadsarbetet | Slutdatum passerat, kontroll i alla miljöer (API 36) |

---

## 8. Bilaga – tekniska detaljer

- **Sidregistret** byggs av `ADMIN_PAGE_ACCESS` i `lib/admin/accessModel.ts`, menyn i `lib/admin/navigation.ts` och länkkontrollen i `lib/admin/hrefAccess.ts`. Rollmatrisens skript (`rollmatris.md`) visar att kraven kan härledas maskinellt. Målet är en tabell som `requireAdminPageKeyAccess`, navigationen, `canOpenAdminHref` och `scripts/security-audit-rbac.mjs` läser.
- **Rollregistret:** `ROLE_PERMISSION_PROFILES` i `lib/admin/accessModel.ts` och `public.gridex_staff_role_profile_v1` (senast `20261208700100`). Paritetstester finns redan, t.ex. `__tests__/gdpr-restriction-permission-split.test.ts`. Målet är att databasfunktionens innehåll genereras från appens register i varje rollmigrering, och att testet jämför alla roller.
- **Behörighetskontrollen:** kärnan finns i `lib/admin/guards.ts`, plus `lib/auth/requirePermissionServer.ts`, `lib/contracts/permissions.ts` och `lib/admin/actionPresentation.ts`. Målet är en ingång med bolaget som obligatoriskt argument och en tabell "vilken kontroll när".
- **Felregeln:** `lib/errors.ts` returnerar i dag databasens text. Målet är en funktion som bara släpper igenom kända svenska texter, som `DISPLAYABLE_MESSAGES` i `app/admin/operations/lagkrav/actions.ts`.
- **Ordlistan:** `lib/ui/format.ts`, `lib/customer-portal/labels.ts` och `lib/ediel/businessLabels.ts` slås ihop till en ordlista med en del för kunder och en för personal.
- **Reservation:** för elmarknadsarbetet gäller `.agent-memory/masterplan-reservations.md` och verktyget `.agents/tools/masterplan-claim.py`. För övriga steg räcker kontrollen av öppna PR och #766 före varje steg, men regeln om en skrivare per fil gäller ändå.
