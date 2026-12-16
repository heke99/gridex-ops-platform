# Fyndregister – nya fel som hittas medan arbetet pågår

Hör till `huvudplan.md` del M. Här förs varje nytt fel in som hittas under rättningarna och genomgångarna H170–H176, liksom varje kandidat för borttagning (del N).

## Allvar
- **Kritisk:** ett bolag kan se eller ändra ett annat bolags uppgifter, eller någon kan göra något utan inloggning eller behörighet.
- **Hög:** en roll kan göra eller se mer än rollkontraktet tillåter, eller data kan bli fel.
- **Medel:** en roll kan inte göra sitt jobb, eller något visar fel sak.
- **Låg:** text, utseende eller annat som inte påverkar data eller behörighet.

## Status
- **Misstänkt:** inte kontrollerat än.
- **Bekräftat:** kontrollerat i koden eller med ett test.
- **Falsklarm:** kontrollerat och inte ett fel. Skälet står i raden.
- **Planerat:** har fått en punkt i huvudplanen.
- **Rättat:** inne i huvudgrenen med test.
- **Ej vår zon:** rapporterat till ägaren av zonen (till exempel Codex-agenten i #840).

## Fel

| Id | Hittat (datum, genomgång) | Område | Allvar | Status | Belägg (fil:rad) | Roll och bolag som berörs | Åtgärd och punkt i huvudplanen |
|---|---|---|---|---|---|---|---|
| F001 | 2026-12-15, kontroll av elmarknadens gränssnitt | Elmarknaden, inkommande post | Medel | Ej vår zon | `scripts/ediel-inbound-tenant-resolution-regression.cjs` har 4 fel, även på huvudgrenen `cd2a1d49` | – | H143: meddelas Codex-agenten |
| F002 | 2026-12-16, förberedelse av våg 0 | Webbansökan och juridisk e-post | Medel | Misstänkt | `scripts/gridex-batch-8-operations-regression.cjs` fallerar med 5 fel, även på huvudgrenen `cd2a1d49`. Kontrollerna läser koden som text | – | Utreds i H116 och H170: är koden fel eller är kontrollen inaktuell? |
| F003 | 2026-12-16, förberedelse av våg 0 | Avtalssidan, juridiskt läge | Låg | Misstänkt | `scripts/gridex-tenant-legal-profile-structured-sync-regression.cjs`: "Contracts page does not expose read-only legal status". Fallerar även på huvudgrenen | – | Utreds i H116 |
| F028 | 2026-12-16, granskning av #1501 | Textkontroller för kundregistreringen | Låg | Misstänkt | `scripts/gridex-batch-2-3-4-6-regression.cjs`, `gridex-ops-points-1-to-8-regression.cjs` och `gridex-actor-registry-intake-hardening-regression.cjs` fallerar på huvudgrenen. De körs inte i CI | – | Utreds i H116 ihop med F002 och F003 |
| F004 | 2026-12-16, H171 | Spotpris, interna vägar | Hög | Planerat (#1506) | `app/api/internal/spot/lock-month/route.ts:35,40` och `import-month/route.ts:14,18` kräver bara `pricing.write`. Låsningen gäller alla bolag (`spot_price_monthly_summaries` saknar bolag) | Prisansvarig och bolagsansvarig i varje bolag kan låsa en månads spotpris för alla bolag | H31: bara Gridex. Test: bolagsroll får 403 |
| F005 | 2026-12-16, H174 | Mina sidor, ånger | Hög | Planerat (#1508) | `app/portal/avtal/actions.ts:14` skickar alla kopplade kunder. `lib/customer-legal/portalWithdrawal.ts:25,36` kontrollerar inte kontorollen och sparar `actorUserId: null` | Kundkonton med rollen läsare eller faktura kan ångra avtalet. Ingen ser vem som gjorde det, och upprepade tryck ger flera ångrar | H32: bara ägarkontot, vem som gjorde det sparas, skydd mot dubbla tryck, knappen döljs |
| F006 | 2026-12-16, H173 | Personalens åtgärder | Medel | Bekräftat | `lib/admin/guards.ts:320-343` kräver adminmedlemskap. Det påverkar Control Tower, webbansökningar, konsoliderad faktura och dubbletter | Handläggare och kundtjänst har rätten men nekas | H33: guarden kräver skrivbart medlemskap plus rätten. Adminmedlemskap bara för adminåtgärder |
| F007 | 2026-12-16, H171 | Partnerkopplingen | Medel | Bekräftat | `lib/api/publicRouteRegistry.ts:242-245` saknar partnervägarna, så varje anrop kostar 10. Webhookprenumeration debiteras två gånger | Partner får en tiondel av sin gräns | H34: partnervägarna i registret, en kontroll per anrop. Efter #1471 |
| F008 | 2026-12-16, H171 | Admin-API | Låg | Planerat (#1509) | `lib/admin/apiGuards.ts:107-115` visar `error.message` oförändrat. Exempel: `customer-documents/relations` med fel id | Databastext syns för personal | H35: id kontrolleras först, okända fel får en svensk standardtext |
| F009 | 2026-12-16, H171 | Fakturaleverantör | Låg | Planerat (#1509) | `app/api/internal/invoices/[id]/provider-status/route.ts:14-17,58` | Leverantörens råa felsvar syns för den som läser fakturaunderlag | H35 |
| F010 | 2026-12-16, H173 | Personalens åtgärder | Låg | Planerat (#1509) | `app/admin/controltower/actions.ts:46,59,77` och `app/admin/contracts/villkorsandring/actions.ts:37-38` | Databastext syns i meddelanden | H35 |
| F011 | 2026-12-16, H171 | Admin-API | Hög | Misstänkt | `/api/admin/customer-switch-form-options` lämnar hela personnummer till `customers.read` eller `switching.read` | Roller med läsrätt | Utreds i H36 |
| F012 | 2026-12-16, H171 | Admin-API | Medel | Misstänkt | `/api/admin/customer-documents/relations` släpper in den som bara har `poa.read` och returnerar hela revisionsloggen för kunden | Roller med bara fullmaktsrätt | Utreds i H36 |
| F013 | 2026-12-16, H174 | Mina sidor, komplettering | Medel | Misstänkt | `app/portal/komplettera/actions.ts:48` och RPC `gridex_submit_portal_completion_v1` tillåter alla kontoroller | Läsarkonton kan ändra kontakt och mätpunkt | Utreds i H36. Samma beslut som F005 |
| F014 | 2026-12-16, H171 | Faktureringslås | Medel | Misstänkt | `app/api/internal/billing/period-locks/route.ts`: att öppna en exporterad eller stängd period kräver samma rätt som att låsa | Alla med exporträtt | Utreds i H36 |
| F015 | 2026-12-16, H172 | Utseende, gemensam stilfil | Medel | Bekräftat i webbläsare | `app/globals.css` rad 56–59, 151–153, 201–207, 224–236, 255–257 skriver över sidornas färger. Fokusramen har kontrast 1,23:1 och kod i mörka rutor 2,66:1 | Alla roller | H210 (steg 1–3 i `genomgang-utseende-och-struktur.md`) |
| F016 | 2026-12-16, H172 | Tider | Medel | Misstänkt | Tider visas i 28 sidor i serverns tidszon, bland annat revisionsloggen | Alla roller | H211: svensk tid överallt, test med `TZ=UTC` |
| F017 | 2026-12-16, H172 | Mobil | Medel | Bekräftat i webbläsare | I Mina sidor börjar innehållet 441 av 844 bildpunkter ner. Personalens sidhuvud tar 171 bildpunkter. Två h1 på 19 sidor och i portalen | Kunder och personal på mobil | H212, ihop med H151 |
| F018 | 2026-12-16, H172 | Byggstenar | Låg | Bekräftat | Cirka 25 egna statusmärken, 49 egna datumfunktioner, 150 egna utfällbara delar som inte öppnas vid tomt obligatoriskt fält, 5 färger på huvudknappen | Alla | H213 (steg 5 och 7) |
| F019 | 2026-12-16, H173 | Besked efter knapptryck | Medel | Bekräftat | Tre olika sätt. Ett av dem kastar fel så att hela sidan byts mot felsidan | Personal | H214 (steg 8) |

Fullständiga rapporter: `genomgang-api-och-atgarder.md` (F004–F014) och `genomgang-utseende-och-struktur.md` (U01–U63, F015–F019).

| F020 | 2026-12-16, H200–H203 rollkontrakt | Länkkontrollen | Hög | Bekräftat med test | `lib/admin/hrefAccess.ts` (`canOpenAdminHref`) släpper igenom okända sökvägar: 76 av 93 menysidor öppnas för alla roller i länkkontrollen | Alla bolagsroller ser länkar till sidor som sedan nekar dem. Servern nekar fortfarande | H37: okänd sökväg nekas, sidregistret blir källan. Rollkontraktet (#1507) visar varje rad |
| F021 | 2026-12-16, rollkontrakt | Länkkontrollen | Medel | Bekräftat med test | En `#` efter sökvägen ändrar svaret för 13 sidor. `/admin/outbound/unresolved#x` bedöms som `/admin/outbound` | Teknisk integration med flera | H37 |
| F022 | 2026-12-16, rollkontrakt | Kundregistrering | Medel | Bekräftat med test | Menyn kräver skrivrätt för kunder, sidan släpper in den som kan läsa grunddata och använder inte sin sidnyckel | Kundtjänst, partneransvarig och efterlevnad når sidan men ser den inte i menyn | H38 |
| F023 | 2026-12-16, rollkontrakt och rensning | Meny | Låg | Bekräftat med test | Larm för transportundantag, certifikatförtroende och certifikat/CRL kräver `communication.write`, som ingen bolagsroll har | Ingen bolagsroll ser dem | B14 / H54 (driften får rätten) |
| F024 | 2026-12-16, rollkontrakt | Elmarknadssidor och webhooklogg | Hög | Planerat | Nio menyval är dolda för bolag men sidorna öppnas med direktlänk | Bolagsroller | H28 (B4, B18). Gul zon |
| F025 | 2026-12-16, rollkontrakt | Sidregistret | Medel | Bekräftat med test | 21 menyval bara för Gridex vilar på sidnycklar som skulle släppa in bolagsroller. Döljs bara av menyflaggan | Bolagsroller via direktlänk | H39: sidnycklarna kräver Gridex |
| F026 | 2026-12-16, rensning | Rättigheter utan roll | Medel | Bekräftat | `communication.write`, `billing_underlay.write`, `ediel_testing.write`, `billing_adjustment.full_credit_decide`, `contracts.create` och `operations.write` krävs i koden men ingen standardroll har dem. `whitelabel.read/write` saknas i katalogen | Funktioner som ingen bolagsroll kan använda | Del E, beslut per rättighet i rollkontraktet |
| F027 | 2026-12-16, rensning | Dubbletter | Låg | Bekräftat | `uploadCustomerAuthorizationDocumentAction` finns i två filer, `formValue` i 12, tre nästan likadana white-label-sidor, två byte-identiska omdirigeringssidor | – | Del N |

Rapport för rensningen: `genomgang-rensning.md`. Rollkontraktet: PR #1507.

## Kandidater för borttagning (del N)

| Id | Vad | Bevis för att det är oanvänt (kod / länkar / loggar 90 dagar / alla miljöer) | Status | Punkt |
|---|---|---|---|---|
| N001 | Fyra filer som inget importerar: `switch-actions.ts`, `email-template-actions.ts`, `tenant-platform-actions.ts`, `CustomerCardLegacyTabRedirect.tsx` | Ingen import. Bundna av hashlistor eller textkontroller i skript | Misstänkt. Rör ej förrän ägaren av hashlistorna godkänner | H180 |
| N002 | 58 exporter som är helt död kod (575 rader), 478 som bara behöver tappa `export` | Egen importgraf | Misstänkt | H180 |
| N003 | `/admin/customers/tenant-test`, gammal verifieringssida | Ingen länk, inget i menyn | Misstänkt | H181 |
| N004 | Fem sidor som bara omdirigerar, ersätts med omdirigering i `next.config.ts`. Två länkar pekas om direkt | Läst i koden | Misstänkt | H183 |
| N005 | Tio sidnycklar (`AdminPageKey`) som aldrig används | Grep | Misstänkt | H185 |
| N006 | `/admin/platform/metering-period-attribution` saknas i plattformsmenyn (ska läggas till, inte tas bort) | Ingen länk | Bekräftat | H181 |
