# Gemensam plan för gränssnitt och API – utan att krocka med elmarknadsarbetet

Datum 2026-12-15. Bara plan. Inget av detta påbörjas utan ägarens uttryckliga besked.

Hör ihop med:
- `plan-rattning.md`: besluten B1–B20 och rättningarna;
- `arkitektur-och-samordning.md`: registren, lagren, spåren och API-agentens 38 punkter (avsnitt 6).

---

## 1. Kort sagt

Tre arbeten pågår samtidigt:
- **gränssnittet och rollerna:** vi;
- **API:t:** API-agenten;
- **elmarknadsarbetet:** Codex-agenten "R44.3".

Elmarknadsarbetet är i full gång i dag. Det har 14 databasändringar som väntar hos den som bygger databasbilden, och det skriver i några filer utanför elmarknadens egna mappar.

Planen bygger på tre enkla regler:
1. **Röd zon:** filer som elmarknadsarbetet äger eller arbetar i rör vi aldrig.
2. **Databasändringar i kö:** vi lägger inga databasändringar i huvudgrenen medan elmarknadens databasändringar väntar. Våra kommer efter deras, en i taget, via den som bygger databasbilden.
3. **Allt annat i vågor:** först det som inte rör databasen alls, sedan databasändringarna i kö, sist flytt och förenkling.

---

## 2. Vad Codex elmarknadsagent gör just nu

Uppgifterna är kontrollerade 2026-12-15 kl. 18.30 i #840 och bland öppna PR.

- Agenten arbetar som **"R44.3" / "Codex-R443-PF"** på lokala grenar `codex/r443-resume…`. Den har haft över 70 skrivturer de senaste dagarna, och en ny tur kommer ungefär var tionde minut.
- **Väntande databasändringar:** 14 stycken, `20261216000709`–`20261216000722`, i kandidaten "DB176". De väntar på att den ordinarie producenten bygger om databasbilden. Underlaget är låst till exakt den uppsättning databasändringar som finns i dag.
- **Filer utanför elmarknadens mappar som agenten har skrivit i:**
  - `scripts/migration-history-manifest.additions.json` och `scripts/migration-history-manifest.runtime.additions.json`, alltså listorna med kontrollsummor för databasändringar;
  - `lib/inbound-mail/**`, alltså inkommande post;
  - `lib/customer-legal/obligations.ts` och `__tests__/customer-legal-obligations.test.ts`;
  - `lib/billing/invoiceApprovedDispatch.ts` och `lib/billing/underlayIntervals.ts`;
  - `app/admin/companies/actions.ts`;
  - `lib/time/instantMicros.ts`;
  - `__tests__/helpers/**` och `__tests__/manual-mail-automatic-ingestion.test.ts`.
- **Äldre öppna Codex-PR från november** rör filer som vår gren redan har ändrat (se 4.3).

---

## 3. Zoner

### 3.1 Röd zon – rörs aldrig av gränssnitts- eller API-spåret

Allt som API-agenten redan listade:
- `docs/ediel/**` och `quality/audits/ediel-masterplan-v2/**`;
- `app/api/ediel/**` och `app/api/{admin,internal,cron}/ediel/**`;
- `lib/ediel/**`;
- `scripts/*ediel*`, `scripts/helpers/ediel*` och `__tests__/ediel*`;
- `.github/workflows/**` och `.agent-memory/masterplan-*`.

Utökat efter dagens kontroll:
- `lib/inbound-mail/**`;
- `lib/customer-legal/obligations.ts`;
- `lib/billing/invoiceApprovedDispatch.ts` och `lib/billing/underlayIntervals.ts`;
- `app/admin/companies/actions.ts`;
- `lib/time/**`;
- `__tests__/helpers/**`;
- `vercel.json`, som delas med elmarknadens schemalagda jobb.

Databasbilden rör vi inte heller. Den ägs av den som bygger databasbilden:
- `supabase/schema.sql`, `supabase/schema.fingerprint.json` och `supabase/database.types.ts`;
- `scripts/supabase-types-manifest.json` och `scripts/migration-history-manifest.json`.

Listorna med kontrollsummor (`…additions.json`, `…runtime.additions.json`) får bara få nya rader längst ned. Det sker först när elmarknadens väntande databasändringar är inne i huvudgrenen, och då i vår egen PR (se 5.2).

### 3.2 Gul zon – personalens elmarknadssidor

Gäller `app/admin/ediel/**`, `app/admin/platform/ediel/**` och `components/admin/ediel/**`.

- Här får gränssnittsspåret ändra **texter och vilka knappar som visas**, men aldrig regler, flöden eller databasanrop.
- Före varje steg kontrolleras #840 för det senaste dygnet. Har elmarknadsagenten en skrivtur på filen väntar vi.
- Rättningarna körs med elmarknadens egna kontroller för gränssnittet. Det är de tester och skript som nämns i 4.2.
- `lib/ediel/businessLabels.ts` är röd. Den gemensamma ordlistan i vår plan *läser* den filen men ändrar den inte.

### 3.3 Grön zon – fritt med vanlig turordning

Resten av personalens gränssnitt, Mina sidor och de publika sidorna, med regeln om en skrivare per fil. För API-agentens filer gäller listan med ensam skrivrätt i `arkitektur-och-samordning.md` 6.6 tills #1468–#1471 är inne.

---

## 4. Kontroll av det vi redan har gjort

### 4.1 Filer på vår gren i gul zon

Vår gren ändrar 22 filer i gul zon, och bara texter och visning:
- `app/admin/ediel/{actors,certificate-trust,certificates,contract-originals,energy-sharing,messages/[id],readiness,route-readiness,routes/legacy,settings,system-tests,system-tests/cases/[id],test-center,test-center/invoice-test}`;
- `app/admin/platform/ediel/{routes,rules,versions}`;
- fem komponenter i `components/admin/ediel/`.

Vår gren ändrar inga filer i röd zon. Utanför de två zonerna har grenen ändrat två filer som ligger nära elmarknadsarbetet:
- `app/admin/inbound-mail/page.tsx`. Den ingår också i den gamla öppna PR:en #1049 (se 4.3).
- `lib/customer-legal/portalWithdrawal.ts`. Den finns inte i Codex-agentens lista.

### 4.2 Elmarknadens kontroller körda på vår gren (2026-12-15)

| Kontroll | Resultat |
|---|---|
| `__tests__/ediel-company-scope.test.ts`, `ediel-e2e-regressions`, `ediel-testing-import-boundary`, `canonical-ediel-production-projection-convergence` | 59 av 59 godkända |
| `scripts/gridex-tenant-source-of-truth-regression.cjs` | Godkänd |
| `scripts/ediel-normative-authority-guard.cjs` | Godkänd |
| `scripts/ediel-certification-regression.cjs` | Godkänd |
| `scripts/ediel-inbound-tenant-resolution-regression.cjs` | 4 fel, **samma 4 fel på huvudgrenen** `cd2a1d49`. Felen fanns före oss och är inte våra |

### 4.3 Krockar med äldre öppna Codex-PR

Samma filer finns på vår gren och i dessa öppna PR:

| PR | Senast ändrad | Gemensamma filer |
|---|---|---|
| #1048 (Elklart-demo) | 2026-11-11 | `app/admin/customers/intake/page.tsx`, `components/admin/customers/CustomerIntakeForm.tsx`, `app/admin/customers/actions.part-3.ts` |
| #1269 (samlad verifiering) | 2026-11-24 | fyra testfiler, bland annat `customer-onboarding-final-audit-regression.test.ts` |
| #913 (Ediel-reparationer) | 2026-10-30 | `app/admin/customers/actions.part-2.ts` |
| #1049 (Ediel-testkvalificering) | 2026-11-12 | `app/admin/inbound-mail/page.tsx`, kontrollsummelistan |
| #1044 (beredskap) | 2026-11-10 | kontrollsummelistan |
| #1430 (aktiveringsläge) | 2026-12-12 | `app/admin/companies/page.tsx` |

**Genomgång 2026-12-15 (beslut 6: "kolla igenom"):**

| PR | Läge | Slutsats |
|---|---|---|
| #913 | Utkast, ingen granskning, krockar med huvudgrenen. Byggd på grenen `claude/gifted-hamilton-vss1hj`, som saknar gemensam historik med dagens huvudgren. 64 av 92 filer finns inte längre i huvudgrenen | **Inaktuell.** Kan inte läggas in utan att byggas om |
| #1044 | Utkast, ingen granskning. Staplad på grenen `fix/local047-…`, vars egen PR #1039 stängdes utan att läggas in. Saknar gemensam historik med huvudgrenen | **Inaktuell** |
| #1048 | Utkast (Elklart-demo), ingen granskning. Saknar gemensam historik med huvudgrenen. 73 av 85 filer finns inte i huvudgrenen | **Inaktuell** som PR. Innehållet kan vara värt att spara som underlag |
| #1049 | Utkast, staplad på samma stängda gren som #1044. Saknar gemensam historik med huvudgrenen. Senaste samordning i #840 var 2026-11-13 | **Inaktuell** |
| #1269 | Utkast, samlad verifieringskandidat från 2026-11-24, 781 filer. 852 ändringar efter i huvudgrenen och krockar. 416 av filerna är redan identiska med huvudgrenen | **Inaktuell.** Mer än hälften är redan levererat på annat sätt |
| #1430 | Utkast från 2026-12-12, 3 filer | **Lever.** Vi rör inte `app/admin/companies/page.tsx` igen förrän den är avgjord |
| #1174 | Utkast från 2026-11-19, 2 filer, krockar | Lever tills ägaren avgör beslut 4 (#1174 eller B11) |

Ingen av de fem gamla har granskats eller rörts på 3–8 veckor, och fyra av dem kan inte ens läggas in eftersom de saknar gemensam historik med huvudgrenen.

**Förslag:** ägaren stänger #913, #1044, #1048, #1049 och #1269 med en kort notering om att grenarna sparas som underlag. Grenarna raderas inte, så inget arbete går förlorat. Vi stänger dem inte själva. Tills de är stängda läggs våra filer som de rör in sist och anpassas efter dem om de skulle väckas.

### 4.4 Vår databasändring krockar med elmarknadens kö

Vår ändring av revisionsloggen `20261215500000_audit_business_actor_customer.sql` hamnar *före* elmarknadens väntande `20261216000709`–`722` i ordningen. Den skulle därför ändra det låsta underlaget för deras kandidat DB176 om den lades in nu.

**Beslut 7 (ägaren, 2026-12-15): ja.** Steget är färdigplanerat men inte utfört, eftersom ägaren sedan sa "börja inte rätta ännu":
- filen byter namn till `20261216500000_audit_business_actor_customer.sql`, så att den hamnar efter elmarknadens `…0007xx`;
- raden i kontrollsummelistan och testet `__tests__/audit-business-actor-customer-sql.test.ts` får det nya namnet;
- kontrollsumman ändras inte (`1d897756…`), eftersom innehållet är detsamma.

Steget provades lokalt: berörda tester (128 av 128) gick igenom. Sedan backades det.

När ägaren säger start görs steget först. Därefter anmäls ändringen i #840 och läggs i producentens kö efter DB176. Om elmarknaden då har fler ändringar med senare tidsnummer byts numret igen, så att vår alltid kommer sist.

### 4.5 En rad i en av API-agentens filer

Vår gren ändrar en enda rad i `app/admin/companies/[id]/TenantPlatformControls.tsx`: ett tillgängligt namn på rutan för tillåtna webbadresser. Det står i ändringen "Give every admin and portal form control an accessible name". API-agenten har ensam skrivrätt till filen tills #1470 är inne.

**Förslag:** raden tas ut ur vår PR. Vi lägger tillbaka den när #1470 är inne, eller ber API-agenten ta med den. Vi ändrar inte `scripts/security-audit-rbac.mjs` på vår gren.

---

## 5. Spår och regler

### 5.1 Spår

| Spår | Ägare | Arbetar i |
|---|---|---|
| A – texter och gränssnitt | vi | grön zon fritt, gul zon bara texter och visning |
| B – roller och behörighet | vi, ett steg i taget | `lib/admin/accessModel.ts`, `lib/admin/navigation.ts`, `lib/admin/guards.ts`, `lib/admin/actionPresentation.ts`, `lib/admin/hrefAccess.ts`, `lib/contracts/permissions.ts`, rollprofilen i databasen via kön |
| D – API | API-agenten | sin egen lista (`arkitektur-och-samordning.md` 6.6) |
| E – elmarknaden | Codex R44.3 | röd zon. Vi rör den inte |
| Databasbilden | ordinarie producent | all generering av databasbild, och kön för databasändringar |

### 5.2 Kön för databasändringar

1. Elmarknadens DB176 (`20261216000709`–`722`) går först.
2. Därefter en databasändring åt gången från UI- eller API-spåret, varje gång i sin egen PR. Föreslagen ordning:
   1. **API 5:** stäng läsningen av alla bolags inställningar. Det är ett säkerhetsfel.
   2. **Revisionsloggen** (vår), med nytt tidsnummer.
   3. **Signering B11:** egen rättighet för att skicka avtal.
   4. **Kundtjänst B12:** egen rättighet för kontaktuppgifter och adress.
   5. **Drift B14:** stäng först certifikat- och källintag och ge sedan de rättigheter driften behöver.
   6. **Priser B13:** samma rättighet i appen och databasen, och prisrollerna får spara marknadskällor.
   7. **Fakturor B17**, om databasen behöver ändras.
   8. **API 15, 28, 29 och 31** när besluten är tagna.
3. Varje ändring får ett tidsnummer efter den senaste i huvudgrenen när den skrivs, inte ett fast intervall. Det ersätter förslaget med fasta intervall i `arkitektur-och-samordning.md` 5.2 regel 4.
4. Innan en ändring lämnas till producenten kontrolleras #840. Väntar ett nytt elmarknadsunderlag, väntar vi.

### 5.3 Svar på API-agentens två krockpunkter

**1. Partnerroller och nycklar.** I dag krävs plattformsadmin för att skapa nycklar med partnerrättigheter och för att slå på partnermodulen. Våra roller styr inte det.
- **Förslag, tänkt som ett elbolag:**
  - Nycklar till kopplingar ger åtkomst till många kunders uppgifter på en gång. Därför stannar skapandet hos Gridex (plattformsadmin).
  - Partneransvarig (B18) får *se* bolagets kopplingar och *testa* dem, men inte skapa eller ändra nycklar.
  - Teknisk integration (B10, `partner_api_user`) är ett systemkonto och stängs ute från personalens sidor helt.
- Det betyder att **inget behöver byggas nu**, och att det inte krockar med #1468–#1471.
- Vill ägaren senare att bolagen ska skapa egna nycklar, byggs det ovanpå #1470:
  - bara för det egna bolaget;
  - bara för moduler som bolaget har;
  - med två personers godkännande;
  - som en egen punkt i spår B och D tillsammans.

**2. Delade filer före merge.** Vi behöver inte ändra `TenantPlatformControls.tsx` eller `scripts/security-audit-rbac.mjs` före #1470. Den enda raden vi har i den första filen tas ut (4.5). Därför behövs ingen radavgränsning nu. Om ett steg i våg 1 skulle behöva någon av filerna före merge, använder vi API-agentens erbjudande och avgränsar exakta rader först.

### 5.4 Före varje steg (fem minuter)

1. Hämta huvudgrenen och utgå från den.
2. Lista stegets filer. Ingen får ligga i röd zon.
3. Kontrollera öppna PR: `gh api repos/heke99/gridex-ops-platform/pulls/<n>/files`.
4. Kontrollera #840 för det senaste dygnet och leta efter "skrivtur" med stegets filer.
5. Ligger en fil i gul zon: kör elmarknadens gränssnittskontroller från 4.2 före och efter.
6. Kör efter steget de vanliga kontrollerna:
   - typkontroll och lint;
   - RBAC-granskningen;
   - tvåbolagsmatrisen (citerade rader högst tre rader bort);
   - testerna för de berörda filerna.
7. Två oberoende granskare innan något läggs in.

---

## 6. Ordningen i vågor

### Våg 0 – få in det som redan finns

Ingen databasändring, ingen röd zon.

| Steg | Vad | Spår | Krav |
|---|---|---|---|
| 0.1 | API-agentens #1468 → #1469 → #1470 → #1471 | D | Ägarens besked om omkörning av kontrollerna, två granskare per PR, engångsrättningen efter #1468 |
| 0.2 | Vår gren delad i sju små PR (tabellen nedan) | A, B | Två granskare per PR. Gul zon enligt 3.2 |
| 0.3 | Revisionsloggen | B | Väntar på kön (5.2). Byter tidsnummer först (4.4) |

**Vår gren i sju PR**, i den här ordningen. Varje PR utgår från aktuell huvudgren och bara från sina egna ändringar.

| PR | Innehåll (ändringar på grenen) | Gul zon | Att tänka på |
|---|---|---|---|
| a | Granskningsdokument och planer (`quality/customer-intake-ui-20261215/**` och egen minnesfil) | – | Ingen kod. Kan gå först |
| b | Kundregistrering och avtalsutskick (`c0df6a4a`, `5d639184`) | 0 filer | Rör filer i den inaktuella #1048 |
| c | Rollstyrda länkar och formulär (`26b04982`, `6b63e641`, `bc20a56b`) | 7 filer | Elmarknadens gränssnittskontroller före och efter |
| d | Kundportal och publika fel (`6ac6f56d`) | 1 fil | – |
| e | Tillgängliga namn på formulär (`56ee6152`) | 15 filer | Raden i `TenantPlatformControls.tsx` tas ut (4.5). `app/admin/inbound-mail/page.tsx` ligger i den inaktuella #1049 |
| f | Bolagsansvarig stänger av och återaktiverar användare (`5e965121`) | 0 filer | – |
| g | Revisionsloggen, vem och vilken kund (`71b6f68a`) | 0 filer | Steg 0.3. Kontrollsummelistan bara efter DB176 |

### Våg 1 – kod och gränssnitt utan databasändring

Kan delvis gå parallellt.

| Steg | Vad | Spår | Krav |
|---|---|---|---|
| 1.1 | **Prisfyndet:** åtgärden ska använda samma bolag som rättigheten kontrollerades för | B | Steg 0.2 inne. Säkerhetsfel, går först i våg 1 |
| 1.2 | Etapp 1 i `plan-rattning.md`: fakturafliken, tekniska sidor stängs, bolagskontroll för avtalskanaler | B | 1.1 klar |
| 1.3 | API 7, 8, 10, 14, 17, 18, 19 | D | #1471 inne |
| 1.4 | API 11 och 13 (moduler i nyckelformuläret och på bolagskortet) | D | Turordningen i `arkitektur-och-samordning.md` 6.3 |
| 1.5 | Texter i grön zon: personal, Mina sidor, "Ansök om avtal" | A | En fil i taget. Inte i API-agentens filer före merge |
| 1.6 | Texter i gul zon (elmarknadssidorna) | A | Ingen skrivtur på filen i #840. Elmarknadens kontroller före och efter |
| 1.7 | Partneransvarig och teknisk integration (B10, B18) i gränssnittet | B | #1468 och #1470 inne |

### Våg 2 – databasändringarna, en i taget

Ordningen följer 5.2. Varje steg är: ändringen, rollprofilen i databasen och appens rollregister i samma PR, med ett test som jämför dem. Spår B har ensam rätt till de heta filerna under tiden.

### Våg 3 – register, menyer och förenkling

| Steg | Vad | Spår | Krav |
|---|---|---|---|
| 3.1 | De fem registren plus koppling till API-agentens modulregister | B, sedan A | Våg 2 klar |
| 3.2 | Menyer per rolltyp och sammanslagna sidor | A | Sidregistret finns |
| 3.3 | API 27 och 30 (gemensam väg och skydd mot upprepning) | D | – |
| 3.4 | Flytt till elva områden | C | Aldrig i röd zon. Elmarknadens område flyttas inte. Bara mappar utan öppna PR |
| 3.5 | 16 roller blir 8 | B | Allt ovan klart |

### Våg 4 – efter 2027-03-31

API 20–25, 32 och 33, tillsammans med utgåveansvarig och elmarknadsarbetet. API 21, 25 och 33 är bundna till elmarknadens kontroller och görs bara på deras villkor.

---

## 7. Beslut

Ägarens svar 2026-12-15 och 2026-12-16: **1A, 2A, 3A, 4A, 5A, 6A, 7 ja, 8 ja, 9 ja, 10A.** Alla beslut är tagna.

| # | Beslut | Vad det betyder i planen |
|---|---|---|
| 1 | **A.** Nya bolag får webbplatsen, Mina sidor och händelser påslagna. Kundtjänst, personal, partner och felsökning slås på först när bolaget ber om det. Befintliga bolag påverkas inte | API-punkt 12, spår D, våg 1. Gäller bara när ett bolag skapas |
| 2 | **A.** Utvecklarsidan på svenska. Bara tekniska namn som skrivs i kod står kvar som de är | API-punkt 16, spår D, våg 1, tillsammans med punkterna 17–19 |
| 3 | **A.** Kundnotiserna tas bort | **Avgränsning, kontrollerad 2026-12-16:** det gäller bara notislistan som bolagens egna kundportaler hämtar via kopplingen (`/api/v1/customer/notifications`, `…/notifications/read` och notisdelen i `portal-bundle`) samt tabellen `customer_notifications`. Gridex egna Mina sidor har ingen notisvy, så där behöver inget döljas. **Påverkas inte:** e-post och brev till kunder, inklusive lagkravet om information vid anvisat avtal (`lib/customer-notifications/**`). De ska finnas kvar. Vägarna tas bort efter 2027-03-31 (API-punkt 24, våg 4). Tabellen tas bort i databaskön efter kontroll i alla miljöer |
| 4 | **A.** #1174 anpassas till huvudgrenen och läggs in först. B11 byggs ovanpå | #1174 är Codex-agentens. Vid start ber vi i #840 att den uppdateras. Vår gren rör inte `app/admin/customers/[id]/layout.tsx`. B11 (våg 2) väntar på #1174 |
| 5 | **A.** Oanvända databasdelar tas bort, men först efter kontroll i alla miljöer, och datan sparas undan | API-punkt 31, sist i databaskön. Kräver punkt 36 (kontroll i test, förproduktion och produktion) |
| 6 | **A.** De fem gamla Codex-utkasten #913, #1044, #1048, #1049 och #1269 stängs. Grenarna sparas | Stängs med en kort notering om att grenarna sparas som underlag. Ingen gren raderas. Därefter är de filerna fria enligt vanliga regler |
| 7 | **Ja.** Revisionsloggens databasändring byter tidsnummer och ställs i kö efter DB176 | Utförs vid start (4.4) |
| 8 | **Ja.** Korta meddelanden i #840 | Det första skrivs när arbetet startar |
| 9 | **Ja.** API-agenten får köra om sina kontroller | API-agenten väntar på att ägaren säger det direkt till den |
| 10 | **A.** Bara Gridex skapar nycklar för partnerkopplingar | Inget byggs. Partneransvarig ser och testar bolagets kopplingar (B18). Teknisk integration stängs ute (B10) |

---

## 8. Nästa steg

1. Alla beslut är tagna (avsnitt 7). Kvar är ägarens besked om start.
2. API-agenten har fått beslut 9, zonerna, databaskön och svaren i 5.3. **API-agenten godtog zonerna och databaskön 2026-12-15.** Raden i `TenantPlatformControls.tsx` läggs tillbaka av oss efter #1470. Den bygger inget för partnerroller före beslut 10.
3. När ägaren säger start:
   1. tidsnumret byts (4.4);
   2. våg 0 börjar med PR a–f;
   3. revisionsloggen (g) går i kön efter DB176.

   Ingenting rättas innan dess.
