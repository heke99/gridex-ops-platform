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
4. **Egna tidsintervall för databasändringar.** Varje spår får sitt intervall i filnamnet, så att ordningen aldrig krockar. Förslag: UI- och rollspåret använder `20261216100000`–`20261216199999` och framåt per dag. API-agenten anger sitt. Listan med kontrollsummor för databasändringar ändras bara genom att lägga till rader längst ned.
5. **Flyttar sist, och med vägvisare.** En mapp flyttas först när ingen öppen PR rör den. Den gamla platsen pekar vidare till den nya under en övergångstid, så att andras pågående arbete fungerar. Flytten meddelas på #766 innan.
6. **Fyra spår, tydliga gränser.**
   - **A, gränssnitt och texter:** kan gå parallellt, fil för fil.
   - **B, roller och behörighet:** ett enda spår i tur och ordning, eftersom alla rör samma heta filer.
   - **C, struktur och flytt:** sist, ett område i taget.
   - **D, API:** API-agentens; vi rör inte dess filer.
7. **Två oberoende granskare** innan något läggs in i huvudgrenen. Den som har skrivit ändringen granskar den inte.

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

En förfrågan har skickats till API-agenten (2026-12-15). Den ombads redovisa:
- hela API-planen och status per PR;
- exakt vilka filer, databasändringar, rättigheter och roller den ändrar;
- sina beslut om partneransvarig, teknisk integration, support och kundportalen;
- fynd som berör oss, öppna frågor och vilka filer den vill ha ensam rätt till.

När svaret kommer:
1. Det läggs in här som ett eget avsnitt.
2. Vi stämmer av rollerna: API-agentens **moduler per bolag** (vad bolaget har köpt) och våra **rättigheter per roll** (vad personen får göra) ska vara två lager i samma modell. En åtgärd kräver båda.
3. Vi gör en gemensam ordning för de heta filerna (regel 2).
4. Ägaren godkänner den sammanslagna planen.

---

## 7. Ordning för hela arbetet

| Steg | Vad | Spår | Förutsättning |
|---|---|---|---|
| 0 | Lägg in vår gren i huvudgrenen i några små PR | – | Ägarens ja, två granskare |
| 1 | Etapp 1 i `plan-rattning.md`: fakturafliken, teknisk integration ute, tekniska sidor stängs, bolagskontroll för avtalskanaler | A + B | Steg 0. B10 efter #1468 |
| 2 | Texter: personal, kundportal, "Ansök om avtal" | A | Kan gå parallellt med steg 3 |
| 3 | Rollerna gör sitt jobb: signering, kundtjänst, priser med fyra ögon, drift, fakturor | B, en i taget | API-agentens svar; #1174 avgjord |
| 4 | Bygg de fem registren (avsnitt 2), ett i taget, med test | B, sedan A | Steg 3 klart, så att rollerna inte ändras samtidigt |
| 5 | Menyer per rolltyp och sammanslagna sidor (etapp 3 och 5 i `oversyn-enkelhet.md`) | A | Sidregistret finns |
| 6 | Flytt till elva områden, ett i taget, med vägvisare | C | Inga öppna PR i området |
| 7 | 16 roller blir 8 | B | Allt ovan klart |

---

## 8. Bilaga – tekniska detaljer

- **Sidregistret** byggs av `ADMIN_PAGE_ACCESS` i `lib/admin/accessModel.ts`, menyn i `lib/admin/navigation.ts` och länkkontrollen i `lib/admin/hrefAccess.ts`. Rollmatrisens skript (`rollmatris.md`) visar att kraven kan härledas maskinellt. Målet är en tabell som `requireAdminPageKeyAccess`, navigationen, `canOpenAdminHref` och `scripts/security-audit-rbac.mjs` läser.
- **Rollregistret:** `ROLE_PERMISSION_PROFILES` i `lib/admin/accessModel.ts` och `public.gridex_staff_role_profile_v1` (senast `20261208700100`). Paritetstester finns redan, t.ex. `__tests__/gdpr-restriction-permission-split.test.ts`. Målet är att databasfunktionens innehåll genereras från appens register i varje rollmigrering, och att testet jämför alla roller.
- **Behörighetskontrollen:** kärnan finns i `lib/admin/guards.ts`, plus `lib/auth/requirePermissionServer.ts`, `lib/contracts/permissions.ts` och `lib/admin/actionPresentation.ts`. Målet är en ingång med bolaget som obligatoriskt argument och en tabell "vilken kontroll när".
- **Felregeln:** `lib/errors.ts` returnerar i dag databasens text. Målet är en funktion som bara släpper igenom kända svenska texter, som `DISPLAYABLE_MESSAGES` i `app/admin/operations/lagkrav/actions.ts`.
- **Ordlistan:** `lib/ui/format.ts`, `lib/customer-portal/labels.ts` och `lib/ediel/businessLabels.ts` slås ihop till en ordlista med en del för kunder och en för personal.
- **Reservation:** för elmarknadsarbetet gäller `.agent-memory/masterplan-reservations.md` och verktyget `.agents/tools/masterplan-claim.py`. För övriga steg räcker kontrollen av öppna PR och #766 före varje steg, men regeln om en skrivare per fil gäller ändå.
